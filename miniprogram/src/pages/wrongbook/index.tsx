import React, { useMemo } from 'react';
import { Text, View } from '@tarojs/components';
import Taro from '@tarojs/taro';
import classnames from 'classnames';
import { WORDS } from '@/data/words';
import { useLearningData } from '@/hooks/useLearningData';
import { getWeakChunks } from '@/utils/learning';
import styles from './index.module.scss';

const WrongbookPage: React.FC = () => {
  const { progress, settings } = useLearningData();
  const weak = useMemo(() => getWeakChunks(WORDS, progress), [progress]);

  const wrongTotal = useMemo(
    () => weak.reduce((sum, item) => sum + (progress[item.key]?.wrong || 0), 0),
    [weak, progress],
  );
  const fuzzyTotal = useMemo(
    () => weak.reduce((sum, item) => sum + (progress[item.key]?.fuzzy || 0), 0),
    [weak, progress],
  );
  const sessionSize = Math.min(weak.length, settings.dailyReview);

  const goBack = () => {
    Taro.navigateBack({ delta: 1 }).catch(() => {
      Taro.switchTab({ url: '/pages/home/index' });
    });
  };

  const startReview = () => {
    if (!weak.length) {
      Taro.showToast({ title: '错词本是空的', icon: 'none' });
      return;
    }
    Taro.navigateTo({ url: '/pages/study/index?mode=weak' });
  };

  return (
    <View className={styles.page}>
      <View className={styles.topbar}>
        <View className={styles.back} onClick={goBack}>
          <Text className={styles.backIcon}>‹</Text>
        </View>
        <Text className={styles.topTitle}>错词本</Text>
        <View className={styles.backPlaceholder} />
      </View>

      <Text className={styles.eyebrow}>REVIEW</Text>
      <Text className={styles.title}>错词本</Text>
      <Text className={styles.subtitle}>把忘记和模糊的词块集中再练一遍</Text>

      <View className={styles.summaryCard}>
        <View className={styles.summaryItem}>
          <Text className={styles.summaryValue}>{weak.length}</Text>
          <Text className={styles.summaryLabel}>待强化</Text>
        </View>
        <View className={styles.summaryDivider} />
        <View className={styles.summaryItem}>
          <Text className={styles.summaryValue}>{wrongTotal}</Text>
          <Text className={styles.summaryLabel}>累计忘记</Text>
        </View>
        <View className={styles.summaryDivider} />
        <View className={styles.summaryItem}>
          <Text className={styles.summaryValue}>{fuzzyTotal}</Text>
          <Text className={styles.summaryLabel}>累计模糊</Text>
        </View>
      </View>

      <View
        className={classnames(styles.primaryBtn, weak.length === 0 && styles.btnDisabled)}
        onClick={startReview}
      >
        <Text className={styles.primaryText}>
          {weak.length ? `开始强化复习（${sessionSize}）` : '暂无错词'}
        </Text>
      </View>

      <Text className={styles.note}>连续答对、升到第 4 阶后，词块会自动移出错词本。</Text>

      {weak.length === 0 ? (
        <View className={styles.empty}>
          <Text className={styles.emptyTitle}>错词本是空的</Text>
          <Text className={styles.emptyText}>学习时选过“忘记”或“模糊”的词块会出现在这里。</Text>
        </View>
      ) : (
        weak.map((item) => {
          const record = progress[item.key];
          return (
            <View key={item.key} className={styles.wordCard}>
              <View className={styles.wordHead}>
                <View className={styles.wordMain}>
                  <Text className={styles.word}>{item.word.word}</Text>
                  <Text className={styles.phonetic}>{item.word.phonetic.uk}</Text>
                </View>
                <View className={styles.badges}>
                  {record.wrong > 0 && <Text className={styles.badgeWrong}>忘 {record.wrong}</Text>}
                  {record.fuzzy > 0 && <Text className={styles.badgeFuzzy}>模 {record.fuzzy}</Text>}
                </View>
              </View>
              <Text className={styles.chunk}>{item.chunk.chunk}</Text>
              <Text className={styles.chunkCn}>{item.chunk.cn}</Text>
            </View>
          );
        })
      )}
    </View>
  );
};

export default WrongbookPage;
