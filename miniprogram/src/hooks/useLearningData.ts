import { useCallback, useState } from 'react';
import { useDidShow } from '@tarojs/taro';
import type { DailyActivity, ProgressMap, Settings } from '@/types/progress';
import {
  loadActivity,
  loadProgress,
  loadSettings,
  saveSettings,
} from '@/utils/storage';

export function useLearningData() {
  const [progress, setProgress] = useState<ProgressMap>(loadProgress);
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [activity, setActivity] = useState<DailyActivity>(loadActivity);

  const refresh = useCallback(() => {
    setProgress(loadProgress());
    setSettings(loadSettings());
    setActivity(loadActivity());
  }, []);

  useDidShow(refresh);

  const updateSettings = useCallback(
    (patch: Partial<Settings>) => {
      const next = saveSettings({ ...settings, ...patch });
      setSettings(next);
      return next;
    },
    [settings],
  );

  return {
    progress,
    settings,
    activity,
    refresh,
    updateSettings,
  };
}
