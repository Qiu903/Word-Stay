// 云同步的纯合并函数：不依赖 Taro / wx，可单独做单元测试。
// 设计目标：任意两台设备无论以什么顺序合并同一批数据，得到的结果一致（可交换、幂等）。
import type { ChunkProgress, DailyActivity, ProgressMap } from '@/types/progress';
import type { FavoriteItem } from './favorites';
import type { NotebookWord } from './notebook';

export type TombstoneMap = Record<string, number>;

// 删除墓碑保留 90 天：足够覆盖长期离线设备，又不会让 meta 文档无限膨胀
export const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

function toFiniteNumber(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : 0;
}

export function toTombstones(value: unknown): TombstoneMap {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const result: TombstoneMap = {};
  Object.keys(value as Record<string, unknown>).forEach((key) => {
    const stamp = toFiniteNumber((value as Record<string, unknown>)[key]);
    if (key && stamp > 0) {
      result[key] = stamp;
    }
  });
  return result;
}

export function mergeTombstones(
  first: TombstoneMap | undefined,
  second: TombstoneMap | undefined,
): TombstoneMap {
  const merged: TombstoneMap = { ...toTombstones(first) };
  const other = toTombstones(second);
  Object.keys(other).forEach((key) => {
    const stamp = other[key];
    if (stamp > (merged[key] || 0)) {
      merged[key] = stamp;
    }
  });
  return merged;
}

export function tombstonesEqual(first: TombstoneMap, second: TombstoneMap): boolean {
  const firstKeys = Object.keys(first);
  const secondKeys = Object.keys(second);
  if (firstKeys.length !== secondKeys.length) {
    return false;
  }
  return firstKeys.every((key) => first[key] === second[key]);
}

export function pruneTombstones(tombstones: TombstoneMap, now = Date.now()): TombstoneMap {
  const cutoff = now - TOMBSTONE_TTL_MS;
  const result: TombstoneMap = {};
  Object.keys(tombstones).forEach((key) => {
    if (tombstones[key] >= cutoff) {
      result[key] = tombstones[key];
    }
  });
  return result;
}

// ---------------------------------------------------------------------------
// 学习进度：同一条词块记录按「最近一次复习时间 → 记录时间 → 总练习次数 → 稳定性」
// 选出一份作为排期依据；正确/模糊/忘记三项计数取两侧最大值，避免一台设备刚答对的
// 计数被另一台设备的旧记录整条覆盖。
// ---------------------------------------------------------------------------

function totalAttempts(record: ChunkProgress): number {
  return (
    toFiniteNumber(record.correct) +
    toFiniteNumber(record.fuzzy) +
    toFiniteNumber(record.wrong)
  );
}

function chunkScheduleKey(record: ChunkProgress): string {
  const pad = (value: number, width: number) => String(value).padStart(width, '0');
  return [
    record.lastReview || '',
    pad(toFiniteNumber(record.updatedAt), 16),
    pad(totalAttempts(record), 10),
    pad(toFiniteNumber(record.stage), 4),
    record.nextReview || '',
    record.learnedAt || '',
  ].join('|');
}

export function mergeChunkRecords(
  local: ChunkProgress | undefined,
  remote: ChunkProgress | undefined,
): ChunkProgress | undefined {
  if (!local) {
    return remote;
  }
  if (!remote) {
    return local;
  }
  const localKey = chunkScheduleKey(local);
  const remoteKey = chunkScheduleKey(remote);
  const winner = localKey >= remoteKey ? local : remote;

  const learnedCandidates = [local.learnedAt, remote.learnedAt]
    .filter((value): value is string => Boolean(value))
    .sort();
  const updatedAt = Math.max(toFiniteNumber(local.updatedAt), toFiniteNumber(remote.updatedAt));

  const merged: ChunkProgress = {
    ...winner,
    correct: Math.max(toFiniteNumber(local.correct), toFiniteNumber(remote.correct)),
    fuzzy: Math.max(toFiniteNumber(local.fuzzy), toFiniteNumber(remote.fuzzy)),
    wrong: Math.max(toFiniteNumber(local.wrong), toFiniteNumber(remote.wrong)),
    learnedAt: learnedCandidates[0] || winner.learnedAt || '',
  };
  if (updatedAt > 0) {
    merged.updatedAt = updatedAt;
  }
  return merged;
}

