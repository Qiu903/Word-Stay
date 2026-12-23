import React, { useEffect } from 'react';
import { ScrollView, Text, View } from '@tarojs/components';
import Taro from '@tarojs/taro';
import styles from './index.module.scss';

interface IntroFeature {
  title: string;
  desc: string;
}

// 首次进入时向用户介绍小程序主打的特点，语气保持和蔼、不说教
const FEATURES: IntroFeature[] = [
  {
    title: '以词块为单位，记了就能用',
    desc: '不孤立地背单个单词，而是记住「on account of」这样的常用词块，开口和写作时能直接用上。',
  },
  {
    title: '例句带你看懂用法',
    desc: '每个词块都配了从简单到高级的例句，看看它在真实语境里是怎么出现的。',
  },
  {
    title: '复习节奏替你安排好',
    desc: '按记忆曲线安排什么时候该复习，想不起来的词块会再来一次，不用自己操心。',
  },
  {
    title: '错词自动收进错词本',
    desc: '标了「忘记」「模糊」的词块会自动归集，想巩固的时候随时再练一遍。',
  },
];

interface IntroModalProps {
  visible: boolean;
  onClose: () => void;
}

const IntroModal: React.FC<IntroModalProps> = ({ visible, onClose }) => {
  // 介绍弹层出现时隐藏底部原生 tabBar，关闭后恢复；H5 下无此 API，忽略异常
  useEffect(() => {
    if (!visible) {
      return;
    }
    try {
      // H5/部分端没有 tabBar，或原生调用失败时会返回 rejected Promise；
      // 只 try/catch 拦不住异步拒绝，这里同时吞掉 Promise 异常。
      Promise.resolve(Taro.hideTabBar({ animation: false })).catch(() => undefined);
    } catch {
      /* ignore */
    }
    return () => {
      try {
        Promise.resolve(Taro.showTabBar({ animation: false })).catch(() => undefined);
      } catch {
        /* ignore */
      }
    };
  }, [visible]);

  if (!visible) {
    return null;
  }

  // 阻止卡片内部点击冒泡到遮罩，避免误关
  const stop = (event: { stopPropagation?: () => void }) => {
    if (event && typeof event.stopPropagation === 'function') {
      event.stopPropagation();
    }
  };

  return (
    <View className={styles.mask} onClick={onClose}>
      <View className={styles.card} onClick={stop}>
        <Text className={styles.eyebrow}>WELCOME</Text>
        <Text className={styles.title}>欢迎来到词块随身记</Text>
        <Text className={styles.lead}>先花一分钟，认识一下这个帮你记单词的小工具。</Text>

        <ScrollView scrollY className={styles.featureScroll}>
          <View className={styles.featureList}>
            {FEATURES.map((item, index) => (
              <View className={styles.featureItem} key={item.title}>
                <Text className={styles.featureDot}>{`0${index + 1}`}</Text>
                <View className={styles.featureBody}>
                  <Text className={styles.featureTitle}>{item.title}</Text>
                  <Text className={styles.featureDesc}>{item.desc}</Text>
                </View>
              </View>
            ))}
          </View>
        </ScrollView>

        <Text className={styles.footer}>
          学习进度默认保存在你的设备上，也可以开启云端备份，换手机也不丢。不用急，每天记住几个词块，就已经很好了。
        </Text>

        <View className={styles.confirmBtn} onClick={onClose}>
          <Text className={styles.confirmText}>开始看看</Text>
        </View>
      </View>
    </View>
  );
};

export default IntroModal;
