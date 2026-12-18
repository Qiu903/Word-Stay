import Taro from '@tarojs/taro';
import type { ChunkProgress, DailyActivity, ProgressMap, Settings } from '@/types/progress';
import { CLOUD_ENV_ID, cloudReady } from '@/config/cloud';
import {
  clearPendingClear,
  loadActivity,
  loadPendingClearAt,
  loadProgress,
  loadSettings,
  loadSettingsUpdatedAt,
  saveActivity,
  saveProgress,
  saveSettings,
} from './storage';
import { emitLocalChange, onLocalChange } from './syncBus';
import { loadFavorites, saveFavorites } from './favorites';
import type { FavoriteItem } from './favorites';
import { loadNotebook, mergeNotebook, saveNotebook } from './notebook';

// 微信原生云开发对象，仅在 weapp 且配置了云环境时可用
declare const wx: any;

const COLLECTION = 'user_state';
// 进度按分片存储：单个集合文档有大小上限，1 万词块拆成 8 片更安全
const SHARD_COUNT = 8;
const DEBOUNCE_MS = 5000;
const MIN_SHOW_SYNC_MS = 120 * 1000;
const LAST_SYNC_KEY = 'cizhuhui:mini:v1:lastSyncedAt';

export type SyncStatus = 'disabled' | 'idle' | 'syncing' | 'success' | 'error';

export interface SyncState {
  status: SyncStatus;
  lastSyncedAt: number;
  message: string;
}

type StateListener = (state: SyncState) => void;

const stateListeners = new Set<StateListener>();

let state: SyncState = {
  status: 'disabled',
  lastSyncedAt: 0,
  message: '云同步未开启',
};
let initialized = false;
let syncing = false;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let lastShowSyncAt = 0;

function setState(patch: Partial<SyncState>): void {
  state = { ...state, ...patch };
  stateListeners.forEach((listener) => {
    try {
      listener(state);
    } catch (error) {
      console.error('[Cloud] 状态监听失败', error);
    }
  });
}

export function getSyncState(): SyncState {
  return state;
}

export function subscribeSyncState(listener: StateListener): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

// 云开发是否已初始化并通过验证（可用于业务读写）。
// 仅当环境已配置、SDK 可用且 init 未失败时为 true。
export function isCloudVerified(): boolean {
  return initialized && state.status !== 'disabled' && state.status !== 'error';
}

function db() {
  return wx.cloud.database();
}

function readLastSyncedAt(): number {
  try {
    return Number(Taro.getStorageSync(LAST_SYNC_KEY)) || 0;
  } catch (error) {
    return 0;
  }
}

function writeLastSyncedAt(timestamp: number): void {
  try {
    Taro.setStorageSync(LAST_SYNC_KEY, timestamp);
  } catch (error) {
    console.error('[Cloud] 写入同步时间失败', error);
  }
}

// 按词块 key 稳定分片，保证同一词块每次落到同一片
function shardOf(key: string): number {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) % 1000003;
  }
  return hash % SHARD_COUNT;
}

function pickNewer(
  local: ChunkProgress | undefined,
  remote: ChunkProgress | undefined,
): ChunkProgress | undefined {
  if (!local) {
    return remote;
  }
  if (!remote) {
    return local;
  }
  if (remote.lastReview !== local.lastReview) {
    return remote.lastReview > local.lastReview ? remote : local;
  }
  // 同一天都有复习记录：保留练习次数更多的一方
  const localTotal = local.correct + local.fuzzy + local.wrong;
  const remoteTotal = remote.correct + remote.fuzzy + remote.wrong;
  return remoteTotal > localTotal ? remote : local;
}

function mergeProgress(local: ProgressMap, remote: ProgressMap) {
  const merged: ProgressMap = { ...local };
  let changed = false;
  Object.keys(remote).forEach((key) => {
    const next = pickNewer(local[key], remote[key]);
    if (next && next !== local[key]) {
      merged[key] = next;
      changed = true;
    }
  });
  return { merged, changed };
}

