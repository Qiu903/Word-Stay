import Taro from '@tarojs/taro';
import { STORAGE_KEYS } from './storage';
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

export function saveFavorites(items: FavoriteItem[]): void {
  try {
    Taro.setStorageSync(STORAGE_KEYS.favorites, JSON.stringify(items));
  } catch (error) {
    console.error('[Favorites] 写入失败', error);
  }
  emitLocalChange('favorites');
}

export function isFavorite(key: string): boolean {
  return loadFavorites().some((item) => item.key === key);
}

export function toggleFavorite(input: Omit<FavoriteItem, 'addedAt'>): FavoriteItem[] {
  const list = loadFavorites();
  const exists = list.some((item) => item.key === input.key);
  const next = exists
    ? list.filter((item) => item.key !== input.key)
    : [{ ...input, addedAt: Date.now() }, ...list];
  saveFavorites(next);
  return next;
}

export function removeFavorite(key: string): FavoriteItem[] {
  const next = loadFavorites().filter((item) => item.key !== key);
  saveFavorites(next);
  return next;
}
