export interface Example {
  sentence: string;
  translation: string;
  chunkSurface: string;
  headSurface: string;
}

export interface ChunkExamples {
  simple: Example;
  normal: Example;
  advanced: Example;
}

export type ExampleLevel = 'simple' | 'normal' | 'advanced';

export interface Chunk {
  chunk: string;
  cn: string;
  core: boolean;
  examples: ChunkExamples;
}

export interface Sense {
  pos: string;
  cn: string;
}

/** 音标允许缺失：旧云端数据或部分词条可能只带一两种口音，页面不能假设字段一定存在。 */
export interface Phonetic {
  uk?: string;
  us?: string;
}

export interface Word {
  word: string;
  phonetic?: Phonetic;
  senses: Sense[];
  chunks: Chunk[];
}