function mergeActivity(local: DailyActivity, remote: DailyActivity) {
  const merged: DailyActivity = { ...local };
  let changed = false;
  Object.keys(remote).forEach((date) => {
    const count = Number(remote[date]) || 0;
    if (count > (merged[date] || 0)) {
      merged[date] = count;
      changed = true;
    }
  });
  return { merged, changed };
}

// 拉取云端数据并与本地合并：进度按词块取较新记录，活跃度按天取较大值，设置按更新时间取较新
async function pullAndMerge(): Promise<void> {
  const collection = db().collection(COLLECTION);
  const [metaRes, progressRes] = await Promise.all([
    collection.where({ kind: 'meta' }).get(),
    collection.where({ kind: 'progress' }).get(),
  ]);

  const pendingClear = loadPendingClearAt() > 0;

  if (!pendingClear) {
    let remoteProgress: ProgressMap = {};
    progressRes.data.forEach((doc: any) => {
      remoteProgress = { ...remoteProgress, ...(doc.data || {}) };
    });
    const { merged, changed } = mergeProgress(loadProgress(), remoteProgress);
    if (changed) {
      saveProgress(merged);
    }
  }

  const meta = metaRes.data[0] as any;
  if (!meta) {
    return;
  }
  if (!pendingClear) {
    const { merged, changed } = mergeActivity(loadActivity(), meta.activity || {});
    if (changed) {
      saveActivity(merged);
    }
  }
  if (!pendingClear) {
    const localFavorites = loadFavorites();
    const remoteFavorites: FavoriteItem[] = Array.isArray(meta.favorites) ? meta.favorites : [];
    const favoriteMap = new Map<string, FavoriteItem>();
    localFavorites.forEach((item) => favoriteMap.set(item.key, item));
    remoteFavorites.forEach((item) => {
      if (!item || !item.key) {
        return;
      }
      const existing = favoriteMap.get(item.key);
      if (!existing || Number(item.addedAt) > existing.addedAt) {
        favoriteMap.set(item.key, {
          key: item.key,
          word: item.word || '',
          chunk: item.chunk || '',
          cn: item.cn || '',
          addedAt: Number(item.addedAt) || 0,
        });
      }
    });
    const mergedFavorites = Array.from(favoriteMap.values()).sort((a, b) => b.addedAt - a.addedAt);
    const favoritesChanged =
      mergedFavorites.length !== localFavorites.length ||
      mergedFavorites.some((item, index) => item.key !== localFavorites[index]?.key);
    if (favoritesChanged) {
      saveFavorites(mergedFavorites);
    }

    const localNotebook = loadNotebook();
    const { merged: mergedNotebook, changed: notebookChanged } = mergeNotebook(localNotebook, meta.notebook);
    if (notebookChanged) {
      saveNotebook(mergedNotebook);
    }
  }

  const remoteSettingsAt = Number(meta.settingsUpdatedAt) || 0;
  if (meta.settings && remoteSettingsAt > loadSettingsUpdatedAt()) {
    saveSettings(meta.settings as Settings);
  }
}

