import { OCR_CLOUD_ENV, OCR_CLOUD_SERVICE } from '@/config/ocr';
import type { OcrWordLookupItem, WordLookupResponse } from '@/types/ocr';

declare const wx: any;

const LOOKUP_BATCH_SIZE = 30;
const LOOKUP_TIMEOUT_MS = 10000;

interface ContainerResponse {
  statusCode: number;
  data: unknown;
}

export interface LookupOutcome {
  items: Record<string, OcrWordLookupItem>;
  // true = 至少有一批没拿到可信结果（未就绪 / 网络 / 超时 / 服务端错误）。
  // 调用方不能把这种空结果当成“查无此词”缓存，否则会永久缺释义。
  failed: boolean;
}

function canUseCloudContainer(): boolean {
  return Boolean(
    OCR_CLOUD_ENV &&
      OCR_CLOUD_SERVICE &&
      process.env.TARO_ENV === 'weapp' &&
      typeof wx !== 'undefined' &&
      wx.cloud &&
      typeof wx.cloud.callContainer === 'function',
  );
}

function parsePayload(data: unknown): WordLookupResponse | null {
  if (typeof data === 'string') {
    try {
      return JSON.parse(data) as WordLookupResponse;
    } catch {
      return null;
    }
  }
  if (data && typeof data === 'object') {
    return data as WordLookupResponse;
  }
  return null;
}

function callLookupContainer(words: string[]): Promise<ContainerResponse> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      reject(new Error('callContainer:fail timeout'));
    }, LOOKUP_TIMEOUT_MS);
    const finish = (action: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      action();
    };
    try {
      wx.cloud.callContainer({
        config: { env: OCR_CLOUD_ENV },
        path: '/api/word-lookup',
        method: 'POST',
        data: { words },
        header: {
          'X-WX-SERVICE': OCR_CLOUD_SERVICE,
          'content-type': 'application/json',
        },
        success: (res: ContainerResponse) => finish(() => resolve(res)),
        fail: (err: { errMsg?: string }) =>
          finish(() => reject(new Error((err && err.errMsg) || 'callContainer:fail'))),
      });
    } catch (error) {
      finish(() => reject(error instanceof Error ? error : new Error(String(error))));
    }
  });
}

const LOOKUP_RETRY_DELAY_MS = 600;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function fetchLookupBatch(words: string[]): Promise<{ ok: boolean; items: OcrWordLookupItem[] }> {
  if (!canUseCloudContainer()) {
    return { ok: false, items: [] };
  }
  // 云托管缩容/冷启动时首个请求可能遇到 502/503/504 或超时，失败后稍等再试一次
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let retryable = false;
    try {
      const res = await callLookupContainer(words);
      const payload = parsePayload(res.data);
      if (res.statusCode === 200 && payload && payload.ok) {
        return { ok: true, items: Array.isArray(payload.items) ? payload.items : [] };
      }
      retryable = [502, 503, 504].includes(res.statusCode);
    } catch {
      retryable = true;
    }
    if (!retryable || attempt === 1) {
      return { ok: false, items: [] };
    }
    await wait(LOOKUP_RETRY_DELAY_MS);
  }
  return { ok: false, items: [] };
}

/**
 * 批量查询单词的合法性、音标与中文释义（用于词库未收录词的语义标注）。
 * 查询失败时不阻塞主流程，并用 failed 标明结果不完整，调用方不要缓存空结果。
 */
export async function lookupWords(words: string[]): Promise<LookupOutcome> {
  const unique: string[] = [];
  const seen = new Set<string>();
  words.forEach((raw) => {
    const word = (raw || '').trim();
    const key = word.toLowerCase();
    if (!word || seen.has(key)) {
      return;
    }
    seen.add(key);
    unique.push(word);
  });
  const items: Record<string, OcrWordLookupItem> = {};
  let failed = false;
  for (let start = 0; start < unique.length; start += LOOKUP_BATCH_SIZE) {
    const batch = unique.slice(start, start + LOOKUP_BATCH_SIZE);
    const outcome = await fetchLookupBatch(batch);
    if (!outcome.ok) {
      // 后续批次大概率同样失败：直接中止，避免白等多次超时
      failed = true;
      break;
    }
    outcome.items.forEach((item) => {
      if (item && item.word) {
        items[item.word.toLowerCase()] = item;
      }
    });
  }
  return { items, failed };
}
