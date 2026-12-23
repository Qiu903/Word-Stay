import React, { useRef, useState } from 'react';
import { Input, Text, Textarea, View } from '@tarojs/components';
import Taro from '@tarojs/taro';
import classnames from 'classnames';
import {
  APP_FEEDBACK_TYPES,
  AUTHOR_EMAIL,
  appFeedbackTypeLabel,
  buildAppFeedbackText,
  FeedbackError,
  feedbackFingerprint,
  feedbackGuardMessage,
  reserveFeedbackGuard,
  rollbackFeedbackGuard,
  submitAppFeedback,
} from '@/utils/feedback';
import type { AppFeedbackType } from '@/utils/feedback';
import { tap } from '@/utils/haptics';
import styles from './index.module.scss';

const FeedbackPage: React.FC = () => {
  const [type, setType] = useState<AppFeedbackType | null>(null);
  const [content, setContent] = useState('');
  const [contact, setContact] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [failed, setFailed] = useState(false);
  // state 更新是异步的，连点时用同步 ref 立即上锁，避免两个请求同时通过检查
  const submitLockRef = useRef(false);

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
    return { type, content, contact };
  };

  const handleSubmit = async () => {
    if (submitLockRef.current) {
      return;
    }
    const input = currentInput();
    if (!input) {
      Taro.showToast({ title: '先选一下反馈类型', icon: 'none' });
      return;
    }
    if (!input.content.trim()) {
      Taro.showToast({ title: '写下你的反馈内容吧', icon: 'none' });
      return;
    }
    const fingerprint = feedbackFingerprint(['app', input.type, input.content]);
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
      await submitAppFeedback(input);
      tap();
      setSubmitted(true);
    } catch (error) {
      rollbackFeedbackGuard(reservation.ticket);
      console.warn('[Feedback] 提交体验反馈失败', error);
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
      Taro.showToast({ title: '先选一下反馈类型', icon: 'none' });
      return;
    }
    Taro.setClipboardData({ data: buildAppFeedbackText(input) }).catch(() => {
      Taro.showToast({ title: '复制失败，请长按手动复制', icon: 'none' });
    });
  };

  const handleCopyEmail = () => {
    Taro.setClipboardData({ data: AUTHOR_EMAIL }).catch(() => undefined);
  };

  if (submitted && type) {
    return (
      <View className={styles.page}>
        <View className={styles.masthead}>
          <Text className={styles.brand}>反馈</Text>
          <View className={styles.mastRule} />
          <Text className={styles.mastLabel}>Feedback</Text>
        </View>

        <View className={styles.doneCard}>
          <Text className={styles.doneKicker}>THANK YOU</Text>
          <Text className={styles.doneTitle}>已收到你的反馈</Text>
          <Text className={styles.doneText}>
            感谢你花时间写下这些，作者会认真看完每一条反馈。
          </Text>

          <View className={styles.doneSummary}>
            <View className={styles.doneRow}>
              <Text className={styles.doneKey}>反馈类型</Text>
              <Text className={styles.doneVal}>{appFeedbackTypeLabel(type)}</Text>
            </View>
            <View className={styles.doneRow}>
              <Text className={styles.doneKey}>反馈内容</Text>
              <Text className={styles.doneVal}>{content.trim()}</Text>
            </View>
          </View>

          <View className={styles.doneBtn} onClick={goBack}>
            <Text className={styles.primaryText}>返回</Text>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View className={styles.page}>
      <View className={styles.masthead}>
        <Text className={styles.brand}>反馈</Text>
        <View className={styles.mastRule} />
        <Text className={styles.mastLabel}>Feedback</Text>
      </View>

      <View className={styles.head}>
        <Text className={styles.title}>说说你的使用体验</Text>
        <Text className={styles.subtitle}>
          功能建议、界面体验、使用中遇到的问题，都可以告诉作者，每一条都会看。
        </Text>
      </View>

      <View className={styles.section}>
        <Text className={styles.sectionLabel}>反馈类型</Text>
        <View className={styles.chipWrap}>
          {APP_FEEDBACK_TYPES.map((item) => {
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
        <Text className={styles.sectionLabel}>反馈内容</Text>
        <Textarea
          className={styles.textarea}
          value={content}
          maxlength={500}
          placeholder="比如：希望增加什么功能、哪个页面用起来不顺手、遇到什么问题…"
          onInput={(event) => setContent(event.detail.value)}
        />
        <Text className={styles.counter}>{content.length} / 500</Text>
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
        反馈内容与联系方式仅用于改进产品与回访，不会公开展示。
      </Text>

      <View
        className={classnames(styles.primaryBtn, (!type || submitting) && styles.primaryBtnDisabled)}
        onClick={handleSubmit}
      >
        <Text className={styles.primaryText}>{submitting ? '提交中…' : '提交反馈'}</Text>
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

export default FeedbackPage;
