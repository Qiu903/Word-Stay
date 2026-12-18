import Taro from '@tarojs/taro';
import type { DailyActivity, ProgressMap, Settings } from '@/types/progress';
import type { Word } from '@/types/word';
import { emitLocalChange } from './syncBus';

const PREFIX = 'cizhuhui:mini:v1';

// 朗读遍数的上下限：storage 归一与 audio 消费端共用，保证两处边界一致
export const SPEAK_REPEAT_MIN = 1;
export const SPEAK_REPEAT_MAX = 5;

export const STORAGE_KEYS = {
  progress: `${PREFIX}:progress`,
  settings: `${PREFIX}:settings`,
  activity: `${PREFIX}:activity`,
  settingsUpdatedAt: `${PREFIX}:settingsUpdatedAt`,
  pendingClearAt: `${PREFIX}:pendingClearAt`,
  introSeen: `${PREFIX}:introSeen`,
  userProfile: `${PREFIX}:userProfile`,
  favorites: `${PREFIX}:favorites`,
  notebook: `${PREFIX}:notebook`,
  // 词库本地缓存：微信单条 storage 上限约 1MB，全量词库按首字母拆成多个 key
  wordCacheMeta: `${PREFIX}:wordCache:meta`,
  wordCacheLetter: (letter: string) => `${PREFIX}:wordCache:${letter}`,
};

export const DEFAULT_SETTINGS: Settings = {
  dailyNew: 10,
  dailyReview: 20,
  exampleCount: 2,
  accent: 'uk',
  autoSpeak: true,
  speakRepeatWord: 1,
  speakRepeatChunk: 1,
};

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = Taro.getStorageSync(key);
    if (!raw) {
      return fallback;
    }
    if (typeof raw === 'string') {
      return JSON.parse(raw) as T;
    }
    return raw as T;
  } catch (error) {
    console.error('[Storage] 读取失败', key, error);
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    Taro.setStorageSync(key, JSON.stringify(value));
  } catch (error) {
    console.error('[Storage] 写入失败', key, error);
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeSettings(input?: Partial<Settings>): Settings {
  const exampleCount = clamp(Number(input?.exampleCount ?? DEFAULT_SETTINGS.exampleCount), 1, 3) as 1 | 2 | 3;
  return {
    dailyNew: clamp(Number(input?.dailyNew ?? DEFAULT_SETTINGS.dailyNew), 1, 200),
    dailyReview: clamp(Number(input?.dailyReview ?? DEFAULT_SETTINGS.dailyReview), 1, 400),
    exampleCount,
    accent: input?.accent === 'us' ? 'us' : 'uk',
    autoSpeak: input?.autoSpeak !== false,
    speakRepeatWord: clamp(
      Number(input?.speakRepeatWord ?? DEFAULT_SETTINGS.speakRepeatWord),
      SPEAK_REPEAT_MIN,
      SPEAK_REPEAT_MAX,
    ),
    speakRepeatChunk: clamp(
      Number(input?.speakRepeatChunk ?? DEFAULT_SETTINGS.speakRepeatChunk),
      SPEAK_REPEAT_MIN,
      SPEAK_REPEAT_MAX,
    ),
  };
}

export function loadProgress(): ProgressMap {
  return readJson<ProgressMap>(STORAGE_KEYS.progress, {});
}

export function saveProgress(progress: ProgressMap): void {
  writeJson(STORAGE_KEYS.progress, progress);
  emitLocalChange('progress');
}

export function loadSettings(): Settings {
  return normalizeSettings(readJson<Partial<Settings>>(STORAGE_KEYS.settings, DEFAULT_SETTINGS));
}

// 设置更新时间：云同步用它判断本地和云端哪份设置更新
export function loadSettingsUpdatedAt(): number {
  try {
    return Number(Taro.getStorageSync(STORAGE_KEYS.settingsUpdatedAt)) || 0;
  } catch (error) {
    console.error('[Storage] 读取设置时间失败', error);
    return 0;
  }
}

export function saveSettings(settings: Settings): Settings {
  const normalized = normalizeSettings(settings);
  writeJson(STORAGE_KEYS.settings, normalized);
  try {
    Taro.setStorageSync(STORAGE_KEYS.settingsUpdatedAt, Date.now());
  } catch (error) {
    console.error('[Storage] 写入设置时间失败', error);
  }
  emitLocalChange('settings');
  return normalized;
}

export function loadActivity(): DailyActivity {
  return readJson<DailyActivity>(STORAGE_KEYS.activity, {});
}

export function saveActivity(activity: DailyActivity): void {
  writeJson(STORAGE_KEYS.activity, activity);
  emitLocalChange('activity');
}

// 清空学习记录后，云端也要清空，避免下次同步把旧进度合并回来
export function loadPendingClearAt(): number {
  try {
    return Number(Taro.getStorageSync(STORAGE_KEYS.pendingClearAt)) || 0;
  } catch (error) {
    console.error('[Storage] 读取清空标记失败', error);
    return 0;
  }
}

export function clearPendingClear(): void {
  try {
    Taro.removeStorageSync(STORAGE_KEYS.pendingClearAt);
  } catch (error) {
    console.error('[Storage] 清除清空标记失败', error);
  }
}

export function clearLearning(): void {
  try {
    Taro.removeStorageSync(STORAGE_KEYS.progress);
    Taro.removeStorageSync(STORAGE_KEYS.activity);
    Taro.setStorageSync(STORAGE_KEYS.pendingClearAt, Date.now());
    emitLocalChange('clear');
  } catch (error) {
    console.error('[Storage] 清空学习记录失败', error);
  }
}

// 首次进入的产品介绍是否已经看过：看过就不再自动弹出
export function loadIntroSeen(): boolean {
  try {
    return Boolean(Taro.getStorageSync(STORAGE_KEYS.introSeen));
  } catch (error) {
    console.error('[Storage] 读取介绍标记失败', error);
    return false;
  }
}

export function markIntroSeen(): void {
  try {
    Taro.setStorageSync(STORAGE_KEYS.introSeen, Date.now());
  } catch (error) {
    console.error('[Storage] 写入介绍标记失败', error);
  }
}

// 词库本地缓存 -----------------------------------------------------------------
// 全量词库较大，按单词首字母拆分存储，避免单条 storage 超限。

export interface CachedWordLibrary {
  version: string;
  words: Word[];
  cachedAt: number;
}

interface WordCacheMeta {
  version: string;
  cachedAt: number;
  letters: string[];
}

// 单个缓存分片的目标体积（UTF-8 字节）：微信单条 storage 约 1MB，这里留足余量
const WORD_CACHE_SHARD_BYTES = 400 * 1024;

function utf8Size(text: string): number {
  let size = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    size += code < 0x80 ? 1 : code < 0x800 ? 2 : 3;
  }
  return size;
}

