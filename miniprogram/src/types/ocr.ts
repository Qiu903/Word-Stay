export interface OcrCandidate {
  word: string;
  distance: number;
}

// 与 模型移交/代码/serve.py 的 /api/page-ocr 返回保持一致
export interface OcrWord {
  line: number;
  box: [number, number, number, number];
  text_raw: string;
  text: string;
  corrected: boolean;
  confidence: number;
  candidates: OcrCandidate[];
}

export interface PageOcrResponse {
  ok: boolean;
  error?: string;
  layout: 'wordbook' | 'general';
  width: number;
  height: number;
  words: OcrWord[];
  // 被服务端过滤掉的疑似乱码数量（如 dDu、dNB）
  filtered_count?: number;
  elapsed_ms: number;
  lexicon_id: string;
  lexicon_size: number;
}

// 与 /api/word-lookup 返回保持一致：单词合法性、音标与中文释义
export interface OcrWordLookupItem {
  word: string;
  valid: boolean;
  phonetic: string;
  translation: string;
}

export interface WordLookupResponse {
  ok: boolean;
  error?: string;
  items?: OcrWordLookupItem[];
}
