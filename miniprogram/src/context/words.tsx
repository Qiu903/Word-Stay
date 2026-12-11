import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  ensureWords,
  getWordSource,
  getWords,
  isWordsReady,
  subscribeWords,
  subscribeWordsReady,
  type WordSource,
} from '@/store/wordStore';
import type { Word } from '@/types/word';

interface WordsContextValue {
  /** 当前可用的词库：缓存命中用缓存，云端更新后替换，兜底用内置种子 */
  words: Word[];
  /** 首次启动且没有本地缓存时为 true，避免页面用不完整的数据渲染 */
  loading: boolean;
  /** 词库来源，便于调试与「我的」页展示 */
  source: WordSource;
}

const WordsContext = createContext<WordsContextValue>({
  words: getWords(),
  loading: !isWordsReady(),
  source: getWordSource(),
});

export const WordsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [words, setWords] = useState<Word[]>(getWords());
  const [loading, setLoading] = useState<boolean>(!isWordsReady());

  useEffect(() => {
    const unsubWords = subscribeWords(setWords);
    const unsubReady = subscribeWordsReady(() => setLoading(false));
    // 先读本地缓存（命中则立即就绪），云端刷新由 app 在云初始化完成后触发
    void ensureWords();
    return () => {
      unsubWords();
      unsubReady();
    };
  }, []);

  return (
    <WordsContext.Provider value={{ words, loading, source: getWordSource() }}>
      {children}
    </WordsContext.Provider>
  );
};

export function useWords(): WordsContextValue {
  return useContext(WordsContext);
}
