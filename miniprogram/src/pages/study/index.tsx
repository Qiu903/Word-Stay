import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Text, View } from '@tarojs/components';
import type { ITouchEvent } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import classnames from 'classnames';
import { useWords } from '@/context/words';
import ProgressBar from '@/components/ProgressBar';
import ExampleList from '@/components/ExampleList';
import AudioButton from '@/components/AudioButton';
import WordsLoading from '@/components/WordsLoading';
import backCardIcon from '@/assets/icons/back-card.png';
import { buildSession, bumpActivity, getExamples, rateChunk } from '@/utils/learning';
import { playPronunciation } from '@/utils/audio';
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

function formatDuration(seconds: number): string {
  if (seconds < 60) {
    return `${seconds} 秒`;
  }
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes} 分 ${rest} 秒` : `${minutes} 分钟`;
}

const StudyPage: React.FC = () => {
  const router = useRouter();
  const rawMode = router.params.mode;
  const mode: SessionMode =
    rawMode === 'learn' || rawMode === 'review' || rawMode === 'weak' ? rawMode : 'mix';
  const { words, loading } = useWords();
  const [settings] = useState(() => loadSettings());
  const [progress, setProgress] = useState(() => loadProgress());
  // 会话在词库就绪后由下方 effect 构建；先放空，避免用种子词库生成错误的会话
  const [session, setSession] = useState<SessionItem[]>([]);
  const [index, setIndex] = useState(0);
  // 记录「已揭示答案」的卡片索引：切换词卡后索引不再匹配，答案自动重新遮盖
  const [revealedIndex, setRevealedIndex] = useState(-1);
  const [finished, setFinished] = useState(false);
  const [counts, setCounts] = useState({ again: 0, hard: 0, good: 0 });
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [ratedIndexes, setRatedIndexes] = useState<Record<number, boolean>>({});
  // 刚点的评分档位：延迟翻页期间高亮对应按钮
  const [pendingRating, setPendingRating] = useState<Rating | null>(null);
  const busyRef = useRef(false);
  const retriedRef = useRef<Set<string>>(new Set());
  // 换卡后的短暂锁定时间戳：防止评分连击误触到下一张卡的「查看答案」
  const revealLockRef = useRef(0);
  // 延迟翻页定时器：评分后先停留当前词卡，稍后再切换
  const advanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const current = session[index];
  // 新学 / 今日学习：词块释义直接展示（今日学习里交错的复习卡也不遮盖）；
  // 只有专门的复习 / 错词强化模式，才需要先主动回想再点「查看答案」
  const autoReveal = mode === 'learn' || mode === 'mix';
  // 只有当前这张卡被揭示过才显示答案，换卡后索引不匹配，答案自动遮盖
  const showAnswer = revealedIndex === index || autoReveal;
  const examples = useMemo(
    () => (current ? getExamples(current.chunk, settings.exampleCount) : []),
    [current, settings.exampleCount],
  );

  // 按进入模式设置导航栏标题，避免所有模式都显示「学习」
  useEffect(() => {
    Taro.setNavigationBarTitle({ title: MODE_LABELS[mode] });
  }, [mode]);

  // 切换词块后自动朗读一次单词
  useEffect(() => {
    if (finished || !current) {
      return;
    }
    playPronunciation(current.word.word, settings.accent);
  }, [index, session]);

  // 每切换一张词卡都重置揭示状态，保证每张卡都要重新点「查看答案」
  useEffect(() => {
    setRevealedIndex(-1);
    setPendingRating(null);
  }, [index]);

  // 词库就绪后构建本组会话；已经开始（session 非空）后不再重建，避免打断正在进行的学习
  useEffect(() => {
    if (loading || session.length > 0) {
      return;
    }
    const built = buildSession(mode, words, loadProgress(), settings);
    setSession(built);
    setFinished(built.length === 0);
  }, [words, loading, mode, session.length]);

  // 页面卸载时清理未执行的延迟翻页
  useEffect(
    () => () => {
      if (advanceTimerRef.current) {
        clearTimeout(advanceTimerRef.current);
        advanceTimerRef.current = null;
      }
    },
    [],
  );

  // 取消待执行的延迟翻页（手动换卡时避免定时器把词卡再跳到下一张）
  const cancelPendingAdvance = () => {
    if (advanceTimerRef.current) {
      clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = null;
    }
    busyRef.current = false;
  };

  const goHome = () => {
    Taro.switchTab({ url: '/pages/home/index' });
  };

  // 点击「查看答案」：换卡后 400ms 内忽略，避免评分时的手快连击把下一张卡直接揭开
  const handleReveal = () => {
    if (Date.now() - revealLockRef.current < 400) {
      return;
    }
    setRevealedIndex(index);
  };

  const handleRate = (rating: Rating) => {
    if (!current || busyRef.current || ratedIndexes[index]) {
      return;
    }
    busyRef.current = true;
    setRatedIndexes((previous) => ({ ...previous, [index]: true }));
    setPendingRating(rating);
    if (process.env.TARO_ENV === 'weapp') {
      Taro.vibrateShort({ type: 'light' }).catch(() => {});
    }

    const nextProgress = rateChunk(progress, current, rating);
    saveProgress(nextProgress);
    saveActivity(bumpActivity(loadActivity()));
    setProgress(nextProgress);
    setCounts((previous) => ({ ...previous, [rating]: previous[rating] + 1 }));

    // 选「忘记」时，把这个词块追加到本组末尾，当天再练一次
    const shouldRetry = rating === 'again' && !retriedRef.current.has(current.key);
    if (shouldRetry) {
      retriedRef.current.add(current.key);
      setSession((previous) => [...previous, current]);
    }

    const nextLength = session.length + (shouldRetry ? 1 : 0);
    // 延迟翻页：评分后先停留在当前词卡，让用户再看一眼答案，稍后再切到下一张
    advanceTimerRef.current = setTimeout(() => {
      advanceTimerRef.current = null;
      if (index + 1 >= nextLength) {
        setFinished(true);
        busyRef.current = false;
        return;
      }
      revealLockRef.current = Date.now();
      setIndex(index + 1);
      setTimeout(() => {
        busyRef.current = false;
      }, 260);
    }, 500);
  };

  const goNext = () => {
    cancelPendingAdvance();
    if (index + 1 >= session.length) {
      Taro.showToast({ title: '已经是最后一个词块', icon: 'none' });
      return;
    }
    revealLockRef.current = Date.now();
    setIndex(index + 1);
  };

  const goPrev = (showTip = false) => {
    cancelPendingAdvance();
    if (index === 0) {
      Taro.showToast({ title: '已经是第一个词块', icon: 'none' });
      return;
    }
    revealLockRef.current = Date.now();
    setIndex(index - 1);
    if (showTip) {
      Taro.showToast({ title: '已返回上一个词块', icon: 'none' });
    }
  };

  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const cardRef = useRef<any>(null);

  const finishGesture = (startX: number, startY: number, endX: number, endY: number) => {
    if (finished || !current) {
      return;
    }
    const dx = endX - startX;
    const dy = endY - startY;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    const threshold = 60;

    // 只保留左右滑动切换词卡；答案只能通过点击「查看答案」展示
    if (absX > threshold && absX > absY * 1.2) {
      if (dx < 0) {
        goNext();
      } else {
        goPrev();
      }
    }
  };

  const handleTouchStart = (event: ITouchEvent) => {
    const touch = event.touches[0];
    if (touch) {
      touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    }
  };

  const handleTouchEnd = (event: ITouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start) {
      return;
    }
    const touch = event.changedTouches[0];
    if (!touch) {
      return;
    }
    finishGesture(start.x, start.y, touch.clientX, touch.clientY);
  };

  // H5 预览没有触摸事件，补一套鼠标拖拽，方便在电脑上测试手势
  useEffect(() => {
    if (process.env.TARO_ENV !== 'h5') {
      return;
    }
    const node = cardRef.current as HTMLElement | null;
    if (!node) {
      return;
    }
    let start: { x: number; y: number } | null = null;
    const onMouseDown = (event: MouseEvent) => {
      start = { x: event.clientX, y: event.clientY };
    };
    const onMouseUp = (event: MouseEvent) => {
      if (!start) {
        return;
      }
      const origin = start;
      start = null;
      finishGesture(origin.x, origin.y, event.clientX, event.clientY);
    };
    const onMouseLeave = () => {
      start = null;
    };
    node.addEventListener('mousedown', onMouseDown);
    node.addEventListener('mouseup', onMouseUp);
    node.addEventListener('mouseleave', onMouseLeave);
    return () => {
      node.removeEventListener('mousedown', onMouseDown);
      node.removeEventListener('mouseup', onMouseUp);
      node.removeEventListener('mouseleave', onMouseLeave);
    };
  }, [finishGesture]);

  const restart = () => {
    const next = buildSession(mode, words, loadProgress(), settings);
    if (!next.length) {
      Taro.showToast({ title: '暂时没有更多词块', icon: 'none' });
      return;
    }
    setSession(next);
    setIndex(0);
    setRevealedIndex(-1);
    setFinished(false);
    setCounts({ again: 0, hard: 0, good: 0 });
    setProgress(loadProgress());
    setStartedAt(Date.now());
    setRatedIndexes({});
    setPendingRating(null);
    retriedRef.current.clear();
    revealLockRef.current = 0;
    cancelPendingAdvance();
  };

  const elapsed =
    finished && session.length > 0
      ? Math.max(1, Math.round((Date.now() - startedAt) / 1000))
      : 0;

  // 词库未就绪时不渲染学习界面，避免用种子/空会话显示错误内容
  if (loading) {
    return <WordsLoading />;
  }

  return (
    <View className={styles.page}>
      <View className={styles.topbar}>
        <View className={styles.backPlaceholder} />
        <View className={styles.modeBox}>
          <Text className={styles.modeLabel}>{MODE_LABELS[mode]}</Text>
          <Text className={styles.counter}>
            {session.length ? `${Math.min(index + 1, session.length)} / ${session.length}` : '0 / 0'}
          </Text>
        </View>
        <View className={styles.backPlaceholder} />
      </View>

      <ProgressBar
        current={finished ? session.length : index + (showAnswer ? 1 : 0)}
        total={session.length}
      />

      {session.length === 0 ? (
        <View className={styles.empty}>
          <Text className={styles.emptyTitle}>
            {mode === 'weak'
              ? '错词本已经清空'
              : mode === 'review'
                ? '暂时没有待复习的词块'
                : '暂时没有需要学习的词块'}
          </Text>
          <Text className={styles.emptyText}>
            {mode === 'weak'
              ? '标记为忘记或模糊的词块都复习完了，继续保持。'
              : mode === 'review'
                ? '今天到期的词块都复习完了，学过的词块也巩固过了。明天再来看看。'
                : '今天到期的词块已经复习完，或者新词已经学完。明天再来看看。'}
          </Text>
          <View className={styles.emptyBtn} onClick={goHome}>
            <Text className={styles.emptyBtnText}>回到今日</Text>
          </View>
        </View>
      ) : finished ? (
        <View className={styles.summaryCard}>
          <Text className={styles.summaryKicker}>SESSION COMPLETE</Text>
          <Text className={styles.summaryTitle}>恭喜你，又完成了一组！</Text>
          <Text className={styles.summaryText}>
            共 {session.length} 个词块。记住多少不重要，明天还会再见到它们。
          </Text>
          <Text className={styles.summaryMeta}>
            用时 {formatDuration(elapsed)} · 认识率{' '}
            {Math.round((counts.good / session.length) * 100)}%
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
          <View
            key={index}
            ref={cardRef}
            className={classnames(styles.card, styles.cardIn)}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            onTouchCancel={() => {
              touchStartRef.current = null;
            }}
          >
            <View className={styles.wordRow}>
              <Text className={styles.word}>{current.word.word}</Text>
              <Text className={styles.phonetic}>{current.word.phonetic.uk}</Text>
              <AudioButton text={current.word.word} accent={settings.accent} variant="icon" />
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
              <View className={styles.chunkTop}>
                <Text className={styles.chunkLabel}>{current.chunk.core ? '核心词块' : '词块'}</Text>
                <AudioButton text={current.chunk.chunk} accent={settings.accent} variant="icon" />
              </View>
              <Text className={styles.chunk}>{current.chunk.chunk}</Text>
              {showAnswer && <Text className={styles.chunkCn}>{current.chunk.cn}</Text>}
            </View>

            {!showAnswer ? (
              <View>
                <Text className={styles.hint}>先回想这个词块的意思，再查看答案</Text>
                <Text className={styles.gestureHint}>左右滑动切换词块</Text>
              </View>
            ) : (
              <View className={styles.answerArea}>
                <ExampleList examples={examples} />
              </View>
            )}
          </View>
        )
      )}

      {!finished && session.length > 0 && current && (
        <View className={styles.actionBar}>
          <View
            className={classnames(styles.prevBtn, index === 0 && styles.prevDisabled)}
            onClick={() => goPrev(true)}
          >
            <Image className={styles.prevIcon} src={backCardIcon} mode="aspectFit" />
          </View>
          <View className={styles.actionMain}>
            {!showAnswer ? (
              <View className={styles.revealBtn} onClick={handleReveal}>
                <Text className={styles.revealText}>查看答案</Text>
              </View>
            ) : ratedIndexes[index] && !pendingRating ? (
              <View className={styles.primaryBtn} onClick={goNext}>
                <Text className={styles.primaryText}>下一个词块</Text>
              </View>
            ) : (
              <View className={styles.ratingRow}>
                <View
                  className={classnames(
                    styles.ratingBtn,
                    styles.ratingAgain,
                    pendingRating === 'again' && styles.ratingActive,
                  )}
                  onClick={() => handleRate('again')}
                >
                  <Text className={styles.ratingTitle}>忘记</Text>
                  <Text className={styles.ratingHint}>明天再来</Text>
                </View>
                <View
                  className={classnames(
                    styles.ratingBtn,
                    styles.ratingHard,
                    pendingRating === 'hard' && styles.ratingActive,
                  )}
                  onClick={() => handleRate('hard')}
                >
                  <Text className={styles.ratingTitle}>模糊</Text>
                  <Text className={styles.ratingHint}>再巩固</Text>
                </View>
                <View
                  className={classnames(
                    styles.ratingBtn,
                    styles.ratingGood,
                    pendingRating === 'good' && styles.ratingActive,
                  )}
                  onClick={() => handleRate('good')}
                >
                  <Text className={styles.ratingTitle}>认识</Text>
                  <Text className={styles.ratingHint}>记住了</Text>
                </View>
              </View>
            )}
          </View>
        </View>
      )}
    </View>
  );
};

export default StudyPage;
