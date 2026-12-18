import Taro from '@tarojs/taro';
import { STORAGE_KEYS } from './storage';
import { emitLocalChange } from './syncBus';

// 手写识词保存下来的生词卡：本地存储 + 随 user_state 的 meta 文档云同步
export interface NotebookWord {
  id: string;
  word: string;
  raw?: string;
  corrected?: boolean;
  confidence?: number;
  createdAt: number;
  updatedAt: number;
}

export interface NotebookInput {
  word: string;
  raw?: string;
  corrected?: boolean;
  confidence?: number;
}

function normalizeItem(value: unknown): NotebookWord | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const item = value as Record<string, unknown>;
  const id = String(item.id || '').trim();
  const word = String(item.word || '').trim();
  if (!id || !word) {
    return null;
  }
  const createdAt = Number(item.createdAt) || Date.now();
  return {
    id,
    word,
    raw: typeof item.raw === 'string' ? item.raw : undefined,
    corrected: Boolean(item.corrected),
    confidence: typeof item.confidence === 'number' ? item.confidence : undefined,
    createdAt,
    updatedAt: Number(item.updatedAt) || createdAt,
  };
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
      .map(normalizeItem)
      .filter((item): item is NotebookWord => Boolean(item))
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch (error) {
    console.error('[Notebook] 读取失败', error);
    return [];
  }
}

export function saveNotebook(items: NotebookWord[]): void {
  try {
    Taro.setStorageSync(STORAGE_KEYS.notebook, JSON.stringify(items));
  } catch (error) {
    console.error('[Notebook] 写入失败', error);
  }
  emitLocalChange('notebook');
}

function makeId(): string {
  return `nb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

// 批量加入生词本：按小写去重，已存在的不重复添加
export function addNotebookWords(inputs: NotebookInput[]): { added: number; skipped: number } {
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
      createdAt: now,
      updatedAt: now,
    });
    added += 1;
  });

  if (fresh.length) {
    saveNotebook([...fresh, ...current]);
  }
  return { added, skipped };
}

// 修改生词卡的单词/词组：若改成已有词，则去掉重复项
export function updateNotebookWord(id: string, word: string): NotebookWord[] {
  const next = word.trim();
  const current = loadNotebook();
  const target = current.find((item) => item.id === id);
  if (!next || !target) {
    return current;
  }
  const updated: NotebookWord = {
    ...target,
    word: next,
    corrected: false,
    updatedAt: Date.now(),
  };
  const seen = new Set<string>([next.toLowerCase()]);
  const result: NotebookWord[] = [];
  current.forEach((item) => {
    if (item.id === id) {
      result.push(updated);
      return;
    }
    const key = item.word.toLowerCase();
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    result.push(item);
  });
  saveNotebook(result);
  return result;
}

export function removeNotebookWord(id: string): NotebookWord[] {
  const next = loadNotebook().filter((item) => item.id !== id);
  saveNotebook(next);
  return next;
}

// 云同步合并：按 id 取 updatedAt 更新的一份，本地/云端任一端修改都能保留
export function mergeNotebook(
  local: NotebookWord[],
  remote: unknown,
): { merged: NotebookWord[]; changed: boolean } {
  const map = new Map<string, NotebookWord>();
  local.forEach((item) => map.set(item.id, item));
  const remoteList = Array.isArray(remote) ? remote : [];
  remoteList.forEach((value) => {
    const item = normalizeItem(value);
    if (!item) {
      return;
    }
    const existing = map.get(item.id);
    if (!existing || item.updatedAt > existing.updatedAt) {
      map.set(item.id, item);
    }
  });
  const merged = Array.from(map.values()).sort((a, b) => b.createdAt - a.createdAt);
  const changed =
    merged.length !== local.length ||
    merged.some(
      (item, index) =>
        item.id !== local[index]?.id ||
        item.word !== local[index]?.word ||
        item.updatedAt !== local[index]?.updatedAt,
    );
  return { merged, changed };
}
