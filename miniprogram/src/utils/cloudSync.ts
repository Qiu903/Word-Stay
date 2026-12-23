import Taro from '@tarojs/taro';
import type { ChunkProgress, DailyActivity, ProgressMap, Settings } from '@/types/progress';
import { CLOUD_ENV_ID, cloudReady } from '@/config/cloud';
import {
  clearPendingClear,
  isAccountDeletionPending,
  loadActivity,
  loadClearedAt,
  loadPendingClearAt,
  loadProgress,
  loadSettings,
  loadSettingsUpdatedAt,
  normalizeSettings,
  saveActivity,
  saveClearedAt,
  saveProgress,
  saveSettings,
} from './storage';
import { emitLocalChange, onLocalChange } from './syncBus';
import {
  loadFavoriteTombstones,
  loadFavorites,
  saveFavoriteTombstones,
  saveFavorites,
} from './favorites';
import type { FavoriteItem } from './favorites';
import {
  loadNotebook,
  loadNotebookTombstones,
  saveNotebook,
  saveNotebookTombstones,
} from './notebook';
import type { NotebookWord } from './notebook';
import {
  mergeActivityStates,
  mergeChunkRecords,
  mergeFavoriteStates,
  mergeNotebookStates,
  mergeProgressStates,
  pruneTombstones,
  type TombstoneMap,
} from './syncMerge';

declare const wx: any;

const COLLECTION = 'user_state';
const SHARD_COUNT = 8;
const DEBOUNCE_MS = 5000;
const MIN_SHOW_SYNC_MS = 120000;
const LAST_SYNC_KEY = 'cizhuhui:mini:v1:lastSyncedAt';
// 本地写入后延迟合并并上传；遇到其他设备并发写入时用 CAS 冲突重试
const REMOTE_PAGE_SIZE = 20;
const MAX_REMOTE_PAGES = 50;
const MAX_CONFLICT_ROUNDS = 4;
const RETRY_BASE_MS = 10000;
const RETRY_MAX_MS = 120000;

export type SyncStatus = 'disabled' | 'idle' | 'syncing' | 'success' | 'error';

export interface SyncState {
  status: SyncStatus;
  lastSyncedAt: number;
  message: string;
}

type CloudDoc = Record<string, any> & { _id: string; rev?: number };

let initialized = false;
let syncing = false;
let rerunRequested = false;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = RETRY_BASE_MS;
let listenerBound = false;
let internalWriteDepth = 0;
let lastShowSyncAt = 0;
// 注销账号后同步必须彻底停下，否则清空本地后定时器会把旧数据重新推回云端
let suspended = false;
let activePumpPromise: Promise<void> | null = null;

function readLastSyncedAt(): number {
  try {
    return Number(Taro.getStorageSync(LAST_SYNC_KEY)) || 0;
  } catch {
    return 0;
  }
}

let state: SyncState = {
  status: 'disabled',
  lastSyncedAt: readLastSyncedAt(),
  message: '云同步未启用',
};

const listeners = new Set<(next: SyncState) => void>();

export function getSyncState(): SyncState {
  return { ...state };
}

