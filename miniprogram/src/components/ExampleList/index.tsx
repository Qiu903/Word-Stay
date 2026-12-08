import React from 'react';
import { Text, View } from '@tarojs/components';
import type { DisplayExample } from '@/utils/learning';
import styles from './index.module.scss';

interface ExampleListProps {
  examples: DisplayExample[];
  compact?: boolean;
}

const ExampleList: React.FC<ExampleListProps> = ({ examples, compact = false }) => {
  return (
    <View className={styles.list}>
      {examples.map((item) => (
        <View key={item.level} className={compact ? styles.itemCompact : styles.item}>
          <View className={styles.head}>
            <Text className={styles.level}>{item.label}</Text>
          </View>
          <Text className={styles.sentence}>{item.example.sentence}</Text>
          <Text className={styles.translation}>{item.example.translation}</Text>
        </View>
      ))}
    </View>
  );
};

export default ExampleList;
