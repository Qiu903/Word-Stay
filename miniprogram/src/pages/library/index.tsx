import React, { useMemo, useState } from 'react';
import { Input, Text, View } from '@tarojs/components';
import classnames from 'classnames';
import { WORDS } from '@/data/words';
import { useLearningData } from '@/hooks/useLearningData';
import {
  getCoreChunk,
  getExamples,
  getStatusLabel,
  getWordStatus,
  type WordStatus,
} from '@/utils/learning';
import ExampleList from '@/components/ExampleList';
import styles from './index.module.scss';

type FilterKey = 'all' | WordStatus;

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'new', label: '未学' },
  { key: 'learning', label: '学习中' },
  { key: 'mastered', label: '已掌握' },
];

const PAGE_SIZE = 30;

const LibraryPage: React.FC = () => {
  const { progress } = useLearningData();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [expanded, setExpanded] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return WORDS.filter((word) => {
      const status = getWordStatus(word, progress);
      if (filter !== 'all' && status !== filter) {
        return false;
      }
      if (!keyword) {
        return true;
      }
      return (
        word.word.toLowerCase().includes(keyword) ||
        word.senses.some((sense) => sense.cn.includes(keyword)) ||
        word.chunks.some((chunk) => chunk.chunk.toLowerCase().includes(keyword) || chunk.cn.includes(keyword))
      );
    });
  }, [query, filter, progress]);

  const visible = filtered.slice(0, limit);

  const statusClass = (status: WordStatus) => {
    if (status === 'mastered') {
      return styles.statusMastered;
    }
    if (status === 'learning') {
      return styles.statusLearning;
    }
    return styles.statusNew;
  };

  return (
    <View className={styles.page}>
      <Text className={styles.eyebrow}>LIBRARY</Text>
      <Text className={styles.title}>词库</Text>
      <Text className={styles.subtitle}>{WORDS.length} 个词 · 内置首版词库</Text>

      <View className={styles.searchWrap}>
        <Input
          className={styles.search}
          value={query}
          placeholder="搜索单词、词块或释义"
          placeholderClass={styles.placeholder}
          onInput={(event) => {
            setQuery(event.detail.value);
            setLimit(PAGE_SIZE);
          }}
        />
      </View>

      <View className={styles.filters}>
        {FILTERS.map((item) => (
          <View
            key={item.key}
            className={classnames(styles.chip, filter === item.key && styles.chipActive)}
            onClick={() => {
              setFilter(item.key);
              setLimit(PAGE_SIZE);
            }}
          >
            <Text className={classnames(styles.chipText, filter === item.key && styles.chipTextActive)}>
              {item.label}
            </Text>
          </View>
        ))}
      </View>

      <Text className={styles.count}>共 {filtered.length} 个词</Text>

      {visible.length === 0 ? (
        <View className={styles.empty}>
          <Text className={styles.emptyTitle}>没有找到匹配的词</Text>
          <Text className={styles.emptyText}>换个关键词，或切换筛选条件试试。</Text>
        </View>
      ) : (
        visible.map((word) => {
          const status = getWordStatus(word, progress);
          const core = getCoreChunk(word);
          const isOpen = expanded === word.word;
          return (
            <View
              key={word.word}
              className={styles.wordCard}
              onClick={() => setExpanded(isOpen ? null : word.word)}
            >
              <View className={styles.wordHead}>
                <View className={styles.wordMain}>
                  <Text className={styles.word}>{word.word}</Text>
                  <Text className={styles.phonetic}>{word.phonetic.uk}</Text>
                </View>
                <Text className={classnames(styles.status, statusClass(status))}>
                  {getStatusLabel(status)}
                </Text>
              </View>

              <View className={styles.coreRow}>
                <Text className={styles.coreTag}>{core.core ? '核心词块' : '词块'}</Text>
                <Text className={styles.coreChunk}>{core.chunk}</Text>
              </View>
              <Text className={styles.coreCn}>{core.cn}</Text>

              {isOpen && (
                <View className={styles.detail}>
                  <ExampleList examples={getExamples(core, 1)} compact />
                  <View className={styles.chunkList}>
                    {word.chunks.map((chunk) => (
                      <View key={chunk.chunk} className={styles.chunkItem}>
                        <Text className={styles.chunkName}>{chunk.chunk}</Text>
                        <Text className={styles.chunkCn}>{chunk.cn}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              )}
            </View>
          );
        })
      )}

      {visible.length < filtered.length && (
        <View className={styles.loadMore} onClick={() => setLimit(limit + PAGE_SIZE)}>
          <Text className={styles.loadMoreText}>加载更多</Text>
        </View>
      )}
    </View>
  );
};

export default LibraryPage;