function chunkEqual(first: ChunkProgress | undefined, second: ChunkProgress | undefined): boolean {
  if (!first || !second) {
    return first === second;
  }
  return (
    first.key === second.key &&
    first.word === second.word &&
    first.chunk === second.chunk &&
    first.stage === second.stage &&
    first.nextReview === second.nextReview &&
    first.lastReview === second.lastReview &&
    first.learnedAt === second.learnedAt &&
    first.correct === second.correct &&
    first.fuzzy === second.fuzzy &&
    first.wrong === second.wrong &&
    toFiniteNumber(first.updatedAt) === toFiniteNumber(second.updatedAt)
  );
}

export function mergeProgressStates(
  local: ProgressMap,
  remote: ProgressMap,
): { merged: ProgressMap; changed: boolean } {
  const merged: ProgressMap = { ...local };
  let changed = false;
  Object.keys(remote || {}).forEach((key) => {
    const next = mergeChunkRecords(local[key], remote[key]);
    if (next && !chunkEqual(next, local[key])) {
      merged[key] = next;
      changed = true;
    }
  });
  return { merged, changed };
}

export function mergeActivityStates(
  local: DailyActivity,
  remote: DailyActivity,
): { merged: DailyActivity; changed: boolean } {
  const merged: DailyActivity = { ...local };
  let changed = false;
  Object.keys(remote || {}).forEach((date) => {
    const count = toFiniteNumber((remote || {})[date]);
    if (count > toFiniteNumber(local[date])) {
      merged[date] = count;
      changed = true;
    }
  });
  return { merged, changed };
}

// ---------------------------------------------------------------------------
// 收藏：并集 + addedAt 较新者胜出；取消/移除写入墓碑，避免旧设备把它并回来。
// ---------------------------------------------------------------------------

function normalizeFavorite(value: unknown): FavoriteItem | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const item = value as Record<string, unknown>;
  const key = String(item.key || '').trim();
  if (!key) {
    return null;
  }
  return {
    key,
    word: typeof item.word === 'string' ? item.word : '',
    chunk: typeof item.chunk === 'string' ? item.chunk : '',
    cn: typeof item.cn === 'string' ? item.cn : '',
    addedAt: toFiniteNumber(item.addedAt),
  };
}

function favoriteContentKey(item: FavoriteItem): string {
  return `${item.addedAt}|${item.word}|${item.chunk}|${item.cn}`;
}

function favoritesEqual(first: FavoriteItem[], second: FavoriteItem[]): boolean {
  if (first.length !== second.length) {
    return false;
  }
  return first.every((item, index) => {
    const other = second[index];
    return (
      Boolean(other) &&
      item.key === other.key &&
      item.word === other.word &&
      item.chunk === other.chunk &&
      item.cn === other.cn &&
      toFiniteNumber(item.addedAt) === toFiniteNumber(other.addedAt)
    );
  });
}