export function subscribeSyncState(listener: (next: SyncState) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function setState(next: SyncState): void {
  state = next;
  listeners.forEach((listener) => {
    try {
      listener(next);
    } catch (error) {
      console.error('[Sync] 状态监听失败', error);
    }
  });
}

// 「云可用」只代表 wx.cloud 已初始化成功：同步暂时失败（例如断网）不影响资料、
// 注销等依赖云能力的入口；它们会自己捕获网络错误并提示。
export function isCloudVerified(): boolean {
  return initialized;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// 同步内部合并写入本地时，不应再触发「本地变更 → 待上传」的调度
function withInternalWrite(action: () => void): void {
  internalWriteDepth += 1;
  try {
    action();
  } finally {
    internalWriteDepth -= 1;
  }
}

function database(): any {
  return wx.cloud.database();
}

function stateCollection(): any {
  return database().collection(COLLECTION);
}

function shardOf(key: string): number {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (hash * 31 + key.charCodeAt(index)) % 1000003;
  }
  return hash % SHARD_COUNT;
}

function revOf(doc: CloudDoc | null | undefined): number {
  const value = Number(doc?.rev);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function hasStoredRev(doc: CloudDoc): boolean {
  return typeof doc.rev === 'number' && Number.isFinite(doc.rev);
}

// 同一逻辑分片出现重复文档时（多端首次并发创建），选 rev 最大、_id 字典序最小的一份
// 作为规范文档，其余在成功写入后按 rev 条件清理。
function pickCanonical(docs: CloudDoc[]): CloudDoc | null {
  let best: CloudDoc | null = null;
  docs.forEach((doc) => {
    if (!best) {
      best = doc;
      return;
    }
    const currentRev = revOf(doc);
    const bestRev = revOf(best);
    if (currentRev > bestRev || (currentRev === bestRev && String(doc._id) < String(best._id))) {
      best = doc;
    }
  });
  return best;
}

async function fetchKindDocs(collection: any, kind: 'meta' | 'progress'): Promise<CloudDoc[]> {
  const docs: CloudDoc[] = [];
  for (let page = 0; page < MAX_REMOTE_PAGES; page += 1) {
    const result: any = await collection
      .where({ kind })
      // skip 分页必须有稳定顺序，否则其他设备并发写入时可能跨页重复/漏读
      .orderBy('_id', 'asc')
      .skip(page * REMOTE_PAGE_SIZE)
      .limit(REMOTE_PAGE_SIZE)
      .get();
    const batch = Array.isArray(result?.data) ? (result.data as CloudDoc[]) : [];
    docs.push(...batch);
    if (batch.length < REMOTE_PAGE_SIZE) {
      break;
    }
  }
  return docs;
}

interface RemoteState {
  metaDocs: CloudDoc[];
  progressDocs: CloudDoc[];
}

async function fetchRemoteState(): Promise<RemoteState> {
  const collection = stateCollection();
  const [metaDocs, progressDocs] = await Promise.all([
    fetchKindDocs(collection, 'meta'),
    fetchKindDocs(collection, 'progress'),
  ]);
  return { metaDocs, progressDocs };
}

interface MergedRemoteMeta {
  settings?: Settings;
  settingsUpdatedAt: number;
  activity: DailyActivity;
  favorites: FavoriteItem[];
  notebook: NotebookWord[];
  favoriteTombstones: TombstoneMap;
  notebookTombstones: TombstoneMap;
  clearedAt: number;
}

function mergeRemoteMeta(docs: CloudDoc[]): MergedRemoteMeta {
  // 先算所有 meta 文档里最新的「清空学习记录」时间：只有 clearedAt 不早于它的文档，
  // 其 activity 才是清空之后的数据；更旧的文档是清空前的快照，不能把旧打卡并回来。
  let clearedAt = 0;
  docs.forEach((doc) => {
    const stamp = Number(doc.clearedAt) || 0;
    if (stamp > clearedAt) {
      clearedAt = stamp;
    }
  });

  // 排序保证多份重复文档的合并结果与读取顺序无关
  const ordered = docs
    .slice()
    .sort((first, second) => String(first._id).localeCompare(String(second._id)));

  let settings: Settings | undefined;
  let settingsUpdatedAt = 0;
  let settingsRank = '';
  let activity: DailyActivity = {};
  let favorites: FavoriteItem[] = [];
  let notebook: NotebookWord[] = [];
  let favoriteTombstones: TombstoneMap = {};
  let notebookTombstones: TombstoneMap = {};

  ordered.forEach((doc) => {
    if (isRecord(doc.settings)) {
      const candidate = normalizeSettings(doc.settings as Partial<Settings>);
      const candidateAt = Number(doc.settingsUpdatedAt) || 0;
      const rank = `${candidateAt}|${JSON.stringify(candidate)}`;
      if (!settings || rank > settingsRank) {
        settings = candidate;
        settingsUpdatedAt = candidateAt;
        settingsRank = rank;
      }
    }

    const docClearedAt = Number(doc.clearedAt) || 0;
    if (clearedAt === 0 || docClearedAt >= clearedAt) {
      activity = mergeActivityStates(activity, isRecord(doc.activity) ? (doc.activity as DailyActivity) : {}).merged;
    }

    const favoriteResult = mergeFavoriteStates(
      favorites,
      doc.favorites,
      favoriteTombstones,
      doc.favoriteTombstones,
    );
    favorites = favoriteResult.merged;
    favoriteTombstones = favoriteResult.tombstones;

    const notebookResult = mergeNotebookStates(
      notebook,
      doc.notebook,
      notebookTombstones,
      doc.notebookTombstones,
    );
    notebook = notebookResult.merged;
    notebookTombstones = notebookResult.tombstones;
  });

  return {
    settings,
    settingsUpdatedAt,
    activity,
    favorites,
    notebook,
    favoriteTombstones,
    notebookTombstones,
    clearedAt,
  };
}

function mergeRemoteProgress(docs: CloudDoc[], minClearedAt: number): ProgressMap {
  const merged: ProgressMap = {};
  docs.forEach((doc) => {
    // 清空之前写入的分片不再参与合并（旧数据没有 clearedAt 字段，视为 0）
    if (minClearedAt > 0 && (Number(doc.clearedAt) || 0) < minClearedAt) {
      return;
    }
    if (!isRecord(doc.data)) {
      return;
    }
    Object.keys(doc.data).forEach((key) => {
      const candidate = doc.data[key] as ChunkProgress;
      const next = mergeChunkRecords(merged[key], candidate);
      if (next) {
        merged[key] = next;
      }
    });
  });
  return merged;
}

function applyRemote(remote: RemoteState): void {
  const remoteMeta = mergeRemoteMeta(remote.metaDocs);

  const localClearedBefore = loadClearedAt();
  if (remoteMeta.clearedAt > localClearedBefore) {
    // 其他设备清空了学习记录且比本地更晚：本地旧进度/打卡一并清掉，再合并
    withInternalWrite(() => {
      saveProgress({});
      saveActivity({});
    });
    saveClearedAt(remoteMeta.clearedAt);
  }

  const pendingClear = loadPendingClearAt() > 0;
  // 本地刚清空尚未上传成功时，不能把云端的旧进度又并回来
  const skipLearningMerge = pendingClear && localClearedBefore >= remoteMeta.clearedAt;

  if (remoteMeta.settings) {
    const localSettings = loadSettings();
    const localAt = loadSettingsUpdatedAt();
    const remoteRank = `${remoteMeta.settingsUpdatedAt}|${JSON.stringify(remoteMeta.settings)}`;
    const localRank = `${localAt}|${JSON.stringify(localSettings)}`;
    // 时间相同时用同样的字典序规则收敛到同一份设置，不能两端各留各的
    if (remoteRank > localRank) {
      withInternalWrite(() => {
        saveSettings(remoteMeta.settings as Settings, remoteMeta.settingsUpdatedAt);
      });
    }
  }

  const favoritesResult = mergeFavoriteStates(
    loadFavorites(),
    remoteMeta.favorites,
    loadFavoriteTombstones(),
    remoteMeta.favoriteTombstones,
  );
  if (favoritesResult.changed || favoritesResult.tombstonesChanged) {
    withInternalWrite(() => {
      if (favoritesResult.changed) {
        saveFavorites(favoritesResult.merged);
      }
      if (favoritesResult.tombstonesChanged) {
        saveFavoriteTombstones(favoritesResult.tombstones);
      }
    });
  }

  const notebookResult = mergeNotebookStates(
    loadNotebook(),
    remoteMeta.notebook,
    loadNotebookTombstones(),
    remoteMeta.notebookTombstones,
  );
  if (notebookResult.changed || notebookResult.tombstonesChanged) {
    withInternalWrite(() => {
      if (notebookResult.changed) {
        saveNotebook(notebookResult.merged);
      }
      if (notebookResult.tombstonesChanged) {
        saveNotebookTombstones(notebookResult.tombstones);
      }
    });
  }

  if (skipLearningMerge) {
    return;
  }

  const remoteProgress = mergeRemoteProgress(
    remote.progressDocs,
    Math.max(remoteMeta.clearedAt, loadClearedAt()),
  );
  const progressResult = mergeProgressStates(loadProgress(), remoteProgress);
  if (progressResult.changed) {
    withInternalWrite(() => {
      saveProgress(progressResult.merged);
    });
  }

  const activityResult = mergeActivityStates(loadActivity(), remoteMeta.activity);
  if (activityResult.changed) {
    withInternalWrite(() => {
      saveActivity(activityResult.merged);
    });
  }
}

// 条件更新：只有云端文档的 rev 仍是读取时的值才写入，成功返回 true；
// 旧数据没有 rev 字段时做一次性升级（写入后携带 rev）。
async function writeWithCas(
  collection: any,
  canonical: CloudDoc,
  updateData: Record<string, unknown>,
): Promise<boolean> {
  let result: any;
  if (hasStoredRev(canonical)) {
    result = await collection
      .where({ _id: canonical._id, rev: canonical.rev })
      .update({ data: updateData });
  } else {
    result = await collection.doc(canonical._id).update({ data: updateData });
  }
  const updated = Number(result?.stats?.updated) || 0;
  return updated > 0;
}

async function pushMeta(collection: any, remoteDocs: CloudDoc[], now: number): Promise<boolean> {
  const payload = {
    kind: 'meta',
    settings: loadSettings(),
    activity: loadActivity(),
    favorites: loadFavorites(),
    notebook: loadNotebook(),
    favoriteTombstones: pruneTombstones(loadFavoriteTombstones(), now),
    notebookTombstones: pruneTombstones(loadNotebookTombstones(), now),
    clearedAt: loadClearedAt(),
    settingsUpdatedAt: loadSettingsUpdatedAt(),
    updatedAt: now,
  };
  const canonical = pickCanonical(remoteDocs);
  if (!canonical) {
    await collection.add({ data: { ...payload, rev: 1 } });
    return true;
  }
  // update 对嵌套对象是合并语义：用 command.set 整体替换，清空的字段才会真正消失
  const command = database().command;
  const updateData = {
    kind: 'meta',
    settings: command.set(payload.settings),
    activity: command.set(payload.activity),
    favorites: command.set(payload.favorites),
    notebook: command.set(payload.notebook),
    favoriteTombstones: command.set(payload.favoriteTombstones),
    notebookTombstones: command.set(payload.notebookTombstones),
    clearedAt: payload.clearedAt,
    settingsUpdatedAt: payload.settingsUpdatedAt,
    updatedAt: now,
    rev: revOf(canonical) + 1,
  };
  return writeWithCas(collection, canonical, updateData);
}

async function pushProgress(collection: any, remoteDocs: CloudDoc[], now: number): Promise<boolean> {
  const progress = loadProgress();
  const buckets: ProgressMap[] = Array.from({ length: SHARD_COUNT }, () => ({}));
  Object.keys(progress).forEach((key) => {
    buckets[shardOf(key)][key] = progress[key];
  });

  const docsByShard: CloudDoc[][] = Array.from({ length: SHARD_COUNT }, () => []);
  remoteDocs.forEach((doc) => {
    const shard = Number(doc.shard);
    if (Number.isInteger(shard) && shard >= 0 && shard < SHARD_COUNT) {
      docsByShard[shard].push(doc);
    }
  });

  const clearedAt = loadClearedAt();
  const command = database().command;

  for (let shard = 0; shard < SHARD_COUNT; shard += 1) {
    const bucket = buckets[shard];
    const docs = docsByShard[shard];
    const hasLocalKeys = Object.keys(bucket).length > 0;
    if (!hasLocalKeys && docs.length === 0) {
      continue;
    }
    const canonical = pickCanonical(docs);
    if (!canonical) {
      await collection.add({
        data: {
          kind: 'progress',
          shard,
          data: bucket,
          clearedAt,
          updatedAt: now,
          rev: 1,
        },
      });
      continue;
    }
    const ok = await writeWithCas(collection, canonical, {
      kind: 'progress',
      shard,
      data: command.set(bucket),
      clearedAt,
      updatedAt: now,
      rev: revOf(canonical) + 1,
    });
    if (!ok) {
      return false;
    }
  }
  return true;
}

async function removeDuplicateDocs(
  collection: any,
  docs: CloudDoc[],
  canonical: CloudDoc | null,
): Promise<void> {
  if (!canonical) {
    return;
  }
  const extras = docs.filter((doc) => doc._id !== canonical._id);
  await Promise.all(
    extras.map(async (doc) => {
      if (!hasStoredRev(doc)) {
        return;
      }
      try {
        // 只删除读取后未被其他设备改动过的重复文档，避免误删并发写入的新数据
        await collection.where({ _id: doc._id, rev: doc.rev }).remove();
      } catch (error) {
        console.warn('[Sync] 清理重复文档失败', error);
      }
    }),
  );
}

async function pushState(remote: RemoteState): Promise<boolean> {
  const collection = stateCollection();
  const now = Date.now();

  const metaOk = await pushMeta(collection, remote.metaDocs, now);
  if (!metaOk) {
    return false;
  }
  const progressOk = await pushProgress(collection, remote.progressDocs, now);
  if (!progressOk) {
    return false;
  }

  // 全部写入成功后再清理重复文档；失败也不影响数据，下次同步继续合并
  const metaCanonical = pickCanonical(remote.metaDocs);
  await removeDuplicateDocs(collection, remote.metaDocs, metaCanonical);
  const shards = new Set<number>();
  remote.progressDocs.forEach((doc) => {
    const shard = Number(doc.shard);
    if (Number.isInteger(shard)) {
      shards.add(shard);
    }
  });
  await Promise.all(
    Array.from(shards).map((shard) => {
      const docs = remote.progressDocs.filter((doc) => Number(doc.shard) === shard);
      return removeDuplicateDocs(collection, docs, pickCanonical(docs));
    }),
  );
  return true;
}

async function runSyncCycle(): Promise<void> {
  let lastConflict: Error | null = null;
  for (let round = 0; round < MAX_CONFLICT_ROUNDS; round += 1) {
    const remote = await fetchRemoteState();
    applyRemote(remote);
    const ok = await pushState(remote);
    if (ok) {
      return;
    }
    lastConflict = new Error('云端数据已被其他设备更新，正在重试');
    await sleep(120 * (round + 1));
  }
  throw lastConflict || new Error('同步冲突重试次数过多');
}

function scheduleRetry(): void {
  if (retryTimer || !cloudReady() || suspended || isAccountDeletionPending()) {
    return;
  }
  const delay = retryDelay;
  retryDelay = Math.min(RETRY_MAX_MS, retryDelay * 2);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (!initialized) {
      void initCloudSync();
    } else {
      void pump('正在同步…');
    }
  }, delay);
}

