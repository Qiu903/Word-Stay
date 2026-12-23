import type {
  ChunkProgress,
  DailyActivity,
  LearningStats,
  ProgressMap,
  Rating,
  SessionItem,
  SessionMode,
  Settings,
} from '@/types/progress';
import type { Chunk, Example, ExampleLevel, Word } from '@/types/word';
import { addDays, lastNDays, todayKey } from './date';

export type WordStatus = 'new' | 'learning' | 'mastered';

export interface DisplayExample {
  level: ExampleLevel;
  label: string;
  example: Example;
}

const EXAMPLE_ORDER: { level: ExampleLevel; label: string }[] = [
  { level: 'simple', label: '简单' },
  { level: 'normal', label: '正常' },
  { level: 'advanced', label: '高级' },
];

const STATUS_LABELS: Record<WordStatus, string> = {
  new: '未学',
  learning: '学习中',
  mastered: '已掌握',
};

export function chunkKey(word: string, chunk: string): string {
  return `${word}::${chunk}`;
}

export function flattenChunks(words: Word[]): SessionItem[] {
  return words.reduce<SessionItem[]>((items, word) => {
    word.chunks.forEach((chunk) => {
      items.push({
        key: chunkKey(word.word, chunk.chunk),
        word,
        chunk,
      });
    });
    return items;
  }, []);
}

export function getCoreChunk(word: Word): Chunk {
  return word.chunks.find((chunk) => chunk.core) || word.chunks[0];
}

export function getExamples(chunk: Chunk, count: number): DisplayExample[] {
  return EXAMPLE_ORDER.slice(0, Math.max(1, Math.min(3, count))).map((item) => ({
    level: item.level,
    label: item.label,
    example: chunk.examples[item.level],
  }));
}

/**
 * 未学：还没有任何词块的学习记录
 * 学习中：学过，但还没有把所有词块复习到掌握（stage >= 4）
 * 已掌握：所有词块都已学过，且都复习到掌握
 */
export function getWordStatus(word: Word, progress: ProgressMap): WordStatus {
  const chunks = word.chunks.map((chunk) => progress[chunkKey(word.word, chunk.chunk)]).filter(Boolean);
  if (!chunks.length) {
    return 'new';
  }
  if (chunks.length === word.chunks.length && chunks.every((item) => item.stage >= 4)) {
    return 'mastered';
  }
  return 'learning';
}

export function getStatusLabel(status: WordStatus): string {
  return STATUS_LABELS[status];
}

function interleave(first: SessionItem[], second: SessionItem[]): SessionItem[] {
  const result: SessionItem[] = [];
  const max = Math.max(first.length, second.length);
  for (let index = 0; index < max; index += 1) {
    if (first[index]) {
      result.push(first[index]);
    }
    if (second[index]) {
      result.push(second[index]);
    }
  }
  return result;
}

