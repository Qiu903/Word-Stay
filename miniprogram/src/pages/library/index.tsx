import React, { useEffect, useMemo, useState } from 'react';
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
  // 输入框即时回显（searchText），真正的过滤查询经过短暂防抖（query），
  // 避免每敲一个字都对三千多条词库做全量匹配。
  const [searchText, setSearchText] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [limit, setLimit] = useState(PAGE_SIZE);

  useEffect(() => {
    const keyword = searchText.trim();
    if (keyword === query) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setQuery(keyword);
      setLimit(PAGE_SIZE);
    }, 200);
    return () => clearTimeout(timer);
  }, [searchText, query]);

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
      <View className={styles.masthead}>
        <Text className={styles.brand}>词库</Text>
        <View className={styles.mastRule} />
        <Text className={styles.mastLabel}>Library</Text>
      </View>

      <View className={styles.head}>
        <Text className={styles.title}>全部单词</Text>
        <Text className={styles.subtitle}>
          <Text className={styles.subtitleNum}>{words.length}</Text> 个词 · 每个词拆成若干词块
        </Text>
      </View>

      <View className={styles.searchWrap}>
        <Text className={styles.searchSign}>搜索</Text>
        <Input
          className={styles.search}
          value={searchText}
          placeholder="单词、词块或释义"
          placeholderClass={styles.placeholder}
          onInput={(event) => {
            setSearchText(event.detail.value);
          }}
        />
        {searchText.length > 0 && (
          <Text
            className={styles.searchClear}
            onClick={() => {
              setSearchText('');
              setQuery('');
              setLimit(PAGE_SIZE);
            }}
          >
            ×
          </Text>
        )}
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

      <View className={styles.listMeta}>
        <Text className={styles.filterHint}>{FILTER_HINTS[filter]}</Text>
        <Text className={styles.count}>{filtered.length}</Text>
      </View>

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
            <View key={word.word} className={styles.row} onClick={() => openDetail(word.word)}>
              <View className={styles.rowMain}>
                <View className={styles.wordLine}>
                  <Text className={styles.word}>{word.word}</Text>
                  {word.phonetic?.uk && (
                    <Text className={styles.phonetic}>{word.phonetic.uk}</Text>
                  )}
                </View>
                <View className={styles.chunkLine}>
                  <Text className={styles.coreTag}>{core.core ? '核心' : '词块'}</Text>
                  <Text className={styles.coreChunk}>{core.chunk}</Text>
                </View>
                <Text className={styles.coreCn}>{core.cn}</Text>
              </View>
              <View className={styles.statusCell}>
                <View className={classnames(styles.statusDot, statusClass(status))} />
                <Text className={classnames(styles.status, statusClass(status))}>{getStatusLabel(status)}</Text>
              </View>
            </View>
          );
        })
      )}

      {visible.length < filtered.length && (
        <View className={styles.loadMore} onClick={() => setLimit(limit + PAGE_SIZE)}>
          <Text className={styles.loadMoreText}>继续加载</Text>
        </View>
      )}
    </View>
  );
};

export default LibraryPage;