function schedulePush(delay: number = DEBOUNCE_MS): void {
  if (!cloudReady() || suspended || isAccountDeletionPending()) {
    return;
  }
  if (pushTimer) {
    clearTimeout(pushTimer);
  }
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void pump('正在保存…');
  }, delay);
}

// 所有同步入口（首次进入 / 回前台 / 本地变更防抖 / 失败重试 / 手动同步）都走同一条
// 「先拉取并合并，再带版本号写回」的流程，本地旧快照不会再直接覆盖其他设备的新数据。
async function pump(syncMessage: string): Promise<void> {
  if (!cloudReady() || suspended || isAccountDeletionPending()) {
    return;
  }
  if (syncing) {
    rerunRequested = true;
    return;
  }
  syncing = true;
  setState({ ...state, status: 'syncing', message: syncMessage });

  const run = async (): Promise<void> => {
    let succeeded = false;
    let pendingAtStart = 0;
    try {
      pendingAtStart = loadPendingClearAt();
      await runSyncCycle();
      if (suspended || isAccountDeletionPending()) {
        return;
      }

      // 同步期间若用户又点了一次「清空」，保留 pendingClearAt 交给下一轮上传
      if (pendingAtStart > 0 && loadPendingClearAt() === pendingAtStart) {
        clearPendingClear();
      }

      const syncedAt = Date.now();
      try {
        Taro.setStorageSync(LAST_SYNC_KEY, syncedAt);
      } catch (error) {
        console.error('[Sync] 写入同步时间失败', error);
      }
      retryDelay = RETRY_BASE_MS;
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      succeeded = true;
      setState({ status: 'success', lastSyncedAt: syncedAt, message: '同步完成' });
      emitLocalChange('cloud');
    } catch (error) {
      if (suspended) {
        console.warn('[Sync] 同步已暂停', error);
        return;
      }
      console.error('[Sync] 同步失败', error);
      setState({ status: 'error', lastSyncedAt: state.lastSyncedAt, message: '同步失败，将自动重试' });
      scheduleRetry();
    } finally {
      syncing = false;
      if (succeeded && rerunRequested) {
        rerunRequested = false;
        schedulePush(0);
      } else if (!succeeded) {
        rerunRequested = false;
      }
    }
  };

  const task = run();
  activePumpPromise = task;
  try {
    await task;
  } finally {
    if (activePumpPromise === task) {
      activePumpPromise = null;
    }
  }
}

