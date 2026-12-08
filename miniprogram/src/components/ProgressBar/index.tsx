import React from 'react';
import { View } from '@tarojs/components';
import styles from './index.module.scss';

interface ProgressBarProps {
  current: number;
  total: number;
}

const ProgressBar: React.FC<ProgressBarProps> = ({ current, total }) => {
  const percent = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;

  return (
    <View className={styles.track}>
      <View className={styles.fill} style={{ width: `${percent}%` }} />
    </View>
  );
};

export default ProgressBar;
