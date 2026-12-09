import Taro from '@tarojs/taro';
import type { DailyActivity, ProgressMap, Settings } from '@/types/progress';

const PREFIX = 'cizhuhui:mini:v1';

export const STORAGE_KEYS = {
  progress: `${PREFIX}:progress`,
  settings: `${PREFIX}:settings`,
  activity: `${PREFIX}:activity`,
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
}

export function loadSettings(): Settings {
  return normalizeSettings(readJson<Partial<Settings>>(STORAGE_KEYS.settings, DEFAULT_SETTINGS));
}

export function saveSettings(settings: Settings): Settings {
  const normalized = normalizeSettings(settings);
  writeJson(STORAGE_KEYS.settings, normalized);
  return normalized;
}

export function loadActivity(): DailyActivity {
  return readJson<DailyActivity>(STORAGE_KEYS.activity, {});
}

export function saveActivity(activity: DailyActivity): void {
  writeJson(STORAGE_KEYS.activity, activity);
}

export function clearLearning(): void {
  try {
    Taro.removeStorageSync(STORAGE_KEYS.progress);
    Taro.removeStorageSync(STORAGE_KEYS.activity);
  } catch (error) {
    console.error('[Storage] 清空学习记录失败', error);
  }
}
