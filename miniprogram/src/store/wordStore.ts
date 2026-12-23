import { WORDS as SEED_WORDS } from '@/data/words';
import { cloudReady, WORD_LIBRARY_COLLECTION } from '@/config/cloud';
import { isCloudVerified } from '@/utils/cloudSync';
import { loadWordCache, saveWordCache } from '@/utils/storage';
import { compareVersion } from '@/utils/version';
import type { Word } from '@/types/word';

// 微信原生云开发对象，仅在 weapp 且配置了云环境时可用
declare const wx: any;

export type WordSource = 'seed' | 'cache' | 'cloud';

type WordListener = (words: Word[]) => void;
type ReadyListener = () => void;

// 云端就绪前的占位词库（24 个示例词），正式数据始终以云端 word_library 为准
let words: Word[] = SEED_WORDS;
let source: WordSource = 'seed';
let cachedVersion = '';
let ready = false;
let initPromise: Promise<void> | null = null;
let refreshInflight: Promise<void> | null = null;
let readyGuard: ReturnType<typeof setTimeout> | null = null;

const wordListeners = new Set<WordListener>();
const readyListeners = new Set<ReadyListener>();

// 首次启动且没有本地缓存时，最多等云端这么久；超时先展示种子词库，云端到了再更新
const READY_GUARD_MS = 3000;

function emitWords(): void {
  wordListeners.forEach((listener) => {
    try {
      listener(words);
    } catch (error) {
      console.error('[WordStore] 词库监听失败', error);
    }
  });
}

function setWords(next: Word[], nextSource: WordSource): void {
  words = next;
  source = nextSource;
  emitWords();
}

function markReady(): void {
  if (ready) {
    return;
  }
  ready = true;
  if (readyGuard) {
    clearTimeout(readyGuard);
    readyGuard = null;
  }
  readyListeners.forEach((listener) => {
    try {
      listener();
    } catch (error) {
      console.error('[WordStore] 就绪监听失败', error);
    }
  });
}

export function getWords(): Word[] {
  return words;
}

export function isWordsReady(): boolean {
  return ready;
}

export function getWordSource(): WordSource {
  return source;
}

export function subscribeWords(listener: WordListener): () => void {
  wordListeners.add(listener);
  return () => {
    wordListeners.delete(listener);
  };
}

export function subscribeWordsReady(listener: ReadyListener): () => void {
  readyListeners.add(listener);
  if (ready) {
    listener();
  }
  return () => {
    readyListeners.delete(listener);
  };
}

