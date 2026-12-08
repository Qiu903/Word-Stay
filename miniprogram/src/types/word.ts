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

export interface Word {
  word: string;
  phonetic: {
    uk: string;
    us: string;
  };
  senses: Sense[];
  chunks: Chunk[];
}
