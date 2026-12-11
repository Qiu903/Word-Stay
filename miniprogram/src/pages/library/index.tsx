import React, { useMemo, useState } from 'react';
import { Input, Text, View } from '@tarojs/components';
import Taro from '@tarojs/taro';
import classnames from 'classnames';
import { useWords } from '@/context/words';
import { useLearningData } from '@/hooks/useLearningData';
import { getCoreChunk, getStatusLabel, getWordStatus, type WordStatus } from '@/utils/learning';
import WordsLoading from '@/components/WordsLoading';
import styles from './index.module.scss';

type FilterKey = 'all' | WordStatus;

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'new', label: '未学' },
  { key: 'learning', label: '学习中' },
  { key: 'mastered', label: '已掌握' },
];

const FILTER_HINTS: Record<FilterKey, string> = {
  all: '词库中的全部单词',
  new: '还没有学过任何词块',
  learning: '学过，但还没把所有词块复习到掌握',
  mastered: '所有词块都已复习到掌握',
};

const PAGE_SIZE = 30;

const LibraryPage: React.FC = () => {
  const { progress } = useLearningData();
  const { words, loading } = useWords();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);

  const openDetail = (word: string) => {
    Taro.navigateTo({ url: `/pages/detail/index?word=${encodeURIComponent(word)}` });
  };

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return words.filter((word) => {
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
  }, [words, query, filter, progress]);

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

  if (loading) {
    return <WordsLoading />;
  }

  return (
    <View className={styles.page}>
      <Text className={styles.eyebrow}>LIBRARY</Text>
      <Text className={styles.title}>词库</Text>
      <Text className={styles.subtitle}>{words.length} 个词 · 内置首版词库</Text>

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

      <Text className={styles.filterHint}>{FILTER_HINTS[filter]}</Text>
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
          return (
            <View key={word.word} className={styles.wordCard} onClick={() => openDetail(word.word)}>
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
