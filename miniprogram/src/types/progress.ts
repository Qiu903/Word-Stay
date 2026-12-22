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