// 把本地数据整体写入云端（meta + 进度分片）
async function doPush(): Promise<void> {
  const collection = db().collection(COLLECTION);
  const [metaRes, progressRes] = await Promise.all([
    collection.where({ kind: 'meta' }).get(),
    collection.where({ kind: 'progress' }).get(),
  ]);

  const now = Date.now();
  const metaPayload = {
    kind: 'meta',
    settings: loadSettings(),
    activity: loadActivity(),
    favorites: loadFavorites(),
    notebook: loadNotebook(),
    settingsUpdatedAt: loadSettingsUpdatedAt(),
    updatedAt: now,
  };
  const metaId = (metaRes.data[0] as any)?._id;

  const shardIds = new Map<number, string>();
  progressRes.data.forEach((doc: any) => {
    shardIds.set(Number(doc.shard), doc._id);
  });

  const progress = loadProgress();
  const buckets: ProgressMap[] = Array.from({ length: SHARD_COUNT }, () => ({}));
  Object.keys(progress).forEach((key) => {
    buckets[shardOf(key)][key] = progress[key];
  });

  const tasks: Promise<unknown>[] = [
    metaId ? collection.doc(metaId).set({ data: metaPayload }) : collection.add({ data: metaPayload }),
  ];
  for (let shard = 0; shard < SHARD_COUNT; shard += 1) {
    const payload = { kind: 'progress', shard, data: buckets[shard], updatedAt: now };
    const id = shardIds.get(shard);
    tasks.push(id ? collection.doc(id).set({ data: payload }) : collection.add({ data: payload }));
  }
  await Promise.all(tasks);

  clearPendingClear();
  writeLastSyncedAt(now);
  setState({ status: 'success', lastSyncedAt: now, message: '同步完成' });
  emitLocalChange('cloud');
}

// 手动/启动同步：先拉取合并，再把合并结果写回云端
export async function syncNow(): Promise<void> {
  if (!cloudReady() || syncing) {
    return;
  }
  syncing = true;
  setState({ status: 'syncing', message: '正在同步…' });
  try {
    await pullAndMerge();
    await doPush();
  } catch (error) {
    console.error('[Cloud] 同步失败', error);
    setState({ status: 'error', message: '同步失败，稍后自动重试' });
  } finally {
    syncing = false;
  }
}

async function pushSoon(): Promise<void> {
  if (!cloudReady()) {
    return;
  }
  if (syncing) {
    schedulePush();
    return;
  }
  syncing = true;
  setState({ status: 'syncing', message: '正在保存…' });
  try {
    await doPush();
  } catch (error) {
    console.error('[Cloud] 保存失败', error);
    setState({ status: 'error', message: '保存失败，稍后自动重试' });
  } finally {
    syncing = false;
  }
}

// 学习过程中的写入不会每次都上传，攒 5 秒后统一推送
function schedulePush(): void {
  if (!cloudReady()) {
    return;
  }
  if (pushTimer) {
    clearTimeout(pushTimer);
  }
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void pushSoon();
  }, DEBOUNCE_MS);
}

// 回到前台时同步一次，避免多台设备数据差异过大
export function syncOnShow(): void {
  if (!cloudReady()) {
    return;
  }
  const now = Date.now();
  if (now - lastShowSyncAt < MIN_SHOW_SYNC_MS) {
    return;
  }
  lastShowSyncAt = now;
  void syncNow();
}

export function initCloudSync(): Promise<void> {
  if (initialized) {
    return Promise.resolve();
  }
  initialized = true;

  const lastSyncedAt = readLastSyncedAt();

  if (!CLOUD_ENV_ID) {
    setState({ status: 'disabled', lastSyncedAt, message: '云环境未配置' });
    return Promise.resolve();
  }
  if (process.env.TARO_ENV !== 'weapp' || typeof wx === 'undefined' || !wx.cloud) {
    setState({ status: 'disabled', lastSyncedAt, message: '当前环境不支持云同步' });
    return Promise.resolve();
  }

  try {
    wx.cloud.init({ env: CLOUD_ENV_ID, traceUser: true });
  } catch (error) {
    console.error('[Cloud] 初始化失败', error);
    setState({ status: 'error', lastSyncedAt, message: '云开发初始化失败' });
    return Promise.resolve();
  }

  setState({ status: 'idle', lastSyncedAt, message: '已连接微信云' });

  onLocalChange((kind) => {
    if (kind === 'cloud') {
      return;
    }
    schedulePush();
  });

  // 初始同步完成后再返回，方便外部（如词库）在云就绪后刷新数据
  return syncNow()
    .then(() => undefined)
    .catch(() => undefined);
}