export function mergeFavoriteStates(
  local: FavoriteItem[],
  remote: unknown,
  localTombstones: TombstoneMap | undefined,
  remoteTombstones: unknown,
): { merged: FavoriteItem[]; tombstones: TombstoneMap; changed: boolean; tombstonesChanged: boolean } {
  const beforeTombstones = toTombstones(localTombstones);
  const tombstones = mergeTombstones(beforeTombstones, toTombstones(remoteTombstones));
  const map = new Map<string, FavoriteItem>();

  const consider = (value: unknown) => {
    const item = normalizeFavorite(value);
    if (!item) {
      return;
    }
    const existing = map.get(item.key);
    if (!existing) {
      map.set(item.key, item);
      return;
    }
    const candidateRank = favoriteContentKey(item);
    const existingRank = favoriteContentKey(existing);
    if (candidateRank > existingRank) {
      map.set(item.key, item);
    }
  };
  local.forEach(consider);
  if (Array.isArray(remote)) {
    remote.forEach(consider);
  }

  const merged: FavoriteItem[] = [];
  map.forEach((item) => {
    const tombstone = tombstones[item.key];
    if (tombstone !== undefined && tombstone >= item.addedAt) {
      return;
    }
    if (tombstone !== undefined) {
      // 删除之后又重新收藏：旧墓碑不再需要，清理掉避免下次误删
      delete tombstones[item.key];
    }
    merged.push(item);
  });
  merged.sort((a, b) => b.addedAt - a.addedAt || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

  return {
    merged,
    tombstones,
    changed: !favoritesEqual(local, merged),
    tombstonesChanged: !tombstonesEqual(beforeTombstones, tombstones),
  };
}

// ---------------------------------------------------------------------------
// 生词本：按 id 取 updatedAt 更新的一份 + 删除墓碑；同时间戳用内容做确定性排序。
// ---------------------------------------------------------------------------

export function normalizeNotebookItem(value: unknown): NotebookWord | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const item = value as Record<string, unknown>;
  const id = String(item.id || '').trim();
  const word = String(item.word || '').trim();
  if (!id || !word) {
    return null;
  }
  const createdAt = Number(item.createdAt) || Number(item.updatedAt) || 0;
  return {
    id,
    word,
    raw: typeof item.raw === 'string' ? item.raw : undefined,
    corrected: Boolean(item.corrected),
    confidence: typeof item.confidence === 'number' ? item.confidence : undefined,
    phonetic: typeof item.phonetic === 'string' && item.phonetic ? item.phonetic : undefined,
    translation:
      typeof item.translation === 'string' && item.translation ? item.translation : undefined,
    valid: typeof item.valid === 'boolean' ? item.valid : undefined,
    createdAt,
    updatedAt: Number(item.updatedAt) || createdAt,
  };
}

function notebookRank(item: NotebookWord): string {
  return `${item.updatedAt}|${JSON.stringify(item)}`;
}

function notebookEqual(first: NotebookWord, second: NotebookWord): boolean {
  return JSON.stringify(first) === JSON.stringify(second);
}

export function mergeNotebookStates(
  local: NotebookWord[],
  remote: unknown,
  localTombstones: TombstoneMap | undefined,
  remoteTombstones: unknown,
): { merged: NotebookWord[]; tombstones: TombstoneMap; changed: boolean; tombstonesChanged: boolean } {
  const beforeTombstones = toTombstones(localTombstones);
  const tombstones = mergeTombstones(beforeTombstones, toTombstones(remoteTombstones));
  const map = new Map<string, NotebookWord>();

  const consider = (value: unknown) => {
    const item = normalizeNotebookItem(value);
    if (!item) {
      return;
    }
    const existing = map.get(item.id);
    if (!existing || notebookRank(item) > notebookRank(existing)) {
      map.set(item.id, item);
    }
  };
  local.forEach(consider);
  if (Array.isArray(remote)) {
    remote.forEach(consider);
  }

  const merged: NotebookWord[] = [];
  const localById = new Map<string, NotebookWord>();
  local.forEach((item) => localById.set(item.id, item));
  map.forEach((item) => {
    const tombstone = tombstones[item.id];
    if (tombstone !== undefined && tombstone >= item.updatedAt) {
      return;
    }
    if (tombstone !== undefined) {
      delete tombstones[item.id];
    }
    merged.push(item);
  });
  merged.sort(
    (a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );

  let changed = merged.length !== local.length;
  if (!changed) {
    for (let index = 0; index < merged.length; index += 1) {
      const current = localById.get(merged[index].id);
      if (!current || !notebookEqual(current, merged[index])) {
        changed = true;
        break;
      }
    }
  }

  return {
    merged,
    tombstones,
    changed,
    tombstonesChanged: !tombstonesEqual(beforeTombstones, tombstones),
  };
}