// 用字符串（日期）生成洗牌种子：同一天多次进入得到同一组词，隔天自动换一批
function seedFrom(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

// 确定性洗牌（mulberry32）：避免新词永远按 a→z 顺序取前 N 个
function shuffleWithSeed<T>(items: T[], seed: string): T[] {
  const result = items.slice();
  let state = seedFrom(seed);
  for (let index = result.length - 1; index > 0; index -= 1) {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    const random = ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    const target = Math.floor(random * (index + 1));
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

export function getWeakChunks(words: Word[], progress: ProgressMap): SessionItem[] {
  return flattenChunks(words)
    .filter((item) => {
      const record = progress[item.key];
      return Boolean(record && record.stage < 4 && (record.wrong > 0 || record.fuzzy > 0));
    })
    .sort((a, b) => {
      const left = progress[a.key];
      const right = progress[b.key];
      return (
        right.wrong - left.wrong ||
        right.fuzzy - left.fuzzy ||
        left.lastReview.localeCompare(right.lastReview)
      );
    });
}

// 到期的词块（包含已到复习日的 stage>=4 词块：仍按 7/15/30 天间隔做保持性复习，
// 「已掌握」是学习阶段标记，不代表此后永不复习）。
function getDueItems(all: SessionItem[], progress: ProgressMap, today: string): SessionItem[] {
  return all
    .filter((item) => {
      const record = progress[item.key];
      return Boolean(record && record.nextReview <= today);
    })
    .sort((a, b) => (progress[a.key]?.nextReview || '').localeCompare(progress[b.key]?.nextReview || ''));
}

// 今天刚学、还没在复习里再次巩固过的词块，用于当天巩固
function getSameDayItems(all: SessionItem[], progress: ProgressMap, today: string): SessionItem[] {
  return all.filter((item) => {
    const record = progress[item.key];
    if (!record || record.learnedAt !== today) {
      return false;
    }
    return record.correct + record.fuzzy + record.wrong <= 1;
  });
}

export function buildSession(
  mode: SessionMode,
  words: Word[],
  progress: ProgressMap,
  settings: Settings,
): SessionItem[] {
  const all = flattenChunks(words);
  const today = todayKey();
  const due = getDueItems(all, progress, today);
  // 未学词池按日期洗牌，否则每天取前 N 个永远是 abandon、absorb 这些 a 开头的词
  const fresh = shuffleWithSeed(
    all.filter((item) => !progress[item.key]),
    `fresh:${today}`,
  );
  const reviewPool = due.length
    ? due
    : shuffleWithSeed(getSameDayItems(all, progress, today), `same-day:${today}`);

  if (mode === 'review') {
    return reviewPool.slice(0, settings.dailyReview);
  }
  if (mode === 'learn') {
    return fresh.slice(0, settings.dailyNew);
  }
  if (mode === 'weak') {
    return getWeakChunks(words, progress).slice(0, settings.dailyReview);
  }
  return interleave(reviewPool.slice(0, settings.dailyReview), fresh.slice(0, settings.dailyNew));
}

export function rateChunk(progress: ProgressMap, item: SessionItem, rating: Rating): ProgressMap {
  const today = todayKey();
  const existing = progress[item.key];
  const baseStage = existing ? existing.stage : 0;
  let stage = baseStage;

  if (rating === 'good') {
    stage = Math.min(6, baseStage + 1);
  } else if (rating === 'hard') {
    stage = Math.max(1, baseStage);
  } else {
    stage = Math.max(0, baseStage - 1);
  }

  const intervals = [1, 1, 2, 4, 7, 15, 30];
  const updatedAt = Date.now();
  // 每次评分生成新版本：日期 + 时间戳 + 随机数。多设备同毫秒评分时由随机后缀
  // 确定唯一胜者；合并不再依赖会被 max 改写的计数和 updatedAt 来选排期。
  const nonce = Math.random().toString(36).slice(2, 10).padEnd(8, '0');
  const next: ChunkProgress = {
    key: item.key,
    word: item.word.word,
    chunk: item.chunk.chunk,
    stage,
    nextReview: addDays(today, intervals[stage]),
    lastReview: today,
    learnedAt: existing ? existing.learnedAt : today,
    correct: (existing ? existing.correct : 0) + (rating === 'good' ? 1 : 0),
    fuzzy: (existing ? existing.fuzzy : 0) + (rating === 'hard' ? 1 : 0),
    wrong: (existing ? existing.wrong : 0) + (rating === 'again' ? 1 : 0),
    updatedAt,
    revision: `${today}|${String(updatedAt).padStart(16, '0')}|rating:${nonce}`,
  };

  return {
    ...progress,
    [item.key]: next,
  };
}

export function bumpActivity(activity: DailyActivity, date = todayKey()): DailyActivity {
  return {
    ...activity,
    [date]: (activity[date] || 0) + 1,
  };
}

function computeStreak(activity: DailyActivity): number {
  const today = todayKey();
  let cursor = activity[today] ? today : addDays(today, -1);
  let streak = 0;

  while ((activity[cursor] || 0) > 0) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function getStats(words: Word[], progress: ProgressMap, activity: DailyActivity): LearningStats {
  const all = flattenChunks(words);
  const today = todayKey();
  const learned = all.filter((item) => Boolean(progress[item.key]));
  const mastered = learned.filter((item) => progress[item.key].stage >= 4);
  const due = getDueItems(all, progress, today);
  const sameDay = getSameDayItems(all, progress, today);
  const reviewPool = due.length ? due : sameDay;

  return {
    totalChunks: all.length,
    learnedChunks: learned.length,
    masteredChunks: mastered.length,
    dueChunks: due.length,
    reviewChunks: reviewPool.length,
    newChunks: all.length - learned.length,
    weakChunks: getWeakChunks(words, progress).length,
    todayNew: learned.filter((item) => progress[item.key].learnedAt === today).length,
    todayReviewed: learned.filter((item) => progress[item.key].lastReview === today).length,
    streak: computeStreak(activity),
    activity7: lastNDays(7).map(({ date, label }) => ({
      date,
      label,
      count: activity[date] || 0,
    })),
  };
}