export function syncNow(): Promise<void> {
  return initCloudSync();
}

export function syncOnShow(): void {
  if (!cloudReady() || suspended || isAccountDeletionPending()) {
    return;
  }
  if (!initialized) {
    // 上次初始化失败（极少见）时，回到前台再试一次
    void initCloudSync();
    return;
  }
  const now = Date.now();
  if (now - lastShowSyncAt < MIN_SHOW_SYNC_MS) {
    return;
  }
  lastShowSyncAt = now;
  void pump('正在同步…');
}

// 注销账号等「永久停用同步」的场景：先停定时器、等当前一轮同步收尾，调用方随后才可删除云端数据。
// 若注销失败，调用 resumeSync() 恢复。
export async function suspendSync(): Promise<void> {
  if (suspended) {
    initialized = false;
    setState({
      status: 'disabled',
      lastSyncedAt: 0,
      message: isAccountDeletionPending() ? '注销待确认，云同步已暂停' : '云同步已停用',
    });
    return;
  }
  suspended = true;
  rerunRequested = false;
  if (pushTimer) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  retryDelay = RETRY_BASE_MS;
  if (activePumpPromise) {
    try {
      await activePumpPromise;
    } catch (error) {
      console.warn('[Sync] 等待同步停止时出错', error);
    }
  }
  initialized = false;
  setState({
    status: 'disabled',
    lastSyncedAt: 0,
    message: isAccountDeletionPending() ? '注销待确认，云同步已暂停' : '云同步已停用',
  });
}

