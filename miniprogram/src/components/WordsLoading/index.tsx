import React from 'react';
import { Text, View } from '@tarojs/components';
import styles from './index.module.scss';

// 词库尚未就绪时的占位，避免页面用不完整的数据渲染统计/空态
const WordsLoading: React.FC = () => {
  return (
    <View className={styles.page}>
      <View className={styles.card}>
        <Text className={styles.title}>正在准备词库</Text>
        <Text className={styles.hint}>第一次加载会稍慢一点，请稍候…</Text>
      </View>
    </View>
  );
};

export default WordsLoading;