function firstLetter(word: string): string {
  const ch = (word || '').trim().charAt(0).toLowerCase();
  return ch >= 'a' && ch <= 'z' ? ch : '#';
}

export function loadWordCache(): CachedWordLibrary | null {
  const meta = readJson<WordCacheMeta | null>(STORAGE_KEYS.wordCacheMeta, null);
  if (!meta || !Array.isArray(meta.letters) || meta.letters.length === 0) {
    return null;
  }
  const words: Word[] = [];
  meta.letters.forEach((letter) => {
    const part = readJson<Word[]>(STORAGE_KEYS.wordCacheLetter(letter), []);
    if (Array.isArray(part)) {
      words.push(...part);
    }
  });
  if (words.length === 0) {
    return null;
  }
  return { version: meta.version, words, cachedAt: meta.cachedAt };
}

export function saveWordCache(version: string, words: Word[]): void {
  const previous = readJson<WordCacheMeta | null>(STORAGE_KEYS.wordCacheMeta, null);
  const groups = new Map<string, Word[]>();
  words.forEach((word) => {
    const letter = firstLetter(word.word);
    if (!groups.has(letter)) {
      groups.set(letter, []);
    }
    groups.get(letter)!.push(word);
  });
  const letters: string[] = [];
  groups.forEach((list, letter) => {
    // 单个字母超过 400KB 时再按体积拆分，key 记为 a、a2、a3……，
    // 与 tools/export_cloud_words.py 的云端分片命名保持一致
    let current: Word[] = [];
    let currentBytes = 0;
    let shardIndex = 0;
    const flush = () => {
      if (!current.length) {
        return;
      }
      const token = shardIndex === 0 ? letter : `${letter}${shardIndex + 1}`;
      writeJson(STORAGE_KEYS.wordCacheLetter(token), current);
      letters.push(token);
      shardIndex += 1;
      current = [];
      currentBytes = 0;
    };
    list.forEach((word) => {
      const size = utf8Size(JSON.stringify(word)) + 2;
      if (current.length && currentBytes + size > WORD_CACHE_SHARD_BYTES) {
        flush();
      }
      current.push(word);
      currentBytes += size;
    });
    flush();
  });
  writeJson<WordCacheMeta>(STORAGE_KEYS.wordCacheMeta, {
    version,
    cachedAt: Date.now(),
    letters,
  });
  // 清理旧版本遗留的分片 key（例如早期用 a#2 命名），避免本地缓存越积越大
  if (previous && Array.isArray(previous.letters)) {
    previous.letters.forEach((token) => {
      if (letters.includes(token)) {
        return;
      }
      try {
        Taro.removeStorageSync(STORAGE_KEYS.wordCacheLetter(token));
      } catch (error) {
        console.error('[Storage] 清理旧词库缓存分片失败', token, error);
      }
    });
  }
}

export function clearWordCache(): void {
  const meta = readJson<WordCacheMeta | null>(STORAGE_KEYS.wordCacheMeta, null);
  if (meta && Array.isArray(meta.letters)) {
    meta.letters.forEach((letter) => {
      try {
        Taro.removeStorageSync(STORAGE_KEYS.wordCacheLetter(letter));
      } catch (error) {
        console.error('[Storage] 清除词库缓存分片失败', letter, error);
      }
    });
  }
  try {
    Taro.removeStorageSync(STORAGE_KEYS.wordCacheMeta);
  } catch (error) {
    console.error('[Storage] 清除词库缓存元信息失败', error);
  }
}
