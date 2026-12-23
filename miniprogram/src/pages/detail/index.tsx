import React, { useMemo } from 'react';
import { Text, View } from '@tarojs/components';
import Taro, { useDidHide, useRouter, useUnload } from '@tarojs/taro';
import classnames from 'classnames';
import { useWords } from '@/context/words';
import { useLearningData } from '@/hooks/useLearningData';
import { useToday } from '@/hooks/useToday';
import { chunkKey, getExamples, getStatusLabel, getWordStatus } from '@/utils/learning';
import type { ChunkProgress } from '@/types/progress';
import ExampleList from '@/components/ExampleList';
import ProgressBar from '@/components/ProgressBar';
import AudioButton from '@/components/AudioButton';
import WordsLoading from '@/components/WordsLoading';
import { stopPronunciation } from '@/utils/audio';
import styles from './index.module.scss';

type ChunkTone = 'new' | 'learning' | 'due' | 'mastered';

const pad2 = (value: number) => (value < 10 ? `0${value}` : `${value}`);

function getChunkMeta(record: ChunkProgress | undefined, today: string): { label: string; tone: ChunkTone } {
  if (!record) {
    return { label: '未学', tone: 'new' };
  }
  if (record.stage >= 4) {
    return { label: '已掌握', tone: 'mastered' };
  }
  if (record.nextReview <= today) {
    return { label: '待复习', tone: 'due' };
  }
  return { label: '学习中', tone: 'learning' };
}

const DetailPage: React.FC = () => {
  const router = useRouter();
  const keyword = (router.params.word || '').trim();
  const { progress, settings } = useLearningData();
  const { words, loading } = useWords();

  const word = useMemo(
    () => words.find((item) => item.word.toLowerCase() === keyword.toLowerCase()),
    [words, keyword],
  );

  const today = useToday();

  // 离开或隐藏页面时停止朗读，防止重复朗读的计时器在后台继续触发
  useDidHide(() => stopPronunciation());
  useUnload(() => stopPronunciation());

  // 词库未就绪时先不判定「找不到」，否则种子词库会把云端词误判为不存在
  if (loading) {
    return <WordsLoading />;
  }

  if (!word) {
    return (
      <View className={styles.page}>
        <View className={styles.empty}>
          <Text className={styles.emptyTitle}>没有找到这个单词</Text>
          <Text className={styles.emptyText}>它可能不在当前内置词库中。</Text>
          <View className={styles.emptyBtn} onClick={() => Taro.switchTab({ url: '/pages/library/index' })}>
            <Text className={styles.emptyBtnText}>返回词库</Text>
          </View>
        </View>
      </View>
    );
  }

  const status = getWordStatus(word, progress);
  const statusClass =
    status === 'mastered' ? styles.statusMastered : status === 'learning' ? styles.statusLearning : styles.statusNew;

  const records = word.chunks.map((chunk) => progress[chunkKey(word.word, chunk.chunk)] as ChunkProgress | undefined);
  const masteredCount = records.filter((record) => record && record.stage >= 4).length;
  const nextReview = records
    .filter((record): record is ChunkProgress => Boolean(record && record.stage < 4))
    .map((record) => record.nextReview)
    .sort()[0];

  return (
    <View className={styles.page}>
      <View className={styles.masthead}>
        <Text className={styles.brand}>词库</Text>
        <View className={styles.mastRule} />
        <Text className={styles.mastLabel}>Entry</Text>
      </View>

      <View className={styles.head}>
        <View className={styles.wordRow}>
          <Text className={styles.word}>{word.word}</Text>
          <AudioButton text={word.word} accent={settings.accent} repeat={settings.speakRepeatWord} />
          <Text className={classnames(styles.status, statusClass)}>{getStatusLabel(status)}</Text>
        </View>
        {(word.phonetic?.uk || word.phonetic?.us) && (
          <Text className={styles.phonetic}>
            {[
              word.phonetic?.uk ? `UK ${word.phonetic.uk}` : '',
              word.phonetic?.us ? `US ${word.phonetic.us}` : '',
            ]
              .filter(Boolean)
              .join(' / ')}
          </Text>
        )}
      </View>

      <View className={styles.senses}>
        {word.senses.map((sense, index) => (
          <View key={`${sense.pos}-${index}`} className={styles.sense}>
            <Text className={styles.sensePos}>{sense.pos}</Text>
            <Text className={styles.senseCn}>{sense.cn}</Text>
          </View>
        ))}
      </View>

      <View className={styles.progressBlock}>
        <View className={styles.progressHead}>
          <Text className={styles.progressTitle}>词块掌握</Text>
          <Text className={styles.progressValue}>
            {masteredCount} / {word.chunks.length}
          </Text>
        </View>
        <ProgressBar current={masteredCount} total={word.chunks.length} />
        <Text className={styles.progressHint}>
          {!records.some(Boolean)
            ? '还没开始学这个词'
            : nextReview
              ? nextReview <= today
                ? '今天有到期的词块待复习'
                : `下次复习 ${nextReview.slice(5)}`
              : '这个词的词块都已掌握'}
        </Text>
      </View>

      <View className={styles.sectionHead}>
        <Text className={styles.sectionTitle}>词块与例句</Text>
        <Text className={styles.sectionCount}>{pad2(word.chunks.length)}</Text>
      </View>

      {word.chunks.map((chunk, chunkIndex) => {
        const record = progress[chunkKey(word.word, chunk.chunk)] as ChunkProgress | undefined;
        const meta = getChunkMeta(record, today);
        const toneClass =
          meta.tone === 'mastered'
            ? styles.statusMastered
            : meta.tone === 'due'
              ? styles.statusDue
              : meta.tone === 'learning'
                ? styles.statusLearning
                : styles.statusNew;

        return (
          <View key={chunk.chunk} className={styles.chunkBlock}>
            <View className={styles.chunkHead}>
              <View className={styles.chunkLead}>
                <Text className={styles.chunkIndex}>{pad2(chunkIndex + 1)}</Text>
                <Text className={styles.chunkTag}>{chunk.core ? '核心词块' : '词块'}</Text>
              </View>
              <View className={styles.chunkRight}>
                <AudioButton
                  text={chunk.chunk}
                  accent={settings.accent}
                  repeat={settings.speakRepeatChunk}
                />
                <Text className={classnames(styles.chunkStatus, toneClass)}>{meta.label}</Text>
              </View>
            </View>
            <Text className={styles.chunk}>{chunk.chunk}</Text>
            <Text className={styles.chunkCn}>{chunk.cn}</Text>
            {record && record.stage < 4 && meta.tone !== 'due' && (
              <Text className={styles.chunkNext}>下次复习 {record.nextReview.slice(5)}</Text>
            )}
            <ExampleList examples={getExamples(chunk, settings.exampleCount)} compact />
          </View>
        );
      })}

      <Text className={styles.backLink} onClick={() => Taro.switchTab({ url: '/pages/library/index' })}>
        ← 返回词库
      </Text>
    </View>
  );
};

export default DetailPage;
