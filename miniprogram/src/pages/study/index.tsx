import React, { useMemo, useState } from 'react';
import { Text, View } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import classnames from 'classnames';
import { WORDS } from '@/data/words';
import ProgressBar from '@/components/ProgressBar';
import ExampleList from '@/components/ExampleList';
import { buildSession, bumpActivity, getExamples, rateChunk } from '@/utils/learning';
import {
  loadActivity,
  loadProgress,
  loadSettings,
  saveActivity,
  saveProgress,
} from '@/utils/storage';
import type { Rating, SessionItem, SessionMode } from '@/types/progress';
import styles from './index.module.scss';

const MODE_LABELS: Record<SessionMode, string> = {
  learn: '新学',
  review: '复习',
  weak: '错词强化',
  mix: '今日学习',
};

const StudyPage: React.FC = () => {
  const router = useRouter();
  const rawMode = router.params.mode;
  const mode: SessionMode =
    rawMode === 'learn' || rawMode === 'review' || rawMode === 'weak' ? rawMode : 'mix';
  const [settings] = useState(() => loadSettings());
  const [progress, setProgress] = useState(() => loadProgress());
  const [session, setSession] = useState<SessionItem[]>(() =>
    buildSession(mode, WORDS, loadProgress(), loadSettings()),
  );
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [finished, setFinished] = useState(session.length === 0);
  const [counts, setCounts] = useState({ again: 0, hard: 0, good: 0 });

  const current = session[index];
  const examples = useMemo(
    () => (current ? getExamples(current.chunk, settings.exampleCount) : []),
    [current, settings.exampleCount],
  );

  const goHome = () => {
    Taro.switchTab({ url: '/pages/home/index' });
  };

  const handleBack = () => {
    Taro.navigateBack({ delta: 1 }).catch((error) => {
      console.error('[Study] 返回失败', error);
      goHome();
    });
  };

  const handleRate = (rating: Rating) => {
    if (!current) {
      return;
    }
    const nextProgress = rateChunk(progress, current, rating);
    saveProgress(nextProgress);
    saveActivity(bumpActivity(loadActivity()));
    setProgress(nextProgress);
    setCounts((previous) => ({ ...previous, [rating]: previous[rating] + 1 }));

    if (index + 1 >= session.length) {
      setFinished(true);
      return;
    }
    setIndex(index + 1);
    setRevealed(false);
  };

  const restart = () => {
    const next = buildSession(mode, WORDS, loadProgress(), settings);
    if (!next.length) {
      Taro.showToast({ title: '暂时没有更多词块', icon: 'none' });
      return;
    }
    setSession(next);
    setIndex(0);
    setRevealed(false);
    setFinished(false);
    setCounts({ again: 0, hard: 0, good: 0 });
    setProgress(loadProgress());
  };

  return (
    <View className={styles.page}>
      <View className={styles.topbar}>
        <View className={styles.back} onClick={handleBack}>
          <Text className={styles.backIcon}>‹</Text>
        </View>
        <View className={styles.modeBox}>
          <Text className={styles.modeLabel}>{MODE_LABELS[mode]}</Text>
          <Text className={styles.counter}>
            {session.length ? `${Math.min(index + 1, session.length)} / ${session.length}` : '0 / 0'}
          </Text>
        </View>
        <View className={styles.backPlaceholder} />
      </View>

      <ProgressBar
        current={finished ? session.length : index + (revealed ? 1 : 0)}
        total={session.length}
      />

      {session.length === 0 ? (
        <View className={styles.empty}>
          <Text className={styles.emptyTitle}>
            {mode === 'weak' ? '错词本已经清空' : '暂时没有需要学习的词块'}
          </Text>
          <Text className={styles.emptyText}>
            {mode === 'weak'
              ? '标记为忘记或模糊的词块都复习完了，继续保持。'
              : '今天到期的词块已经复习完，或者新词已经学完。明天再来看看。'}
          </Text>
          <View className={styles.emptyBtn} onClick={goHome}>
            <Text className={styles.emptyBtnText}>回到今日</Text>
          </View>
        </View>
      ) : finished ? (
        <View className={styles.summaryCard}>
          <Text className={styles.summaryKicker}>SESSION COMPLETE</Text>
          <Text className={styles.summaryTitle}>这一组完成了</Text>
          <Text className={styles.summaryText}>
            共 {session.length} 个词块。记住多少不重要，明天还会再见到它们。
          </Text>
          <View className={styles.summaryRow}>
            <View className={styles.summaryTile}>
              <Text className={styles.summaryValue}>{counts.good}</Text>
              <Text className={styles.summaryLabel}>认识</Text>
            </View>
            <View className={styles.summaryTile}>
              <Text className={styles.summaryValue}>{counts.hard}</Text>
              <Text className={styles.summaryLabel}>模糊</Text>
            </View>
            <View className={styles.summaryTile}>
              <Text className={styles.summaryValue}>{counts.again}</Text>
              <Text className={styles.summaryLabel}>忘记</Text>
            </View>
          </View>
          <View className={styles.primaryBtn} onClick={restart}>
            <Text className={styles.primaryText}>再学一组</Text>
          </View>
          <View className={styles.secondaryBtn} onClick={goHome}>
            <Text className={styles.secondaryText}>回到今日</Text>
          </View>
        </View>
      ) : (
        current && (
          <View className={styles.card}>
            <View className={styles.wordRow}>
              <Text className={styles.word}>{current.word.word}</Text>
              <Text className={styles.phonetic}>{current.word.phonetic.uk}</Text>
            </View>

            <View className={styles.senses}>
              {current.word.senses.map((sense, senseIndex) => (
                <View key={`${sense.pos}-${senseIndex}`} className={styles.sense}>
                  <Text className={styles.sensePos}>{sense.pos}</Text>
                  <Text className={styles.senseCn}>{sense.cn}</Text>
                </View>
              ))}
            </View>

            <View className={styles.chunkBox}>
              <Text className={styles.chunkLabel}>{current.chunk.core ? '核心词块' : '词块'}</Text>
              <Text className={styles.chunk}>{current.chunk.chunk}</Text>
            </View>

            {!revealed ? (
              <View className={styles.revealArea}>
                <Text className={styles.hint}>先回想这个词块的意思，再查看答案</Text>
                <View className={styles.revealBtn} onClick={() => setRevealed(true)}>
                  <Text className={styles.revealText}>查看答案</Text>
                </View>
              </View>
            ) : (
              <View className={styles.answerArea}>
                <Text className={styles.chunkCn}>{current.chunk.cn}</Text>
                <ExampleList examples={examples} />
                <View className={styles.ratingRow}>
                  <View
                    className={classnames(styles.ratingBtn, styles.ratingAgain)}
                    onClick={() => handleRate('again')}
                  >
                    <Text className={styles.ratingTitle}>忘记</Text>
                    <Text className={styles.ratingHint}>明天再来</Text>
                  </View>
                  <View
                    className={classnames(styles.ratingBtn, styles.ratingHard)}
                    onClick={() => handleRate('hard')}
                  >
                    <Text className={styles.ratingTitle}>模糊</Text>
                    <Text className={styles.ratingHint}>再巩固</Text>
                  </View>
                  <View
                    className={classnames(styles.ratingBtn, styles.ratingGood)}
                    onClick={() => handleRate('good')}
                  >
                    <Text className={styles.ratingTitle}>认识</Text>
                    <Text className={styles.ratingHint}>记住了</Text>
                  </View>
                </View>
              </View>
            )}
          </View>
        )
      )}
    </View>
  );
};

export default StudyPage;
