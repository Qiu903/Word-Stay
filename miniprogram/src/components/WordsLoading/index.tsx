import React from 'react';
import { Image, Text, View } from '@tarojs/components';
import brandLogo from '@/assets/brand/logo.png';
import styles from './index.module.scss';

// 词库尚未就绪时的占位，避免页面用不完整的数据渲染统计/空态
const WordsLoading: React.FC = () => {
  return (
    <View className={styles.page}>
      <Image className={styles.logo} src={brandLogo} mode="aspectFit" />
      <Text className={styles.kicker}>Words Stay</Text>
      <Text className={styles.title}>正在准备词库</Text>
      <Text className={styles.hint}>第一次加载会稍慢一点，请稍候…</Text>
      <View className={styles.line} />
    </View>
  );
};

export default WordsLoading;
