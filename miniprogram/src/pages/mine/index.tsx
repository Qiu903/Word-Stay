import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from '@tarojs/components';
import Taro from '@tarojs/taro';
import classnames from 'classnames';
import { useWords } from '@/context/words';
import { useLearningData } from '@/hooks/useLearningData';
import { getStats } from '@/utils/learning';
import { lastNDays } from '@/utils/date';
import { clearLearning } from '@/utils/storage';
import { getSyncState, subscribeSyncState, syncNow } from '@/utils/cloudSync';
import type { SyncState } from '@/utils/cloudSync';
import WordsLoading from '@/components/WordsLoading';
import styles from './index.module.scss';

function heatLevel(count: number, max: number): number {
  if (count <= 0) {
    return 0;
  }
  const ratio = count / max;
  if (ratio > 0.66) {
    return 3;
  }
  if (ratio > 0.33) {
    return 2;
  }
  return 1;
}

function formatSyncTime(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => (value < 10 ? `0${value}` : `${value}`);
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const MinePage: React.FC = () => {
  const { progress, settings, activity, refresh, updateSettings } = useLearningData();
  const { words, loading } = useWords();
  const stats = useMemo(() => getStats(words, progress, activity), [words, progress, activity]);
  const maxActivity = Math.max(1, ...stats.activity7.map((item) => item.count));

  const [sync, setSync] = useState<SyncState>(() => getSyncState());
  useEffect(() => subscribeSyncState(setSync), []);

  const syncStatusText = useMemo(() => {
    if (sync.status === 'disabled') {
      return sync.message;
    }
    if (sync.status === 'error' || sync.status === 'syncing') {
      return sync.message;
    }
    if (sync.lastSyncedAt) {
      return `上次同步 ${formatSyncTime(sync.lastSyncedAt)}`;
    }
    return '尚未同步';
  }, [sync]);

  const handleManualSync = () => {
    if (sync.status === 'disabled' || sync.status === 'syncing') {
      return;
    }
    Taro.showToast({ title: '开始同步', icon: 'none' });
    syncNow()
      .then(() => {
        refresh();
        const next = getSyncState();
        Taro.showToast({
          title: next.status === 'success' ? '同步完成' : next.message,
          icon: 'none',
        });
      })
      .catch(() => {
        Taro.showToast({ title: '同步失败，请稍后再试', icon: 'none' });
      });
  };

  const heatDays = useMemo(
    () => lastNDays(28).map(({ date }) => ({ date, count: activity[date] || 0 })),
    [activity],
  );
  const heatMax = Math.max(1, ...heatDays.map((day) => day.count));
  const heatTotal = heatDays.reduce((sum, day) => sum + day.count, 0);

  const adjust = (field: 'dailyNew' | 'dailyReview', delta: number) => {
    const step = field === 'dailyNew' ? 10 : 20;
    const min = field === 'dailyNew' ? 5 : 10;
    const max = field === 'dailyNew' ? 200 : 400;
    const current = settings[field];
    const next = Math.min(max, Math.max(min, current + delta * step));

    if (next === current) {
      Taro.showToast({ title: `范围 ${min}–${max}`, icon: 'none' });
      return;
    }
    if (field === 'dailyNew') {
      updateSettings({ dailyNew: next });
    } else {
      updateSettings({ dailyReview: next });
    }

    const tooMuch = field === 'dailyNew' ? next > 100 : next > 200;
    Taro.showToast({
      title: tooMuch ? '已保存，量大注意休息' : '已保存',
      icon: 'none',
      duration: tooMuch ? 2400 : 1500,
    });
  };

  const setExampleCount = (count: 1 | 2 | 3) => {
    updateSettings({ exampleCount: count });
    Taro.showToast({ title: '已保存', icon: 'none' });
  };

  const setAccent = (accent: 'uk' | 'us') => {
    updateSettings({ accent });
    Taro.showToast({ title: '已保存', icon: 'none' });
  };

  const handleReset = () => {
    Taro.showModal({
      title: '清空学习记录',
      content: '会删除所有词块的学习进度和连续天数，词库本身不受影响。确定清空吗？',
      confirmText: '清空',
      confirmColor: '#a34a3a',
    })
      .then((result) => {
        if (!result.confirm) {
          return;
        }
        clearLearning();
        refresh();
        Taro.showToast({ title: '已清空', icon: 'success' });
      })
      .catch((error) => {
        console.error('[Mine] 清空学习记录失败', error);
      });
  };

  if (loading) {
    return <WordsLoading />;
  }

  return (
    <View className={styles.page}>
      <Text className={styles.eyebrow}>MINE</Text>
      <Text className={styles.title}>我的</Text>
      <Text className={styles.subtitle}>学习进度保存在本地，云端自动备份</Text>

      <View className={styles.statsGrid}>
        <View className={styles.statTile}>
          <Text className={styles.statValue}>{stats.learnedChunks}</Text>
          <Text className={styles.statLabel}>已学词块</Text>
        </View>
        <View className={styles.statTile}>
          <Text className={styles.statValue}>{stats.masteredChunks}</Text>
          <Text className={styles.statLabel}>已掌握</Text>
        </View>
        <View className={styles.statTile}>
          <Text className={styles.statValue}>{stats.streak}</Text>
          <Text className={styles.statLabel}>连续天数</Text>
        </View>
        <View className={styles.statTile}>
          <Text className={styles.statValue}>{stats.todayReviewed}</Text>
          <Text className={styles.statLabel}>今日复习</Text>
        </View>
      </View>

      <View className={styles.card}>
        <View className={styles.cardHead}>
          <Text className={styles.cardTitle}>账号与同步</Text>
          <Text className={styles.cardMeta}>{sync.status === 'disabled' ? '本地模式' : '微信云'}</Text>
        </View>
        <Text className={styles.settingHint}>
          {sync.status === 'disabled'
            ? '进度只保存在这台手机上。配置云环境后，会自动开启多端同步和备份。'
            : '用微信身份自动识别账号，换手机打开同一微信即可恢复进度。'}
        </Text>
        <View className={styles.syncRow}>
          <Text className={styles.syncMeta}>{syncStatusText}</Text>
          {sync.status !== 'disabled' && (
            <View className={styles.syncBtn} onClick={handleManualSync}>
              <Text className={styles.syncText}>
                {sync.status === 'syncing' ? '同步中…' : '立即同步'}
              </Text>
            </View>
          )}
        </View>
      </View>

      <View className={styles.card}>
        <View className={styles.cardHead}>
          <Text className={styles.cardTitle}>最近 7 天</Text>
          <Text className={styles.cardMeta}>共 {stats.totalChunks} 个词块</Text>
        </View>
        <View className={styles.chart}>
          {stats.activity7.map((item) => (
            <View key={item.date} className={styles.barCol}>
              <Text className={styles.barCount}>{item.count}</Text>
              <View className={styles.barTrack}>
                <View
                  className={classnames(styles.bar, item.count === 0 && styles.barEmpty)}
                  style={{ height: `${Math.max(6, Math.round((item.count / maxActivity) * 100))}%` }}
                />
              </View>
              <Text className={styles.barLabel}>{item.label.replace('周', '')}</Text>
            </View>
          ))}
        </View>
      </View>

      <View className={styles.card}>
        <View className={styles.cardHead}>
          <Text className={styles.cardTitle}>近 28 天</Text>
          <Text className={styles.cardMeta}>共 {heatTotal} 次</Text>
        </View>
        <View className={styles.heatmap}>
          {heatDays.map((day) => (
            <View
              key={day.date}
              className={classnames(styles.heatCell, styles[`heat${heatLevel(day.count, heatMax)}`])}
            />
          ))}
        </View>
        <View className={styles.heatLegend}>
          <Text className={styles.heatLegendText}>少</Text>
          <View className={classnames(styles.heatDot, styles.heat0)} />
          <View className={classnames(styles.heatDot, styles.heat1)} />
          <View className={classnames(styles.heatDot, styles.heat2)} />
          <View className={classnames(styles.heatDot, styles.heat3)} />
          <Text className={styles.heatLegendText}>多</Text>
        </View>
      </View>

      <View className={styles.card}>
        <Text className={styles.cardTitle}>学习设置</Text>

        <View className={styles.settingRow}>
          <View className={styles.settingInfo}>
            <Text className={styles.settingLabel}>每日新学</Text>
            <Text className={styles.settingHint}>
              {settings.dailyNew > 100
                ? '已超过建议量，注意休息，可分成多次完成'
                : '每次最多学多少个新词块'}
            </Text>
          </View>
          <View className={styles.stepper}>
            <View className={styles.stepBtn} onClick={() => adjust('dailyNew', -1)}>
              <Text className={styles.stepSymbol}>−</Text>
            </View>
            <Text className={styles.stepValue}>{settings.dailyNew}</Text>
            <View className={styles.stepBtn} onClick={() => adjust('dailyNew', 1)}>
              <Text className={styles.stepSymbol}>+</Text>
            </View>
          </View>
        </View>

        <View className={styles.settingRow}>
          <View className={styles.settingInfo}>
            <Text className={styles.settingLabel}>每日复习</Text>
            <Text className={styles.settingHint}>
              {settings.dailyReview > 200
                ? '已超过建议量，注意休息，可分成多次完成'
                : '每次最多复习多少个到期词块'}
            </Text>
          </View>
          <View className={styles.stepper}>
            <View className={styles.stepBtn} onClick={() => adjust('dailyReview', -1)}>
              <Text className={styles.stepSymbol}>−</Text>
            </View>
            <Text className={styles.stepValue}>{settings.dailyReview}</Text>
            <View className={styles.stepBtn} onClick={() => adjust('dailyReview', 1)}>
              <Text className={styles.stepSymbol}>+</Text>
            </View>
          </View>
        </View>

        <View className={styles.settingColumn}>
          <View className={styles.settingInfo}>
            <Text className={styles.settingLabel}>例句数量</Text>
            <Text className={styles.settingHint}>从简单到难依次显示</Text>
          </View>
          <View className={styles.segment}>
            {[1, 2, 3].map((count) => (
              <View
                key={count}
                className={classnames(styles.segmentItem, settings.exampleCount === count && styles.segmentActive)}
                onClick={() => setExampleCount(count as 1 | 2 | 3)}
              >
                <Text
                  className={classnames(
                    styles.segmentText,
                    settings.exampleCount === count && styles.segmentTextActive,
                  )}
                >
                  {count} 条
                </Text>
              </View>
            ))}
          </View>
        </View>

        <View className={styles.settingRow}>
          <View className={styles.settingInfo}>
            <Text className={styles.settingLabel}>发音口音</Text>
            <Text className={styles.settingHint}>点击发音按钮时使用的读音</Text>
          </View>
          <View className={styles.segment}>
            {(['uk', 'us'] as const).map((accent) => (
              <View
                key={accent}
                className={classnames(styles.segmentItem, settings.accent === accent && styles.segmentActive)}
                onClick={() => setAccent(accent)}
              >
                <Text
                  className={classnames(
                    styles.segmentText,
                    settings.accent === accent && styles.segmentTextActive,
                  )}
                >
                  {accent === 'uk' ? '英音' : '美音'}
                </Text>
              </View>
            ))}
          </View>
        </View>
      </View>

      <View className={styles.resetCard}>
        <View className={styles.settingInfo}>
          <Text className={styles.settingLabel}>清空学习记录</Text>
          <Text className={styles.settingHint}>只删除进度，词库和设置保留</Text>
        </View>
        <View className={styles.resetBtn} onClick={handleReset}>
          <Text className={styles.resetText}>清空</Text>
        </View>
      </View>

      <View className={styles.about}>
        <Text className={styles.aboutBrand}>词住会 · Words Stay</Text>
        <Text className={styles.aboutText}>一个只做词块的背单词工具</Text>
        <Text className={styles.aboutText}>版本 0.1.0</Text>
      </View>
    </View>
  );
};

export default MinePage;
