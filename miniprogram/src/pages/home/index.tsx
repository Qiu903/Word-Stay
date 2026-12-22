import React, { useMemo, useState } from 'react';
import { Image, Text, View } from '@tarojs/components';
import Taro from '@tarojs/taro';
import classnames from 'classnames';
import { useWords } from '@/context/words';
import { useLearningData } from '@/hooks/useLearningData';
import { useToday } from '@/hooks/useToday';
import { getStats } from '@/utils/learning';
import { getTodayLabel } from '@/utils/date';
import { loadIntroSeen, markIntroSeen } from '@/utils/storage';
import ProgressBar from '@/components/ProgressBar';
import IntroModal from '@/components/IntroModal';
import WordsLoading from '@/components/WordsLoading';
import brandSeal from '@/assets/brand/logo-seal.png';
import styles from './index.module.scss';

const HomePage: React.FC = () => {
  const { progress, settings, activity } = useLearningData();
  const { words, loading } = useWords();
  const today = useToday();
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
  const doneToday = Math.min(activity[today] || 0, totalTarget);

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
      <View className={styles.masthead}>
        <Image className={styles.mastSeal} src={brandSeal} mode="aspectFit" />
        <Text className={styles.brand}>词块随身记</Text>
        <View className={styles.mastRule} />
        <Text className={styles.mastLabel}>Words Stay</Text>
      </View>

      <View className={styles.hero}>
        <Text className={styles.heroDate}>{getTodayLabel()}</Text>
        <Text className={styles.heroTitle}>今天，</Text>
        <Text className={styles.heroTitle}>先记住一个词块。</Text>
      </View>

      <View className={styles.plan}>
        <View className={styles.planHead}>
          <Text className={styles.planKicker}>今日计划</Text>
          <Text className={styles.planCount}>
            {doneToday} / {totalTarget}
          </Text>
        </View>

        <View className={styles.planNumbers}>
          <View className={styles.planCell}>
            <Text className={styles.planValue}>{reviewTarget}</Text>
            <Text className={styles.planLabel}>待复习</Text>
          </View>
          <View className={styles.planCell}>
            <Text className={styles.planValue}>{newTarget}</Text>
            <Text className={styles.planLabel}>今日新学</Text>
          </View>
        </View>

        <ProgressBar current={doneToday} total={totalTarget} />
      </View>

      <View
        className={classnames(styles.cta, totalTarget === 0 && styles.ctaDisabled)}
        onClick={() => startStudy('mix')}
      >
        <Text className={styles.ctaText}>开始今日学习</Text>
        <Text className={styles.ctaArrow}>→</Text>
      </View>

      <View className={styles.quickRow}>
        <View
          className={classnames(styles.quickBtn, reviewTarget === 0 && styles.btnDisabled)}
          onClick={() => startStudy('review')}
        >
          <Text className={styles.quickLabel}>只复习</Text>
          <Text className={styles.quickMeta}>{reviewTarget} 个词块</Text>
        </View>
        <View
          className={classnames(styles.quickBtn, newTarget === 0 && styles.btnDisabled)}
          onClick={() => startStudy('learn')}
        >
          <Text className={styles.quickLabel}>只学新词</Text>
          <Text className={styles.quickMeta}>{newTarget} 个词块</Text>
        </View>
      </View>

      <View className={styles.figures}>
        <View className={styles.figureCell}>
          <Text className={styles.figureValue}>{stats.masteredChunks}</Text>
            <Text className={styles.figureLabel}>已掌握词块</Text>
        </View>
        <View className={styles.figureCell}>
          <Text className={styles.figureValue}>{stats.learnedChunks}</Text>
          <Text className={styles.figureLabel}>已学词块</Text>
        </View>
        <View className={styles.figureCell}>
          <Text className={styles.figureValue}>{stats.todayReviewed}</Text>
          <Text className={styles.figureLabel}>今日复习</Text>
        </View>
        <View className={styles.figureCell}>
          <Text className={styles.figureValue}>{stats.streak}</Text>
          <Text className={styles.figureLabel}>连续天数</Text>
        </View>
      </View>

      <View className={styles.weakRow} onClick={() => Taro.navigateTo({ url: '/pages/wrongbook/index' })}>
        <View className={styles.weakMain}>
          <Text className={styles.weakTitle}>错词本</Text>
          <Text className={styles.weakHint}>
            {stats.weakChunks > 0 ? '把忘记和模糊的词块再练一遍' : '暂时没有需要强化的词块'}
          </Text>
        </View>
        <Text className={styles.weakCount}>{stats.weakChunks}</Text>
        <Text className={styles.weakArrow}>›</Text>
      </View>

      <View className={styles.note}>
        <Text className={styles.noteText}>
          先看单词和词块，回想它的意思，再点“查看答案”。想不起来不丢人，明天它会再来一次。
        </Text>
      </View>

      <Text className={styles.link} onClick={() => Taro.switchTab({ url: '/pages/library/index' })}>
        浏览完整词库 →
      </Text>

      <IntroModal visible={showIntro} onClose={closeIntro} />
    </View>
  );
};

export default HomePage;
