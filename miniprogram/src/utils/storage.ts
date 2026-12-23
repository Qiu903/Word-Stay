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
  favoriteTombstones: `${PREFIX}:favoriteTombstones`,
  notebook: `${PREFIX}:notebook`,
  notebookTombstones: `${PREFIX}:notebookTombstones`,
  // 最近一次「清空学习记录」的时间：云端清空后其他设备也要清掉本地旧进度
  clearedAt: `${PREFIX}:clearedAt`,
  // 注销请求已发出但本地尚未确认清理：存在时必须暂停云同步并重试注销
  accountDeletionPending: `${PREFIX}:accountDeletionPending`,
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

let lastWriteErrorToastAt = 0;

// 写入失败不能再只是 console.error：存储空间不足时用户会误以为进度已保存。
function notifyWriteFailure(key: string, error: unknown): void {
  console.error('[Storage] 写入失败', key, error);
  const now = Date.now();
  if (now - lastWriteErrorToastAt < 5000) {
    return;
  }
  lastWriteErrorToastAt = now;
  try {
    Taro.showToast({
      title: '保存失败，请清理微信存储空间后重试',
      icon: 'none',
      duration: 2500,
    });
  } catch (toastError) {
    console.error('[Storage] 提示存储失败信息时出错', toastError);
  }
}

// 注销进行中/结果未确认的持久标记：在云端确认并清空本地之前，任何云同步都不能启动。
export function isAccountDeletionPending(): boolean {
  try {
    return Boolean(Taro.getStorageSync(STORAGE_KEYS.accountDeletionPending));
  } catch (error) {
    console.error('[Storage] 读取注销状态失败', error);
    return true;
  }
}

export function setAccountDeletionPending(pending: boolean): boolean {
  try {
    if (pending) {
      Taro.setStorageSync(STORAGE_KEYS.accountDeletionPending, Date.now());
    } else {
      Taro.removeStorageSync(STORAGE_KEYS.accountDeletionPending);
    }
    return true;
  } catch (error) {
    console.error('[Storage] 更新注销状态失败', error);
    return false;
  }
}

