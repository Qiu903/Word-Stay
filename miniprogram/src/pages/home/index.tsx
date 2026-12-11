import React, { useMemo, useState } from 'react';
import { Text, View } from '@tarojs/components';
import Taro from '@tarojs/taro';
import classnames from 'classnames';
import { useWords } from '@/context/words';
import { useLearningData } from '@/hooks/useLearningData';
import { getStats } from '@/utils/learning';
import { getTodayLabel, todayKey } from '@/utils/date';
import { loadIntroSeen, markIntroSeen } from '@/utils/storage';
import ProgressBar from '@/components/ProgressBar';
import IntroModal from '@/components/IntroModal';
import WordsLoading from '@/components/WordsLoading';
import styles from './index.module.scss';

const HomePage: React.FC = () => {
  const { progress, settings, activity } = useLearningData();
  const { words, loading } = useWords();
  const stats = useMemo(() => getStats(words, progress, activity), [words, progress, activity]);
  // 首次进入展示产品介绍；看过一次后写入标记，不再自动弹出
  const [showIntro, setShowIntro] = useState(() => !loadIntroSeen());
  const closeIntro = () => {
    markIntroSeen();
    setShowIntro(false);
  };

  const reviewTarget = Math.min(stats.reviewChunks, settings.dailyReview);
  const newTarget = Math.min(stats.newChunks, settings.dailyNew);
  const totalTarget = reviewTarget + newTarget;
  const doneToday = Math.min(activity[todayKey()] || 0, totalTarget);

  const startStudy = (mode: 'learn' | 'review' | 'mix') => {
    const count = mode === 'review' ? reviewTarget : mode === 'learn' ? newTarget : totalTarget;
    if (count === 0) {
      const emptyText =
        mode === 'review'
          ? '今天没有待复习的词块'
          : mode === 'learn'
            ? '今天没有待学习的新词块'
            : '今天没有待学习的词块';
      Taro.showToast({ title: emptyText, icon: 'none' });
      return;
    }
    console.log('[Home] 开始学习', mode, count);
    Taro.navigateTo({ url: `/pages/study/index?mode=${mode}` });
  };

  if (loading) {
    return <WordsLoading />;
  }

  return (
    <View className={styles.page}>
      <Text className={styles.eyebrow}>WORDS STAY</Text>
      <Text className={styles.title}>今天，先记住一个词块</Text>
      <Text className={styles.subtitle}>
        {getTodayLabel()} · 已连续学习 {stats.streak} 天
      </Text>

      <View className={styles.planCard}>
        <View className={styles.planHead}>
          <Text className={styles.planTitle}>今日计划</Text>
          <Text className={styles.planMeta}>{totalTarget} 个词块</Text>
        </View>

        <View className={styles.planNumbers}>
          <View className={styles.planItem}>
            <Text className={styles.planValue}>{reviewTarget}</Text>
            <Text className={styles.planLabel}>待复习</Text>
          </View>
          <View className={styles.planDivider} />
          <View className={styles.planItem}>
            <Text className={styles.planValue}>{newTarget}</Text>
            <Text className={styles.planLabel}>今日新学</Text>
          </View>
        </View>

        <View className={styles.todayProgress}>
          <View className={styles.todayHead}>
            <Text className={styles.todayLabel}>今日完成</Text>
            <Text className={styles.todayValue}>
              {doneToday} / {totalTarget}
            </Text>
          </View>
          <ProgressBar current={doneToday} total={totalTarget} />
        </View>

        <View
          className={classnames(styles.primaryBtn, totalTarget === 0 && styles.btnDisabled)}
          onClick={() => startStudy('mix')}
        >
          <Text className={styles.primaryText}>开始今日学习</Text>
        </View>

        <View className={styles.secondaryRow}>
          <View
            className={classnames(styles.secondaryBtn, reviewTarget === 0 && styles.btnDisabled)}
            onClick={() => startStudy('review')}
          >
            <Text className={styles.secondaryText}>复习 {reviewTarget}</Text>
          </View>
          <View
            className={classnames(styles.secondaryBtn, newTarget === 0 && styles.btnDisabled)}
            onClick={() => startStudy('learn')}
          >
            <Text className={styles.secondaryText}>新学 {newTarget}</Text>
          </View>
        </View>
      </View>

      <View className={styles.statsRow}>
        <View className={styles.statTile}>
          <Text className={styles.statValue}>{stats.masteredChunks}</Text>
          <Text className={styles.statLabel}>已掌握</Text>
        </View>
        <View className={styles.statTile}>
          <Text className={styles.statValue}>{stats.learnedChunks}</Text>
          <Text className={styles.statLabel}>已学词块</Text>
        </View>
        <View className={styles.statTile}>
          <Text className={styles.statValue}>{stats.todayReviewed}</Text>
          <Text className={styles.statLabel}>今日复习</Text>
        </View>
      </View>

      <View className={styles.weakCard} onClick={() => Taro.navigateTo({ url: '/pages/wrongbook/index' })}>
        <View className={styles.weakInfo}>
          <Text className={styles.weakTitle}>错词本</Text>
          <Text className={styles.weakHint}>
            {stats.weakChunks > 0 ? '把忘记和模糊的词块再练一遍' : '暂时没有需要强化的词块'}
          </Text>
        </View>
        <Text className={styles.weakCount}>{stats.weakChunks}</Text>
        <Text className={styles.weakArrow}>›</Text>
      </View>

      <View className={styles.noteCard}>
        <Text className={styles.noteTitle}>学习提示</Text>
        <Text className={styles.noteText}>
          先看单词和词块，回想它的意思，再点“查看答案”。想不起来不丢人，明天它会再来一次。
        </Text>
      </View>

      <Text className={styles.link} onClick={() => Taro.switchTab({ url: '/pages/library/index' })}>
        查看完整词库
      </Text>

      <IntroModal visible={showIntro} onClose={closeIntro} />
    </View>
  );
};

export default HomePage;
