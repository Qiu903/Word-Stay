import Taro from '@tarojs/taro';
import type { DailyActivity, ProgressMap, Settings } from '@/types/progress';
import { emitLocalChange } from './syncBus';

const PREFIX = 'cizhuhui:mini:v1';

export const STORAGE_KEYS = {
  progress: `${PREFIX}:progress`,
  settings: `${PREFIX}:settings`,
  activity: `${PREFIX}:activity`,
  settingsUpdatedAt: `${PREFIX}:settingsUpdatedAt`,
  pendingClearAt: `${PREFIX}:pendingClearAt`,
  introSeen: `${PREFIX}:introSeen`,
};

export const DEFAULT_SETTINGS: Settings = {
  dailyNew: 10,
  dailyReview: 20,
  exampleCount: 2,
  accent: 'uk',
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
