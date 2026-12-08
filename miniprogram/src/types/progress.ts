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
}

export type ProgressMap = Record<string, ChunkProgress>;

export type DailyActivity = Record<string, number>;

export interface Settings {
  dailyNew: number;
  dailyReview: number;
  exampleCount: 1 | 2 | 3;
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
  newChunks: number;
  weakChunks: number;
  todayNew: number;
  todayReviewed: number;
  streak: number;
  activity7: DayActivity[];
}
