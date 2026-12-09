import React from 'react';
import { Text, View } from '@tarojs/components';
import type { DisplayExample } from '@/utils/learning';
import styles from './index.module.scss';

interface ExampleListProps {
  examples: DisplayExample[];
  compact?: boolean;
}

interface SentencePart {
  text: string;
  highlight: boolean;
}

function splitBySurface(sentence: string, surface: string): SentencePart[] {
  if (!surface) {
    return [{ text: sentence, highlight: false }];
  }
  const index = sentence.toLowerCase().indexOf(surface.toLowerCase());
  if (index < 0) {
    return [{ text: sentence, highlight: false }];
  }
  const end = index + surface.length;
  const parts: SentencePart[] = [];
  if (index > 0) {
    parts.push({ text: sentence.slice(0, index), highlight: false });
  }
  parts.push({ text: sentence.slice(index, end), highlight: true });
  if (end < sentence.length) {
    parts.push({ text: sentence.slice(end), highlight: false });
  }
  return parts;
}

const ExampleList: React.FC<ExampleListProps> = ({ examples, compact = false }) => {
  return (
    <View className={styles.list}>
      {examples.map((item) => (
        <View key={item.level} className={compact ? styles.itemCompact : styles.item}>
          <View className={styles.head}>
            <Text className={styles.level}>{item.label}</Text>
          </View>
          <Text className={styles.sentence}>
            {splitBySurface(item.example.sentence, item.example.chunkSurface).map((part, index) =>
              part.highlight ? (
                <Text key={`${item.level}-${index}`} className={styles.highlight}>
                  {part.text}
                </Text>
              ) : (
                <Text key={`${item.level}-${index}`}>{part.text}</Text>
              ),
            )}
          </Text>
          <Text className={styles.translation}>{item.example.translation}</Text>
        </View>
      ))}
    </View>
  );
};

export default ExampleList;