// 供收藏/生词本等同样用 JSON 字符串落盘的模块复用：失败会统一提示用户
export function writeJson<T>(key: string, value: T): boolean {
  try {
    Taro.setStorageSync(key, JSON.stringify(value));
    return true;
  } catch (error) {
    notifyWriteFailure(key, error);
    return false;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const num = Number(value);
  return clamp(Number.isFinite(num) ? num : fallback, min, max);
}

export function normalizeSettings(input?: Partial<Settings>): Settings {
  const exampleCount = clampNumber(
    input?.exampleCount ?? DEFAULT_SETTINGS.exampleCount,
    DEFAULT_SETTINGS.exampleCount,
    1,
    3,
  ) as 1 | 2 | 3;
  return {
    dailyNew: clampNumber(
      input?.dailyNew ?? DEFAULT_SETTINGS.dailyNew,
      DEFAULT_SETTINGS.dailyNew,
      1,
      200,
    ),
    dailyReview: clampNumber(
      input?.dailyReview ?? DEFAULT_SETTINGS.dailyReview,
      DEFAULT_SETTINGS.dailyReview,
      1,
      400,
    ),
    exampleCount,
    accent: input?.accent === 'us' ? 'us' : 'uk',
    autoSpeak: input?.autoSpeak !== false,
    speakRepeatWord: clampNumber(
      input?.speakRepeatWord ?? DEFAULT_SETTINGS.speakRepeatWord,
      DEFAULT_SETTINGS.speakRepeatWord,
      SPEAK_REPEAT_MIN,
      SPEAK_REPEAT_MAX,
    ),
    speakRepeatChunk: clampNumber(
      input?.speakRepeatChunk ?? DEFAULT_SETTINGS.speakRepeatChunk,
      DEFAULT_SETTINGS.speakRepeatChunk,
      SPEAK_REPEAT_MIN,
      SPEAK_REPEAT_MAX,
    ),
  };
}

export function loadProgress(): ProgressMap {
  return readJson<ProgressMap>(STORAGE_KEYS.progress, {});
}

export function saveProgress(progress: ProgressMap): boolean {
  const written = writeJson(STORAGE_KEYS.progress, progress);
  if (written) {
    emitLocalChange('progress');
  }
  return written;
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

// updatedAt 可选：从云端拉取设置时保留云端的时间戳，避免两台设备来回「刷新时间」
export function saveSettings(settings: Settings, updatedAt?: number): Settings {
  const normalized = normalizeSettings(settings);
  if (!writeJson(STORAGE_KEYS.settings, normalized)) {
    // 主数据没写进去就不再刷新时间戳，避免「时间更新了、设置却没变」的假同步。
    return normalized;
  }
  const stamp = typeof updatedAt === 'number' && Number.isFinite(updatedAt) && updatedAt > 0
    ? updatedAt
    : Date.now();
  try {
    Taro.setStorageSync(STORAGE_KEYS.settingsUpdatedAt, stamp);
  } catch (error) {
    notifyWriteFailure(STORAGE_KEYS.settingsUpdatedAt, error);
  }
  emitLocalChange('settings');
  return normalized;
}

export function loadActivity(): DailyActivity {
  return readJson<DailyActivity>(STORAGE_KEYS.activity, {});
}

export function saveActivity(activity: DailyActivity): boolean {
  const written = writeJson(STORAGE_KEYS.activity, activity);
  if (written) {
    emitLocalChange('activity');
  }
  return written;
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

export function loadClearedAt(): number {
  try {
    return Number(Taro.getStorageSync(STORAGE_KEYS.clearedAt)) || 0;
  } catch (error) {
    console.error('[Storage] 读取清空时间失败', error);
    return 0;
  }
}

export function saveClearedAt(timestamp: number): void {
  try {
    Taro.setStorageSync(STORAGE_KEYS.clearedAt, timestamp);
  } catch (error) {
    console.error('[Storage] 写入清空时间失败', error);
  }
}

export function clearLearning(): void {
  try {
    const now = Date.now();
    Taro.removeStorageSync(STORAGE_KEYS.progress);
    Taro.removeStorageSync(STORAGE_KEYS.activity);
    Taro.setStorageSync(STORAGE_KEYS.pendingClearAt, now);
    Taro.setStorageSync(STORAGE_KEYS.clearedAt, now);
    emitLocalChange('clear');
  } catch (error) {
    notifyWriteFailure(STORAGE_KEYS.progress, error);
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
    const code = text.codePointAt(index) as number;
    if (code > 0xffff) {
      // 代理对（如 emoji / 生僻字）在 UTF-8 里是 4 字节，占两个 UTF-16 码元
      size += 4;
      index += 1;
      continue;
    }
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

const WORD_CACHE_KEY_PREFIX = `${PREFIX}:wordCache:`;

// 清掉词库缓存前缀下所有分片，可只保留 keep 中列出的 token（不含 meta）。
function sweepWordCacheKeys(keep?: string[]): void {
  let keys: string[] = [];
  try {
    keys = Taro.getStorageInfoSync().keys || [];
  } catch (error) {
    console.error('[Storage] 读取本地存储 key 列表失败', error);
    return;
  }
  keys.forEach((key) => {
    if (!key.startsWith(WORD_CACHE_KEY_PREFIX)) {
      return;
    }
    if (key === STORAGE_KEYS.wordCacheMeta) {
      return;
    }
    const token = key.slice(WORD_CACHE_KEY_PREFIX.length);
    if (keep && keep.includes(token)) {
      return;
    }
    try {
      Taro.removeStorageSync(key);
    } catch (error) {
      console.error('[Storage] 清理词库缓存分片失败', key, error);
    }
  });
}

export function saveWordCache(version: string, words: Word[]): boolean {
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
  let writeFailed = false;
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
      if (!writeJson(STORAGE_KEYS.wordCacheLetter(token), current)) {
        writeFailed = true;
      }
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
  if (writeFailed) {
    // 分片只写了一半时不能把新 meta 落盘，否则下次启动会读到不完整词库。
    // 缓存可以随时从云端重建，直接全部清掉最安全。
    clearWordCache();
    return false;
  }
  if (
    !writeJson<WordCacheMeta>(STORAGE_KEYS.wordCacheMeta, {
      version,
      cachedAt: Date.now(),
      letters,
    })
  ) {
    clearWordCache();
    return false;
  }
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
  // 再按实际存储的 key 扫一遍：即使旧 meta 丢过记录，也不会留下孤儿分片占空间
  sweepWordCacheKeys(letters);
  return true;
}

export function clearWordCache(): void {
  try {
    Taro.removeStorageSync(STORAGE_KEYS.wordCacheMeta);
  } catch (error) {
    console.error('[Storage] 清除词库缓存元信息失败', error);
  }
  // 按前缀扫描而不是只信任 meta.letters：写入中断或旧版本留下的孤儿分片也能清干净
  sweepWordCacheKeys();
}
