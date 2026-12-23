import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Switch, Text, View } from '@tarojs/components';
import type { ITouchEvent } from '@tarojs/components';
import Taro, { useDidHide, useRouter, useUnload } from '@tarojs/taro';
import classnames from 'classnames';
import { useWords } from '@/context/words';
import ProgressBar from '@/components/ProgressBar';
import ExampleList from '@/components/ExampleList';
import AudioButton from '@/components/AudioButton';
import WordsLoading from '@/components/WordsLoading';
import backCardIcon from '@/assets/icons/back-card-taupe.png';
import backNavIcon from '@/assets/icons/back-nav.png';
import closeIcon from '@/assets/icons/close.png';
import gearIcon from '@/assets/icons/gear.png';
import moreIcon from '@/assets/icons/more.png';
import editIcon from '@/assets/icons/edit.png';
import starOutlineIcon from '@/assets/icons/star-outline.png';
import starFilledIcon from '@/assets/icons/star-filled.png';
import { isFavorite, toggleFavorite } from '@/utils/favorites';
import { buildSession, bumpActivity, flattenChunks, getExamples, rateChunk } from '@/utils/learning';
import { playPronunciation, stopPronunciation } from '@/utils/audio';
import { tap, impact } from '@/utils/haptics';
import { resolveStudyNext } from '@/utils/studyFlow';
import { onLocalChange } from '@/utils/syncBus';
import {
  loadActivity,
  loadProgress,
  loadSettings,
  saveActivity,
  saveProgress,
  saveSettings,
} from '@/utils/storage';
import type { Rating, SessionItem, SessionMode, Settings } from '@/types/progress';
import styles from './index.module.scss';

const MODE_TEXT: Record<SessionMode, string> = {
  learn: '新学',
  review: '复习',
  weak: '错词强化',
  mix: '今日学习',
};

