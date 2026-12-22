import Taro from '@tarojs/taro';
import { STORAGE_KEYS, writeJson } from './storage';
import {
  mergeNotebookStates,
  normalizeNotebookItem,
  toTombstones,
  type TombstoneMap,
} from './syncMerge';
import { emitLocalChange } from './syncBus';

// 手写识词保存下来的生词卡：本地存储 + 随 user_state 的 meta 文档云同步
export interface NotebookWord {
  id: string;
  word: string;
  raw?: string;
  corrected?: boolean;
  confidence?: number;
  // 离线词典补全的信息：是否真实英文单词、音标、中文释义
  phonetic?: string;
  translation?: string;
  valid?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface NotebookInput {
  word: string;
  raw?: string;
  corrected?: boolean;
  confidence?: number;
  phonetic?: string;
  translation?: string;
  valid?: boolean;
}

export function loadNotebook(): NotebookWord[] {
  try {
    const raw = Taro.getStorageSync(STORAGE_KEYS.notebook);
    if (!raw) {
      return [];
    }
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .map(normalizeNotebookItem)
      .filter((item): item is NotebookWord => Boolean(item))
      .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  } catch (error) {
    console.error('[Notebook] 读取失败', error);
    return [];
  }
}

export function saveNotebook(items: NotebookWord[]): boolean {
  const written = writeJson(STORAGE_KEYS.notebook, items);
  if (written) {
    emitLocalChange('notebook');
  }
  return written;
}

// 删除生词卡的墓碑（id → 删除时间）：云同步据此避免旧设备把已删卡片并回来
export function loadNotebookTombstones(): TombstoneMap {
  try {
    const raw = Taro.getStorageSync(STORAGE_KEYS.notebookTombstones);
    if (!raw) {
      return {};
    }
    return toTombstones(typeof raw === 'string' ? JSON.parse(raw) : raw);
  } catch (error) {
    console.error('[Notebook] 读取墓碑失败', error);
    return {};
  }
}

export function saveNotebookTombstones(tombstones: TombstoneMap): boolean {
  return writeJson(STORAGE_KEYS.notebookTombstones, tombstones);
}

function makeId(): string {
  return `nb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

// 批量加入生词本：按小写去重，已存在的不重复添加；saved 表示是否成功落盘
export function addNotebookWords(inputs: NotebookInput[]): { added: number; skipped: number; saved: boolean } {
  const current = loadNotebook();
  const seen = new Set(current.map((item) => item.word.toLowerCase()));
  const now = Date.now();
  const fresh: NotebookWord[] = [];
  let added = 0;
  let skipped = 0;

  inputs.forEach((input) => {
    const word = (input.word || '').trim();
    if (!word) {
      return;
    }
    const key = word.toLowerCase();
    if (seen.has(key)) {
      skipped += 1;
      return;
    }
    seen.add(key);
    fresh.push({
      id: makeId(),
      word,
      raw: input.raw,
      corrected: Boolean(input.corrected),
      confidence: input.confidence,
      phonetic: input.phonetic,
      translation: input.translation,
      valid: input.valid,
      createdAt: now,
      updatedAt: now,
    });
    added += 1;
  });

  let saved = true;
  if (fresh.length) {
    saved = saveNotebook([...fresh, ...current]);
  }
  return { added, skipped, saved };
}

export interface NotebookLookupUpdate {
  phonetic?: string;
  translation?: string;
  valid?: boolean;
}

// 批量回填离线词典信息（音标/释义/合法性），不改动用户可编辑字段
export function updateNotebookLookups(
  updates: Record<string, NotebookLookupUpdate>,
): NotebookWord[] {
  const current = loadNotebook();
  let changed = false;
  const now = Date.now();
  const next = current.map((item) => {
    const info = updates[item.word.toLowerCase()];
    if (!info) {
      return item;
    }
    const phonetic = info.phonetic ?? item.phonetic;
    const translation = info.translation ?? item.translation;
    const valid = info.valid ?? item.valid;
    if (
      phonetic === item.phonetic &&
      translation === item.translation &&
      valid === item.valid
    ) {
      return item;
    }
    changed = true;
    return {
      ...item,
      phonetic: phonetic || undefined,
      translation: translation || undefined,
      valid,
      updatedAt: now,
    };
  });
  if (changed && !saveNotebook(next)) {
    return current;
  }
  return next;
}

// 修改生词卡的单词/词组：若改成已有词，则去掉重复项；saved 表示是否成功落盘
export function updateNotebookWord(
  id: string,
  word: string,
): { items: NotebookWord[]; saved: boolean } {
  const next = word.trim();
  const current = loadNotebook();
  const target = current.find((item) => item.id === id);
  if (!next || !target) {
    return { items: current, saved: false };
  }
  const updated: NotebookWord = {
    ...target,
    word: next,
    corrected: false,
    phonetic: undefined,
    translation: undefined,
    valid: undefined,
    updatedAt: Date.now(),
  };
  const seen = new Set<string>([next.toLowerCase()]);
  const result: NotebookWord[] = [];
  const removedIds: string[] = [];
  current.forEach((item) => {
    if (item.id === id) {
      result.push(updated);
      return;
    }
    const key = item.word.toLowerCase();
    if (seen.has(key)) {
      removedIds.push(item.id);
      return;
    }
    seen.add(key);
    result.push(item);
  });
  if (!saveNotebook(result)) {
    return { items: current, saved: false };
  }
  if (removedIds.length) {
    const tombstones = loadNotebookTombstones();
    const now = Date.now();
    removedIds.forEach((removedId) => {
      tombstones[removedId] = now;
    });
    saveNotebookTombstones(tombstones);
  }
  return { items: result, saved: true };
}

export function removeNotebookWord(id: string): { items: NotebookWord[]; saved: boolean } {
  const current = loadNotebook();
  const next = current.filter((item) => item.id !== id);
  if (!saveNotebook(next)) {
    return { items: current, saved: false };
  }
  const tombstones = loadNotebookTombstones();
  tombstones[id] = Date.now();
  saveNotebookTombstones(tombstones);
  return { items: next, saved: true };
}

// 云同步合并：按 id 取 updatedAt 更新的一份，本地/云端任一端修改都能保留
export function mergeNotebook(
  local: NotebookWord[],
  remote: unknown,
): { merged: NotebookWord[]; changed: boolean } {
  const { merged, changed } = mergeNotebookStates(local, remote, {}, {});
  return { merged, changed };
}
