import Taro from '@tarojs/taro';
import { STORAGE_KEYS, writeJson } from './storage';
import { toTombstones, type TombstoneMap } from './syncMerge';
import { emitLocalChange } from './syncBus';

export interface FavoriteItem {
  // 与学习进度共用同一套词块标识：word::chunk
  key: string;
  word: string;
  chunk: string;
  cn: string;
  addedAt: number;
}

export function loadFavorites(): FavoriteItem[] {
  try {
    const raw = Taro.getStorageSync(STORAGE_KEYS.favorites);
    if (!raw) {
      return [];
    }
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is FavoriteItem => Boolean(item && item.key));
  } catch (error) {
    console.error('[Favorites] 读取失败', error);
    return [];
  }
}

export function saveFavorites(items: FavoriteItem[]): boolean {
  const written = writeJson(STORAGE_KEYS.favorites, items);
  if (written) {
    emitLocalChange('favorites');
  }
  return written;
}

export function isFavorite(key: string): boolean {
  return loadFavorites().some((item) => item.key === key);
}

// 取消收藏的墓碑（key → 取消时间）：云同步据此让其他设备的旧收藏失效
export function loadFavoriteTombstones(): TombstoneMap {
  try {
    const raw = Taro.getStorageSync(STORAGE_KEYS.favoriteTombstones);
    if (!raw) {
      return {};
    }
    return toTombstones(typeof raw === 'string' ? JSON.parse(raw) : raw);
  } catch (error) {
    console.error('[Favorites] 读取墓碑失败', error);
    return {};
  }
}

export function saveFavoriteTombstones(tombstones: TombstoneMap): boolean {
  return writeJson(STORAGE_KEYS.favoriteTombstones, tombstones);
}

export function toggleFavorite(input: Omit<FavoriteItem, 'addedAt'>): FavoriteItem[] {
  const list = loadFavorites();
  const exists = list.some((item) => item.key === input.key);
  const next = exists
    ? list.filter((item) => item.key !== input.key)
    : [{ ...input, addedAt: Date.now() }, ...list];
  // 收藏列表没写成功时保持原状，避免界面显示已收藏/已取消但重进页面又变回去
  if (!saveFavorites(next)) {
    return list;
  }
  const tombstones = loadFavoriteTombstones();
  if (exists) {
    tombstones[input.key] = Date.now();
  } else {
    // 重新收藏以最新的 addedAt 胜出，旧墓碑可以直接移除
    delete tombstones[input.key];
  }
  saveFavoriteTombstones(tombstones);
  return next;
}

export function removeFavorite(key: string): FavoriteItem[] {
  const list = loadFavorites();
  const next = list.filter((item) => item.key !== key);
  if (!saveFavorites(next)) {
    return list;
  }
  const tombstones = loadFavoriteTombstones();
  tombstones[key] = Date.now();
  saveFavoriteTombstones(tombstones);
  return next;
}