const pad2 = (value: number) => (value < 10 ? `0${value}` : `${value}`);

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
  const [settings, setSettings] = useState<Settings>(() => loadSettings());
  const [menuOpen, setMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [favorite, setFavorite] = useState(false);
  // 复习选择题：当前选项与是否答对
  const [choice, setChoice] = useState<string | null>(null);
  const [choiceCorrect, setChoiceCorrect] = useState(false);
  const [nav, setNav] = useState({ statusBar: 20, bar: 44 });
  // 进度只作为「触发重渲染」的状态使用：真正的读写都从 loadProgress() 现取，
  // 避免云同步合并后页面里的旧 progress 快照把新数据覆盖掉。
  const [, setProgress] = useState(() => loadProgress());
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

  // 云同步拉取合并后会改写本地进度/设置（其他设备更新的排期等），
  // 这里订阅本地存储变更，保证评分始终基于最新数据，不会用页面旧快照覆盖同步结果。
  useEffect(() => {
    return onLocalChange(() => {
      setProgress(loadProgress());
      setSettings(loadSettings());
    });
  }, []);

  // 离开或隐藏学习页时停止自动朗读（含尚未执行的重复朗读计时器）
  useDidHide(() => {
    stopPronunciation();
  });
  useUnload(() => {
    stopPronunciation();
  });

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

  // 复习选择题：候选释义池（去重）只随词库变化计算一次
  const meaningPool = useMemo(() => {
    const seen = new Set<string>();
    flattenChunks(words).forEach((item) => {
      const cn = item.chunk.cn;
      if (cn) {
        seen.add(cn);
      }
    });
    return Array.from(seen);
  }, [words]);

  // 四个选项：正确释义 + 3 个干扰项，按词块 key 做稳定打乱，换卡不会乱跳
  const quizOptions = useMemo(() => {
    if (mode !== 'review' || !current) {
      return [] as string[];
    }
    const correct = current.chunk.cn;
    if (!correct) {
      return [] as string[];
    }
    let seed = 0;
    for (let i = 0; i < current.key.length; i += 1) {
      seed = (seed * 31 + current.key.charCodeAt(i)) | 0;
    }
    const score = (text: string) => {
      let h = seed;
      for (let i = 0; i < text.length; i += 1) {
        h = (h * 33 + text.charCodeAt(i)) | 0;
      }
      return Math.abs(h);
    };
    const distractors = meaningPool
      .filter((cn) => cn !== correct)
      .map((cn) => ({ cn, score: score(cn) }))
      .sort((a, b) => a.score - b.score)
      .slice(0, 3)
      .map((item) => item.cn);
    if (distractors.length < 3) {
      return [] as string[];
    }
    return [correct, ...distractors].sort((a, b) => score(a) - score(b));
  }, [mode, current, meaningPool]);

  // 自定义导航栏：读取状态栏与胶囊按钮位置，让高度和其它页面保持一致
  useEffect(() => {
    try {
      const info: any =
        typeof Taro.getWindowInfo === 'function' ? Taro.getWindowInfo() : Taro.getSystemInfoSync();
      const statusBar = Number(info.statusBarHeight) || 20;
      let bar = 44;
      if (
        process.env.TARO_ENV === 'weapp' &&
        typeof Taro.getMenuButtonBoundingClientRect === 'function'
      ) {
        const menu = Taro.getMenuButtonBoundingClientRect();
        if (menu && menu.height) {
          bar = (menu.top - statusBar) * 2 + menu.height;
        }
      }
      setNav({ statusBar, bar });
    } catch (error) {
      console.warn('[Study] 读取导航栏尺寸失败', error);
    }
  }, []);

  // 切换词块后自动朗读一次单词（可在设置里关闭）。
  // 依赖当前词块标识而不是 session 数组：评分「忘记」向末尾追加同词块重练时不会重播当前单词。
  const currentKey = current ? current.key : '';
  useEffect(() => {
    if (finished || !current || !settings.autoSpeak) {
      return;
    }
    playPronunciation(current.word.word, settings.accent, settings.speakRepeatWord);
  }, [index, currentKey, settings.autoSpeak, settings.accent, settings.speakRepeatWord]);

  // 每切换一张词卡都重置揭示状态，保证每张卡都要重新点「查看答案」
  useEffect(() => {
    setRevealedIndex(-1);
    setPendingRating(null);
  }, [index]);

  // 切换词卡时同步收藏状态（收藏记录可能来自云端同步）
  useEffect(() => {
    setFavorite(current ? isFavorite(current.key) : false);
  }, [index, session]);

  // 换卡后清空上一张卡的选择
  useEffect(() => {
    setChoice(null);
    setChoiceCorrect(false);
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

  const goBack = () => {
    if (Taro.getCurrentPages().length > 1) {
      Taro.navigateBack().catch(() => Taro.switchTab({ url: '/pages/home/index' }));
    } else {
      Taro.switchTab({ url: '/pages/home/index' });
    }
  };

  const updateStudySettings = (patch: Partial<Settings>) => {
    const next = saveSettings({ ...loadSettings(), ...patch });
    setSettings(next);
  };

  const handleToggleFavorite = () => {
    if (!current) {
      return;
    }
    const next = toggleFavorite({
      key: current.key,
      word: current.word.word,
      chunk: current.chunk.chunk,
      cn: current.chunk.cn,
    });
    const added = next.some((item) => item.key === current.key);
    setFavorite(added);
    tap();
    Taro.showToast({ title: added ? '已加入收藏本' : '已取消收藏', icon: 'none' });
  };

  const handleReportIssue = () => {
    if (!current) {
      Taro.showToast({ title: '当前没有词块', icon: 'none' });
      return;
    }
    const query = [
      `word=${encodeURIComponent(current.word.word)}`,
      `chunk=${encodeURIComponent(current.chunk.chunk)}`,
      `cn=${encodeURIComponent(current.chunk.cn || '')}`,
      `mode=${encodeURIComponent(mode)}`,
    ].join('&');
    Taro.navigateTo({ url: `/pages/report/index?${query}` }).catch(() => {
      Taro.showToast({ title: '打开纠错页失败，请重试', icon: 'none' });
    });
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
    impact();

    const nextProgress = rateChunk(loadProgress(), current, rating);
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

  // 选择题作答后自动判定：答对按「认识」推进，答错按「不认识」安排重练
  const applyQuizRating = (rating: Rating) => {
    if (!current || busyRef.current || ratedIndexes[index]) {
      return;
    }
    busyRef.current = true;
    setRatedIndexes((previous) => ({ ...previous, [index]: true }));
    setPendingRating(null);

    const nextProgress = rateChunk(loadProgress(), current, rating);
    saveProgress(nextProgress);
    saveActivity(bumpActivity(loadActivity()));
    setProgress(nextProgress);
    setCounts((previous) => ({ ...previous, [rating]: previous[rating] + 1 }));

    const shouldRetry = rating === 'again' && !retriedRef.current.has(current.key);
    if (shouldRetry) {
      retriedRef.current.add(current.key);
      setSession((previous) => [...previous, current]);
    }
    busyRef.current = false;
  };

  const handleChooseOption = (option: string) => {
    if (!current || showAnswer) {
      return;
    }
    const correct = option === current.chunk.cn;
    setChoice(option);
    setChoiceCorrect(correct);
    revealLockRef.current = Date.now();
    setRevealedIndex(index);
    applyQuizRating(correct ? 'good' : 'again');
  };

  const goNext = () => {
    cancelPendingAdvance();
    // 最后一张已作答就结算：选择题走「下一个词块」按钮，普通评分可能在
    // 自动翻页前被左滑取消，这两种情况都必须能进入结算页。
    const action = resolveStudyNext(
      index,
      session.length,
      Boolean(ratedIndexes[index] || pendingRating),
    );
    if (action === 'finish') {
      busyRef.current = false;
      setFinished(true);
      return;
    }
    if (action === 'blocked') {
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
      <View className={styles.navBar} style={{ paddingTop: `${nav.statusBar}px` }}>
        <View className={styles.navInner} style={{ height: `${nav.bar}px` }}>
          <View className={styles.navLeft}>
            <View className={styles.navBack} onClick={goBack}>
              <Image className={styles.navBackIcon} src={backNavIcon} mode="aspectFit" />
            </View>
            <View
              className={classnames(styles.navPrev, index === 0 && styles.navPrevDisabled)}
              onClick={() => goPrev(true)}
            >
              <Image className={styles.navPrevIcon} src={backCardIcon} mode="aspectFit" />
            </View>
            <View className={styles.menuWrap}>
              <View className={styles.menuBtn} onClick={() => setMenuOpen((open) => !open)}>
                <Image className={styles.menuIcon} src={moreIcon} mode="aspectFit" />
              </View>
              {menuOpen && (
                <View>
                  <View className={styles.menuMask} onClick={() => setMenuOpen(false)} />
                  <View className={styles.menu}>
                    <View
                      className={styles.menuItem}
                      onClick={() => {
                        setMenuOpen(false);
                        setSettingsOpen(true);
                      }}
                    >
                      <Image className={styles.menuItemIcon} src={gearIcon} mode="aspectFit" />
                      <Text className={styles.menuItemText}>设置</Text>
                    </View>
                    <View
                      className={styles.menuItem}
                      onClick={() => {
                        setMenuOpen(false);
                        handleReportIssue();
                      }}
                    >
                      <Image className={styles.menuItemIcon} src={editIcon} mode="aspectFit" />
                      <Text className={styles.menuItemText}>纠错</Text>
                    </View>
                  </View>
                </View>
              )}
            </View>
            <View className={styles.starBtn} onClick={handleToggleFavorite}>
              <Image
                className={styles.starIcon}
                src={favorite ? starFilledIcon : starOutlineIcon}
                mode="aspectFit"
              />
            </View>
          </View>
        </View>
      </View>

      <View className={styles.content} style={{ paddingTop: `${nav.statusBar + nav.bar + 8}px` }}>
        <View className={styles.topbar}>
          <Text className={styles.modeLabel}>{MODE_TEXT[mode]}</Text>
          <Text className={styles.counter}>
            {session.length ? `${pad2(Math.min(index + 1, session.length))} / ${pad2(session.length)}` : '00 / 00'}
          </Text>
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
            共 {session.length} 个词块。记住多少不重要，下次复习还会见到它们。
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
              <Text className={styles.summaryValue}>{counts.again}</Text>
              <Text className={styles.summaryLabel}>不认识</Text>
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
              {current.word.phonetic?.uk && (
                <Text className={styles.phonetic}>{current.word.phonetic.uk}</Text>
              )}
              <AudioButton
                text={current.word.word}
                accent={settings.accent}
                repeat={settings.speakRepeatWord}
              />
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
                <AudioButton
                  text={current.chunk.chunk}
                  accent={settings.accent}
                  repeat={settings.speakRepeatChunk}
                />
              </View>
              <Text className={styles.chunk}>{current.chunk.chunk}</Text>
              {showAnswer && <Text className={styles.chunkCn}>{current.chunk.cn}</Text>}
            </View>

            {mode === 'review' && quizOptions.length > 0 && (
              <View className={styles.quiz}>
                <Text className={styles.quizHint}>
                  {showAnswer
                    ? choice
                      ? choiceCorrect
                        ? '答对了，继续保持'
                        : '没关系，记住正确意思就好'
                      : '已显示答案'
                    : '选出这个词块的意思'}
                </Text>
                {quizOptions.map((option, optionIndex) => {
                  const isCorrect = showAnswer && option === current.chunk.cn;
                  const isWrong = showAnswer && option === choice && !choiceCorrect;
                  return (
                    <View
                      key={option}
                      className={classnames(
                        styles.quizOption,
                        isCorrect && styles.quizOptionCorrect,
                        isWrong && styles.quizOptionWrong,
                      )}
                      onClick={() => handleChooseOption(option)}
                    >
                      <Text className={styles.quizIndex}>{'ABCD'[optionIndex]}</Text>
                      <Text className={styles.quizText}>{option}</Text>
                    </View>
                  );
                })}
              </View>
            )}

            {!showAnswer ? (
              mode === 'review' && quizOptions.length > 0 ? null : (
                <View>
                  <Text className={styles.hint}>先回想这个词块的意思，再查看答案</Text>
                  <Text className={styles.gestureHint}>左右滑动切换词块</Text>
                </View>
              )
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
                  <Text className={styles.ratingTitle}>不认识</Text>
            <Text className={styles.ratingHint}>本轮再练一次</Text>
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

      {settingsOpen && (
        <View className={styles.sheetOverlay} catchMove>
          <View className={styles.sheetMask} onClick={() => setSettingsOpen(false)} />
          <View className={styles.sheet}>
            <View className={styles.sheetHead}>
              <Text className={styles.sheetTitle}>学习设置</Text>
              <View className={styles.sheetClose} onClick={() => setSettingsOpen(false)}>
                <Image className={styles.sheetCloseIcon} src={closeIcon} mode="aspectFit" />
              </View>
            </View>

            <View className={styles.settingRow}>
              <View className={styles.settingInfo}>
                <Text className={styles.settingLabel}>自动发音</Text>
                <Text className={styles.settingHint}>切换词块后自动朗读当前单词</Text>
              </View>
              <Switch
                checked={settings.autoSpeak}
                color="#b04a2f"
                onChange={(event) => updateStudySettings({ autoSpeak: event.detail.value })}
              />
            </View>

            <View className={styles.settingColumn}>
              <View className={styles.labelRow}>
                <Text className={styles.settingLabel}>例句数量</Text>
                <View className={styles.helpDot} onClick={() => setHelpOpen(true)}>
                  <Text className={styles.helpDotText}>?</Text>
                </View>
              </View>
              <Text className={styles.settingHint}>每张词卡展示几条例句</Text>
              <View className={styles.segment}>
                {[1, 2, 3].map((count) => (
                  <View
                    key={count}
                    className={classnames(
                      styles.segmentItem,
                      settings.exampleCount === count && styles.segmentActive,
                    )}
                    onClick={() => updateStudySettings({ exampleCount: count as 1 | 2 | 3 })}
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

            <View className={styles.settingColumn}>
              <View className={styles.labelRow}>
                <Text className={styles.settingLabel}>发音口音</Text>
              </View>
              <Text className={styles.settingHint}>点击发音按钮时使用的读音</Text>
              <View className={styles.segment}>
                {(['uk', 'us'] as const).map((accent) => (
                  <View
                    key={accent}
                    className={classnames(
                      styles.segmentItem,
                      settings.accent === accent && styles.segmentActive,
                    )}
                    onClick={() => updateStudySettings({ accent })}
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

            <View className={styles.settingColumn}>
              <View className={styles.labelRow}>
                <Text className={styles.settingLabel}>单词朗读遍数</Text>
              </View>
              <Text className={styles.settingHint}>点击单词发音按钮时朗读几遍</Text>
              <View className={styles.segment}>
                {[1, 2, 3, 4, 5].map((count) => (
                  <View
                    key={count}
                    className={classnames(
                      styles.segmentItem,
                      settings.speakRepeatWord === count && styles.segmentActive,
                    )}
                    onClick={() => updateStudySettings({ speakRepeatWord: count })}
                  >
                    <Text
                      className={classnames(
                        styles.segmentText,
                        settings.speakRepeatWord === count && styles.segmentTextActive,
                      )}
                    >
                      {count} 遍
                    </Text>
                  </View>
                ))}
              </View>
            </View>

            <View className={styles.settingColumn}>
              <View className={styles.labelRow}>
                <Text className={styles.settingLabel}>词组朗读遍数</Text>
              </View>
              <Text className={styles.settingHint}>点击词块发音按钮时朗读几遍</Text>
              <View className={styles.segment}>
                {[1, 2, 3, 4, 5].map((count) => (
                  <View
                    key={count}
                    className={classnames(
                      styles.segmentItem,
                      settings.speakRepeatChunk === count && styles.segmentActive,
                    )}
                    onClick={() => updateStudySettings({ speakRepeatChunk: count })}
                  >
                    <Text
                      className={classnames(
                        styles.segmentText,
                        settings.speakRepeatChunk === count && styles.segmentTextActive,
                      )}
                    >
                      {count} 遍
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          </View>
        </View>
      )}

      {helpOpen && (
        <View className={styles.helpOverlay} catchMove>
          <View className={styles.helpMask} onClick={() => setHelpOpen(false)} />
          <View className={styles.helpCard}>
            <Text className={styles.helpTitle}>关于例句数量</Text>
            <Text className={styles.helpText}>
              例句数量只决定每张词卡展示几条例句，不会改变词块本身的难度。
              例句会按简单、正常、高级的顺序出现：选 1 条更轻快，选 3 条更充分。
              按自己当下的节奏来就好，不必勉强。
            </Text>
            <View className={styles.helpBtn} onClick={() => setHelpOpen(false)}>
              <Text className={styles.helpBtnText}>知道了</Text>
            </View>
          </View>
        </View>
      )}
      </View>
    </View>
  );
};

export default StudyPage;