export function resumeSync(): void {
  // 注销结果未确认前绝不恢复同步，否则旧本地数据会把刚删除的云端资料重新推上去。
  if (isAccountDeletionPending()) {
    return;
  }
  suspended = false;
  void initCloudSync();
}

export function initCloudSync(): Promise<void> {
  // 注销待确认时仍允许初始化 wx.cloud：重试注销依赖 isCloudVerified()，
  // 但初始化后必须停在同步入口之外。
  if (suspended && !isAccountDeletionPending()) {
    return Promise.resolve();
  }
  if (!cloudReady()) {
    setState({ status: 'disabled', lastSyncedAt: state.lastSyncedAt, message: '云同步未启用' });
    return Promise.resolve();
  }
  if (!initialized) {
    try {
      wx.cloud.init({ env: CLOUD_ENV_ID, traceUser: true });
    } catch (error) {
      console.error('[Sync] 云开发初始化失败', error);
      setState({
        status: 'error',
        lastSyncedAt: state.lastSyncedAt,
        message: '云同步初始化失败，稍后自动重试',
      });
      scheduleRetry();
      return Promise.resolve();
    }
    initialized = true;
  }
  if (isAccountDeletionPending()) {
    setState({
      status: 'disabled',
      lastSyncedAt: state.lastSyncedAt,
      message: '注销待确认，云同步已暂停',
    });
    return Promise.resolve();
  }
  if (!listenerBound) {
    listenerBound = true;
    onLocalChange((kind) => {
      if (kind === 'cloud' || internalWriteDepth > 0) {
        return;
      }
      schedulePush();
    });
  }
  if (state.status === 'disabled' || state.status === 'error') {
    setState({ status: 'idle', lastSyncedAt: readLastSyncedAt(), message: '已连接微信云' });
  }
  return pump('正在同步…');
}
