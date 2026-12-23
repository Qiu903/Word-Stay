import type { Word } from './word';

export interface ChunkProgress {
  key: string;
  word: string;
  chunk: string;
  stage: number;
  nextReview: string;
  lastReview: string;
  learnedAt: string;
  correct: number;
  fuzzy: number;
  wrong: number;
  // 最近一次评分的时间戳（毫秒）：云同步在同日多设备冲突时用它决定排期归属
  updatedAt?: number;
  // 不可变的记录版本（最后评分事件的稳定标识）。多设备合并时排期只以它决胜；
  // updatedAt / 三项计数是可以取最大值的合并字段，不能再拿它们参与排序，
  // 否则合并结果会因结合顺序不同而选出不同的 stage。
  revision?: string;
}

export type ProgressMap = Record<string, ChunkProgress>;

export type DailyActivity = Record<string, number>;

export type Accent = 'uk' | 'us';

export interface Settings {
  dailyNew: number;
  dailyReview: number;
  exampleCount: 1 | 2 | 3;
  accent: Accent;
  autoSpeak: boolean;
  // 点击发音时的朗读遍数：单词 / 词组分开配置，范围 1~5
  speakRepeatWord: number;
  speakRepeatChunk: number;
}

export type SessionMode = 'learn' | 'review' | 'weak' | 'mix';

export type Rating = 'again' | 'hard' | 'good';

export interface SessionItem {
  key: string;
  word: Word;
  chunk: Word['chunks'][number];
  progress?: ChunkProgress;
}

export interface DayActivity {
  date: string;
  label: string;
  count: number;
}

export interface LearningStats {
  totalChunks: number;
  learnedChunks: number;
  masteredChunks: number;
  dueChunks: number;
  reviewChunks: number;
  newChunks: number;
  weakChunks: number;
  todayNew: number;
  todayReviewed: number;
  streak: number;
  activity7: DayActivity[];
}