// 按 word 字段去重，保留首次出现
function dedupe(list: Word[]): Word[] {
  const seen = new Set<string>();
  return list.filter((word) => {
    const key = (word.word || '').toLowerCase();
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

// 从云端拉取词库并合并：集合里按首字母（大字母再按体积）存了多个文档，需分页拉取
// 客户端单次查询返回结果上限 1MB；导出端把单文档控制在 80KB 内，
// 这里一页取 8 个（约 640KB），既留足余量又把冷启动请求数压到最少
const CLOUD_PAGE_SIZE = 8;
const CLOUD_META_PAGE_SIZE = 20;
const CLOUD_MAX_PAGES = 200;

interface LibraryMetaDoc {
  version?: string;
  letter?: string;
}

// 只取版本号/分片名的轻量元数据：版本没变就不必每次启动都下载几 MB 的单词正文
async function fetchLibraryMeta(db: any): Promise<{ version: string; docs: LibraryMetaDoc[] }> {
  const docs: LibraryMetaDoc[] = [];
  for (let page = 0; page < CLOUD_MAX_PAGES; page += 1) {
    const { data } = await db
      .collection(WORD_LIBRARY_COLLECTION)
      .where({ kind: 'library' })
      .field({ version: true, letter: true })
      .orderBy('_id', 'asc')
      .skip(page * CLOUD_META_PAGE_SIZE)
      .limit(CLOUD_META_PAGE_SIZE)
      .get();
    if (!Array.isArray(data) || data.length === 0) {
      break;
    }
    docs.push(...(data as LibraryMetaDoc[]));
    if (data.length < CLOUD_META_PAGE_SIZE) {
      break;
    }
  }
  let version = '';
  docs.forEach((doc) => {
    if (doc.version && compareVersion(String(doc.version), version) > 0) {
      version = String(doc.version);
    }
  });
  return { version, docs };
}

async function refreshFromCloud(): Promise<void> {
  if (!cloudReady() || !isCloudVerified()) {
    return;
  }
  const db = wx.cloud.database();

  // 第一步：只取版本号（几十条元数据，体积很小）；本地缓存版本已经是最新就结束
  const meta = await fetchLibraryMeta(db);
  const maxVersion = meta.version;
  if (
    meta.docs.length > 0 &&
    cachedVersion &&
    maxVersion &&
    compareVersion(maxVersion, cachedVersion) <= 0
  ) {
    return;
  }

  const docs: any[] = [];
  for (let page = 0; page < CLOUD_MAX_PAGES; page += 1) {
    const { data } = await db
      .collection(WORD_LIBRARY_COLLECTION)
      .where({ kind: 'library' })
      .orderBy('_id', 'asc')
      .skip(page * CLOUD_PAGE_SIZE)
      .limit(CLOUD_PAGE_SIZE)
      .get();

    if (!Array.isArray(data) || data.length === 0) {
      break;
    }
    docs.push(...data);
    if (data.length < CLOUD_PAGE_SIZE) {
      break;
    }
  }

  if (docs.length === 0) {
    console.warn('[WordStore] 云端词库为空，请先导入数据到集合 word_library');
    return;
  }

  // 云端可能残留旧版本文档：只合并当前最新版本的文档，避免旧词条一直留着。
  // 同时用元数据条数校验新版本是否导入完整（控制台分片导入到一半时不写入本地缓存）。
  if (maxVersion) {
    const expected = meta.docs.filter((doc) => String(doc.version || '') === maxVersion).length;
    const got = docs.filter((doc) => String(doc.version || '') === maxVersion).length;
    if (expected === 0 || got !== expected) {
      console.warn('[WordStore] 新版本词库尚未导入完整，跳过本次刷新', got, expected);
      return;
    }
  }

  let foundVersion = '';
  const merged: Word[] = [];
  docs.forEach((doc) => {
    if (maxVersion && String(doc.version || '') !== maxVersion) {
      return;
    }
    if (doc.version && compareVersion(String(doc.version), foundVersion) > 0) {
      foundVersion = String(doc.version);
    }
    if (Array.isArray(doc.words)) {
      merged.push(...(doc.words as Word[]));
    }
  });

  const unique = dedupe(merged);
  if (unique.length === 0) {
    return;
  }

  const version = maxVersion || foundVersion || new Date().toISOString().slice(0, 10);
  cachedVersion = version;
  setWords(unique, 'cloud');
  saveWordCache(cachedVersion, unique);
}

function runRefresh(): Promise<void> {
  if (refreshInflight) {
    return refreshInflight;
  }
  const task = refreshFromCloud()
    .catch((error) => {
      console.error('[WordStore] 云端词库拉取失败', error);
    })
    .finally(() => {
      if (refreshInflight === task) {
        refreshInflight = null;
      }
    });
  refreshInflight = task;
  return task;
}

function startReadyGuard(): void {
  if (ready || readyGuard) {
    return;
  }
  // 云端初始化/拉取迟迟没有结果时才用种子兜底，期间保持 loading，避免页面误以为
  // 24 个示例词就是完整词库。
  readyGuard = setTimeout(() => {
    readyGuard = null;
    markReady();
  }, READY_GUARD_MS);
}

/**
 * 启动时调用：先读本地缓存（命中则立即就绪），再视情况从云端刷新。
 * 没有缓存时给云端最多 READY_GUARD_MS，超时先用种子词库兜底。
 */
export function ensureWords(): Promise<void> {
  if (initPromise) {
    return initPromise;
  }
  if (ready) {
    return Promise.resolve();
  }

  const task = (async () => {
    const cached = loadWordCache();
    if (cached && cached.words.length > 0) {
      cachedVersion = cached.version;
      setWords(cached.words, 'cache');
      markReady();
      if (isCloudVerified()) {
        await runRefresh();
      }
      return;
    }

    // 没有本地缓存：等待 app 在云初始化完成后触发 refreshWords()，或超时兜底。
    startReadyGuard();
    // 若调用时云已就绪，立即拉取；否则保持 loading（不再同步 markReady）。
    if (isCloudVerified()) {
      await runRefresh();
      markReady();
    }
  })();

  initPromise = task;
  return task.finally(() => {
    if (initPromise === task) {
      initPromise = null;
    }
  });
}

/**
 * 云初始化完成后由 app 调用，主动从云端刷新一次词库。
 * 幂等：已在拉取时复用同一次请求。
 */
export function refreshWords(): Promise<void> {
  return runRefresh().finally(() => {
    markReady();
  });
}
