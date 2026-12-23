import React, { useRef, useState } from 'react';
import { Input, Text, Textarea, View } from '@tarojs/components';
import Taro, { useRouter } from '@tarojs/taro';
import classnames from 'classnames';
import {
  AUTHOR_EMAIL,
  FEEDBACK_TYPES,
  buildFeedbackText,
  FeedbackError,
  feedbackFingerprint,
  feedbackGuardMessage,
  feedbackTypeLabel,
  reserveFeedbackGuard,
  rollbackFeedbackGuard,
  submitFeedback,
} from '@/utils/feedback';
import type { FeedbackType } from '@/utils/feedback';
import { tap } from '@/utils/haptics';
import styles from './index.module.scss';

const MODE_TEXT: Record<string, string> = {
  learn: '新学',
  review: '复习',
  weak: '错词强化',
  mix: '今日学习',
};

function readParam(value?: string): string {
  if (!value) {
    return '';
  }
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

const ReportPage: React.FC = () => {
  const router = useRouter();
  const word = readParam(router.params.word);
  const chunk = readParam(router.params.chunk);
  const cn = readParam(router.params.cn);
  const mode = readParam(router.params.mode);

  const [type, setType] = useState<FeedbackType | null>(null);
  const [content, setContent] = useState('');
  const [contact, setContact] = useState('');
  // 从「我的 → 纠错反馈」进入时没有当前词块，由用户手动填写要纠错的单词
  const [manualWord, setManualWord] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [failed, setFailed] = useState(false);
  // state 更新是异步的，连点时用同步 ref 立即上锁，避免两个请求同时通过检查
  const submitLockRef = useRef(false);
  const targetWord = word || manualWord.trim();

  const goBack = () => {
    if (Taro.getCurrentPages().length > 1) {
      Taro.navigateBack();
    } else {
      Taro.switchTab({ url: '/pages/home/index' });
    }
  };

  const currentInput = () => {
    if (!type) {
      return null;
    }
    return { word: targetWord, chunk, cn, mode, type, content, contact };
  };

  const handleSubmit = async () => {
    if (submitLockRef.current) {
      return;
    }
    const input = currentInput();
    if (!input) {
      Taro.showToast({ title: '先选一下问题类型', icon: 'none' });
      return;
    }
    if (!input.word) {
      Taro.showToast({ title: '请先填写要纠错的单词', icon: 'none' });
      return;
    }
    const fingerprint = feedbackFingerprint([
      'word',
      input.word,
      input.chunk,
      input.type,
      input.content,
    ]);
    const reservation = reserveFeedbackGuard(fingerprint);
    if (!reservation.allowed) {
      Taro.showToast({ title: feedbackGuardMessage(reservation), icon: 'none' });
      return;
    }
    // 频控已在提交前占用；网络失败时回滚，让用户可以修正后重试
    submitLockRef.current = true;
    setSubmitting(true);
    setFailed(false);
    try {
      await submitFeedback(input);
      tap();
      setSubmitted(true);
    } catch (error) {
      rollbackFeedbackGuard(reservation.ticket);
      console.warn('[Report] 提交纠错失败', error);
      if (error instanceof FeedbackError) {
        Taro.showToast({ title: error.message, icon: 'none' });
      } else {
        setFailed(true);
        Taro.showToast({ title: '提交失败，请重试或复制发给作者', icon: 'none' });
      }
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleCopy = () => {
    const input = currentInput();
    if (!input) {
      Taro.showToast({ title: '先选一下问题类型', icon: 'none' });
      return;
    }
    Taro.setClipboardData({ data: buildFeedbackText(input) }).catch(() => {
      Taro.showToast({ title: '复制失败，请长按手动复制', icon: 'none' });
    });
  };

  const handleCopyEmail = () => {
    Taro.setClipboardData({ data: AUTHOR_EMAIL }).catch(() => undefined);
  };

  if (submitted && type) {
    const summary = currentInput();
    return (
      <View className={styles.page}>
        <View className={styles.masthead}>
          <Text className={styles.brand}>纠错</Text>
          <View className={styles.mastRule} />
          <Text className={styles.mastLabel}>Feedback</Text>
        </View>

        <View className={styles.doneCard}>
          <Text className={styles.doneKicker}>THANK YOU</Text>
          <Text className={styles.doneTitle}>已收到你的纠错</Text>
          <Text className={styles.doneText}>
            感谢帮忙挑错，作者会尽快核对这个词块并修正错处。
          </Text>

          {summary && (
            <View className={styles.doneSummary}>
              <View className={styles.doneRow}>
                <Text className={styles.doneKey}>单词</Text>
                <Text className={styles.doneVal}>{summary.word}</Text>
              </View>
              {!!summary.chunk && (
                <View className={styles.doneRow}>
                  <Text className={styles.doneKey}>词块</Text>
                  <Text className={styles.doneVal}>{summary.chunk}</Text>
                </View>
              )}
              <View className={styles.doneRow}>
                <Text className={styles.doneKey}>问题类型</Text>
                <Text className={styles.doneVal}>{feedbackTypeLabel(summary.type)}</Text>
              </View>
              {!!summary.content.trim() && (
                <View className={styles.doneRow}>
                  <Text className={styles.doneKey}>补充说明</Text>
                  <Text className={styles.doneVal}>{summary.content.trim()}</Text>
                </View>
              )}
            </View>
          )}

          <View className={styles.doneBtn} onClick={goBack}>
            <Text className={styles.primaryText}>返回上一页</Text>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View className={styles.page}>
      <View className={styles.masthead}>
        <Text className={styles.brand}>纠错</Text>
        <View className={styles.mastRule} />
        <Text className={styles.mastLabel}>Feedback</Text>
      </View>

      <View className={styles.head}>
        <Text className={styles.title}>发现词块有问题？</Text>
        <Text className={styles.subtitle}>
          告诉我们哪里不对，作者会核对并修正，谢谢你帮忙挑错。
        </Text>
      </View>

      <View className={styles.wordCard}>
        <View className={styles.wordCardHead}>
          <Text className={styles.wordCardKicker}>{word ? '当前词块' : '要纠错的单词'}</Text>
          {!!MODE_TEXT[mode] && <Text className={styles.wordCardTag}>{MODE_TEXT[mode]}</Text>}
        </View>
        {word ? (
          <>
            <Text className={styles.word}>{word}</Text>
            {!!chunk && <Text className={styles.chunk}>{chunk}</Text>}
            {!!cn && <Text className={styles.cn}>{cn}</Text>}
          </>
        ) : (
          <View className={styles.manualWrap}>
            <Input
              className={styles.wordInput}
              value={manualWord}
              maxlength={40}
              placeholder="输入要纠错的单词或词组"
              onInput={(event) => setManualWord(event.detail.value)}
            />
            <Text className={styles.manualHint}>
              在单词卡左上角菜单点「纠错」会自动带上当前词块；从这里进入请手动填写单词。
            </Text>
          </View>
        )}
      </View>

      <View className={styles.section}>
        <Text className={styles.sectionLabel}>问题类型</Text>
        <View className={styles.chipWrap}>
          {FEEDBACK_TYPES.map((item) => {
            const active = type === item.value;
            return (
              <View
                key={item.value}
                className={classnames(styles.chip, active && styles.chipActive)}
                onClick={() => {
                  tap();
                  setType(item.value);
                }}
              >
                <Text className={classnames(styles.chipText, active && styles.chipTextActive)}>
                  {item.label}
                </Text>
              </View>
            );
          })}
        </View>
      </View>

      <View className={styles.section}>
        <Text className={styles.sectionLabel}>补充说明（可不填）</Text>
        <Textarea
          className={styles.textarea}
          value={content}
          maxlength={200}
          placeholder="比如：释义漏了某个意思、例句里拼写有误…"
          onInput={(event) => setContent(event.detail.value)}
        />
        <Text className={styles.counter}>{content.length} / 200</Text>
      </View>

      <View className={styles.section}>
        <Text className={styles.sectionLabel}>联系方式（可不填）</Text>
        <Input
          className={styles.input}
          value={contact}
          maxlength={40}
          placeholder="邮箱或微信号，方便作者回访"
          onInput={(event) => setContact(event.detail.value)}
        />
      </View>

      <Text className={styles.privacyText}>
        反馈内容与联系方式仅用于词库纠错与回访，不会公开展示。
      </Text>

      <View
        className={classnames(styles.primaryBtn, (!type || submitting) && styles.primaryBtnDisabled)}
        onClick={handleSubmit}
      >
        <Text className={styles.primaryText}>{submitting ? '提交中…' : '提交纠错'}</Text>
      </View>

      {failed && (
        <View className={styles.fallback}>
          <Text className={styles.fallbackTitle}>提交没有成功</Text>
          <Text className={styles.fallbackText}>
            可能是网络或云服务暂时不可用。可以先点下面按钮复制反馈内容，再发邮件给作者{' '}
            <Text className={styles.emailText}>{AUTHOR_EMAIL}</Text>。
          </Text>
          <View className={styles.fallbackRow}>
            <View className={styles.fallbackBtn} onClick={handleCopy}>
              <Text className={styles.fallbackBtnText}>复制反馈内容</Text>
            </View>
            <View className={styles.fallbackBtn} onClick={handleCopyEmail}>
              <Text className={styles.fallbackBtnText}>复制作者邮箱</Text>
            </View>
          </View>
        </View>
      )}
    </View>
  );
};

export default ReportPage;
