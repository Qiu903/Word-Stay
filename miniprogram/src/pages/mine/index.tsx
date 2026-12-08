import React, { useMemo } from 'react';
import { Text, View } from '@tarojs/components';
import Taro from '@tarojs/taro';
import classnames from 'classnames';
import { WORDS } from '@/data/words';
import { useLearningData } from '@/hooks/useLearningData';
import { getStats } from '@/utils/learning';
import { clearLearning } from '@/utils/storage';
import styles from './index.module.scss';

const MinePage: React.FC = () => {
  const { progress, settings, activity, refresh, updateSettings } = useLearningData();
  const stats = useMemo(() => getStats(WORDS, progress, activity), [progress, activity]);
  const maxActivity = Math.max(1, ...stats.activity7.map((item) => item.count));

  const adjust = (field: 'dailyNew' | 'dailyReview', delta: number) => {
    const step = field === 'dailyNew' ? 5 : 10;
    const min = field === 'dailyNew' ? 5 : 10;
    const max = field === 'dailyNew' ? 50 : 100;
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
    Taro.showToast({ title: '已保存', icon: 'none' });
  };

  const setExampleCount = (count: 1 | 2 | 3) => {
    updateSettings({ exampleCount: count });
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

  return (
    <View className={styles.page}>
      <Text className={styles.eyebrow}>MINE</Text>
      <Text className={styles.title}>我的</Text>
      <Text className={styles.subtitle}>把学习留在本地，不需要账号</Text>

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
        <Text className={styles.cardTitle}>学习设置</Text>

        <View className={styles.settingRow}>
          <View className={styles.settingInfo}>
            <Text className={styles.settingLabel}>每日新学</Text>
            <Text className={styles.settingHint}>每次最多学多少个新词块</Text>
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
            <Text className={styles.settingHint}>每次最多复习多少个到期词块</Text>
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
