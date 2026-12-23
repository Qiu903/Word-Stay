import React, { useMemo, useRef, useState } from 'react';
import { Image, Input, Text, View } from '@tarojs/components';
import Taro, { useDidShow, useUnload } from '@tarojs/taro';
import classnames from 'classnames';
import { useWords } from '@/context/words';
import {
  OCR_CLOUD_ENV,
  OCR_CLOUD_SERVICE,
} from '@/config/ocr';
import { getCoreChunk } from '@/utils/learning';
import { addNotebookWords } from '@/utils/notebook';
import { lookupWords } from '@/utils/ocrLookup';
import type { OcrCandidate, OcrWordLookupItem, PageOcrResponse } from '@/types/ocr';
import type { Word } from '@/types/word';
import styles from './index.module.scss';

declare const wx: any;

type LayoutMode = 'wordbook' | 'general';

const LAYOUTS: { value: LayoutMode; label: string }[] = [
  { value: 'wordbook', label: '单词本' },
  { value: 'general', label: '普通页面' },
];

interface ResultItem {
  key: string;
  line: number;
  textRaw: string;
  text: string;
  corrected: boolean;
  confidence: number;
  candidates: OcrCandidate[];
  // 词典补全的信息（词库未收录时用来展示释义/校验拼写）
  phonetic?: string;
  translation?: string;
  valid?: boolean;
  // 用户手动补加的单词/词组（没被识别上的）
  manual?: boolean;
}

interface CandidateChip {
  label: string;
  value: string;
  raw?: boolean;
}

interface ContainerResponse {
  statusCode: number;
  data: unknown;
}

// 微信云托管免域名通道：仅小程序且云环境、服务名都配置时启用
const canUseCloudContainer = (): boolean =>
  Boolean(
    OCR_CLOUD_ENV &&
      OCR_CLOUD_SERVICE &&
      process.env.TARO_ENV === 'weapp' &&
      typeof wx !== 'undefined' &&
      wx.cloud &&
      typeof (wx.cloud as { callContainer?: unknown }).callContainer === 'function',
  );

function callOcrContainer(
  options: {
    path: string;
    method: 'GET' | 'POST';
    data?: Record<string, unknown>;
    timeout?: number;
  },
  scope?: CancelScope,
): Promise<ContainerResponse> {
  // callContainer 网关超时上限 15 秒，设更大也不会生效
  const timeout = options.timeout ?? 15000;
  return new Promise((resolve, reject) => {
    if (scope?.cancelled) {
      reject(new RecognitionCancelled());
      return;
    }
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onCancel = () => {
      finish(() => reject(new RecognitionCancelled()));
    };
    const finish = (action: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer) {
        clearTimeout(timer);
      }
      scope?.listeners.delete(onCancel);
      action();
    };
    scope?.listeners.add(onCancel);
    timer = setTimeout(() => {
      finish(() => reject(new Error('callContainer:fail timeout')));
    }, timeout);
    // 身份由云托管网关注入的 X-WX-OPENID 提供，客户端不再携带任何共享密钥
    const header: Record<string, string> = { 'X-WX-SERVICE': OCR_CLOUD_SERVICE };
    if (options.data) {
      header['content-type'] = 'application/json';
    }
    try {
      const cloud = wx.cloud as {
        callContainer: (params: Record<string, unknown>) => void;
      };
      cloud.callContainer({
        config: { env: OCR_CLOUD_ENV },
        path: options.path,
        method: options.method,
        data: options.data,
        header,
        success: (res: ContainerResponse) => finish(() => resolve(res)),
        fail: (err: { errMsg?: string }) =>
          finish(() => reject(new Error((err && err.errMsg) || 'callContainer:fail'))),
      });
    } catch (err) {
      finish(() => reject(err instanceof Error ? err : new Error(String(err))));
    }
  });
}

function parseContainerPayload(data: unknown): PageOcrResponse | null {
  if (typeof data === 'string') {
    try {
      return JSON.parse(data) as PageOcrResponse;
    } catch {
      return null;
    }
  }
  if (data && typeof data === 'object') {
    return data as PageOcrResponse;
  }
  return null;
}

// 拍照原图动辄几 MB、宽度 2000px 以上，转 base64 后请求体会过大被网关拦下；
// 统一压到 1600px 宽的 JPEG 再转 base64（实测一页约 0.5MB），仍然过大时再降一档
function withCancel<T>(task: Promise<T>, scope?: CancelScope): Promise<T> {
  if (!scope) {
    return task;
  }
  if (scope.cancelled) {
    task.catch(() => undefined);
    return Promise.reject(new RecognitionCancelled());
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => scope.listeners.delete(onCancel);
    const onCancel = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(new RecognitionCancelled());
    };
    scope.listeners.add(onCancel);
    task.then(
      (value) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        resolve(value);
      },
      (error) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        reject(error);
      },
    );
  });
}

async function compressImageTo(
  imagePath: string,
  quality: number,
  width: number,
  scope?: CancelScope,
): Promise<string> {
  const wxCtx = wx as {
    compressImage?: (params: Record<string, unknown>) => void;
  };
  if (typeof wxCtx.compressImage !== 'function') {
    return imagePath;
  }
  try {
    const compressed = await withCancel(
      new Promise<{ tempFilePath?: string }>((resolve, reject) => {
        wxCtx.compressImage!({
          src: imagePath,
          quality,
          compressedWidth: width,
          success: (res: { tempFilePath?: string }) => resolve(res || {}),
          fail: (err: { errMsg?: string }) =>
            reject(new Error((err && err.errMsg) || 'compressImage:fail')),
        });
      }),
      scope,
    );
    return compressed.tempFilePath || imagePath;
  } catch (err) {
    if (err instanceof RecognitionCancelled) {
      throw err;
    }
    // 压缩失败时退回原图
    return imagePath;
  }
}

async function readFileBase64(filePath: string, scope?: CancelScope): Promise<string> {
  const wxCtx = wx as {
    getFileSystemManager: () => {
      readFile: (params: Record<string, unknown>) => void;
    };
  };
  return withCancel(
    new Promise<string>((resolve, reject) => {
      wxCtx.getFileSystemManager().readFile({
        filePath,
        encoding: 'base64',
        success: (res: { data?: string }) => resolve(String((res && res.data) || '')),
        fail: (err: { errMsg?: string }) =>
          reject(new Error((err && err.errMsg) || 'readFile:fail')),
      });
    }),
    scope,
  );
}

// 原图尺寸过大时先拒绝，避免本地压缩/解码把内存打满
const MAX_SOURCE_IMAGE_PIXELS = 100_000_000;

function estimateBase64Length(byteSize: number): number {
  return Math.ceil(byteSize / 3) * 4;
}

function assertChunkCount(base64Length: number): void {
  const total = Math.max(1, Math.ceil(base64Length / OCR_CHUNK_SIZE));
  if (total > OCR_MAX_CHUNK_COUNT) {
    // 服务端分片上限 100 片（约 8MB base64）。在读取整图/上传前就报错。
    throw new Error('图片过大，请靠近一些或裁剪后再拍');
  }
}

async function getImageDimensions(
  imagePath: string,
  scope?: CancelScope,
): Promise<{ width: number; height: number } | null> {
  const wxCtx = wx as {
    getImageInfo?: (params: Record<string, unknown>) => void;
  };
  if (typeof wxCtx.getImageInfo !== 'function') {
    return null;
  }
  try {
    const info = await withCancel(
      new Promise<{ width?: number; height?: number }>((resolve, reject) => {
        wxCtx.getImageInfo!({
          src: imagePath,
          success: (res: { width?: number; height?: number }) => resolve(res || {}),
          fail: (err: { errMsg?: string }) =>
            reject(new Error((err && err.errMsg) || 'getImageInfo:fail')),
        });
      }),
      scope,
    );
    return { width: Number(info.width) || 0, height: Number(info.height) || 0 };
  } catch (err) {
    if (err instanceof RecognitionCancelled) {
      throw err;
    }
    return null;
  }
}

async function getCompressedFileSize(filePath: string): Promise<number> {
  try {
    const fs = wx.getFileSystemManager() as {
      stat?: (params: Record<string, unknown>) => void;
    };
    if (typeof fs.stat !== 'function') {
      return 0;
    }
    return await new Promise<number>((resolve) => {
      fs.stat!({
        path: filePath,
        success: (res: { stats?: { size?: number } }) => resolve(Number(res?.stats?.size) || 0),
        fail: () => resolve(0),
      });
    });
  } catch {
    return 0;
  }
}

interface PreparedImage {
  path: string;
  // 用压缩后文件大小估算的 base64 长度；0 表示当前环境无法 stat，需要在读取后兜底
  expectedLength: number;
}

async function prepareImageForOcr(imagePath: string, scope?: CancelScope): Promise<PreparedImage> {
  ensureActive(scope);
  const dimensions = await getImageDimensions(imagePath, scope);
  ensureActive(scope);
  if (dimensions && dimensions.width * dimensions.height > MAX_SOURCE_IMAGE_PIXELS) {
    throw new Error('图片尺寸过大，请裁剪或降低拍摄分辨率后再试');
  }

  let chosenPath = await compressImageTo(imagePath, 80, 1600, scope);
  ensureActive(scope);
  let size = await getCompressedFileSize(chosenPath);
  // 正常路径只需读一次压缩图；stat 能提前判断时，先把尺寸选好再读，避免整图 base64 读两份。
  if (size > 0 && estimateBase64Length(size) > 1200000) {
    const smallerPath = await compressImageTo(imagePath, 70, 1200, scope);
    ensureActive(scope);
    const smallerSize = await getCompressedFileSize(smallerPath);
    if (smallerSize > 0 && smallerSize < size) {
      chosenPath = smallerPath;
      size = smallerSize;
    }
  }
  if (size > 0) {
    const expectedLength = estimateBase64Length(size);
    assertChunkCount(expectedLength);
    return { path: chosenPath, expectedLength };
  }
  return { path: chosenPath, expectedLength: 0 };
}

async function readPreparedImage(
  imagePath: string,
  prepared: PreparedImage,
  scope?: CancelScope,
): Promise<string> {
  let base64 = await readFileBase64(prepared.path, scope);
  ensureActive(scope);
  // 无法 stat 的旧基础库兜底：读取后仍有更小尺寸就再试一次
  if (prepared.expectedLength === 0 && base64.length > 1200000) {
    const smallerPath = await compressImageTo(imagePath, 70, 1200, scope);
    ensureActive(scope);
    const smallerBase64 = await readFileBase64(smallerPath, scope);
    ensureActive(scope);
    if (smallerBase64 && smallerBase64.length < base64.length) {
      base64 = smallerBase64;
    }
  }
  if (!base64) {
    throw new Error('图片读取失败，请重新选择照片');
  }
  assertChunkCount(base64.length);
  return base64;
}

// 云托管冷启动时首次调用可能超时或返回 502/503/504，对传输层错误和瞬时状态码做几次重试
async function callOcrContainerWithRetry(
  options: {
    path: string;
    method: 'GET' | 'POST';
    data?: Record<string, unknown>;
    timeout?: number;
  },
  scope?: CancelScope,
  retries = 2,
): Promise<ContainerResponse> {
  let lastError: unknown;
  let lastResponse: ContainerResponse | null = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await callOcrContainer(options, scope);
      if (!isTransientStatus(res.statusCode) || attempt === retries) {
        return res;
      }
      lastResponse = res;
    } catch (err) {
      if (err instanceof RecognitionCancelled) {
        throw err;
      }
      lastError = err;
    }
    if (attempt < retries) {
      await sleep(1500 * (attempt + 1), scope);
    }
  }
  if (lastResponse) {
    return lastResponse;
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

// callContainer 单次请求包上限 100KB，整图 base64 必须分片上传（单片约 80KB 字符）
const OCR_CHUNK_SIZE = 80000;
const OCR_MAX_CHUNK_COUNT = 100;
// 服务端把 pending 任务超时设为 120 秒，这里再多等一点以便读到服务端的失败原因
const OCR_POLL_DEADLINE_MS = 150000;
// 云托管最小实例为 0 时会缩容到零：空闲后首个请求触发冷启动（实测约 10~15 秒），
// 期间网关直接返回 502/503/504。识别前先轮询探活接口等服务就绪，并把 5xx 当作可重试。
const OCR_TRANSIENT_STATUS = new Set([502, 503, 504]);
const OCR_WARMUP_DEADLINE_MS = 45000;
const OCR_WARMUP_INTERVAL_MS = 1500;

interface CancelScope {
  cancelled: boolean;
  listeners: Set<() => void>;
}

class RecognitionCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'RecognitionCancelled';
  }
}

function createCancelScope(): CancelScope {
  return { cancelled: false, listeners: new Set() };
}

function cancelScope(scope: CancelScope | null): void {
  if (!scope || scope.cancelled) {
    return;
  }
  scope.cancelled = true;
  const listeners = Array.from(scope.listeners);
  scope.listeners.clear();
  listeners.forEach((listener) => listener());
}

function ensureActive(scope?: CancelScope): void {
  if (scope?.cancelled) {
    throw new RecognitionCancelled();
  }
}

function sleep(ms: number, scope?: CancelScope): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (scope?.cancelled) {
      reject(new RecognitionCancelled());
      return;
    }
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = () => scope?.listeners.delete(onCancel);
    const onCancel = () => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer) {
        clearTimeout(timer);
      }
      cleanup();
      reject(new RecognitionCancelled());
    };
    scope?.listeners.add(onCancel);
    timer = setTimeout(() => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve();
    }, ms);
  });
}

function isTransientStatus(statusCode: number): boolean {
  return OCR_TRANSIENT_STATUS.has(statusCode);
}

// 等待云托管实例就绪：冷启动期间网关的 502/503/504 与探活超时都继续等，
// 直到 /api/health 返回 200 再开始上传分片，避免用户看到「识别服务返回 503」。
async function waitForOcrService(scope?: CancelScope): Promise<void> {
  const deadline = Date.now() + OCR_WARMUP_DEADLINE_MS;
  while (true) {
    ensureActive(scope);
    let fatalError: Error | null = null;
    try {
      const res = await callOcrContainer(
        { path: '/api/health', method: 'GET', timeout: 8000 },
        scope,
      );
      const data = parseContainerPayload(res.data) as { ok?: boolean; error?: string } | null;
      if (res.statusCode === 200 && data && data.ok) {
        return;
      }
      if (!isTransientStatus(res.statusCode)) {
        fatalError = new Error((data && data.error) || `识别服务返回 ${res.statusCode}`);
      }
    } catch (err) {
      if (err instanceof RecognitionCancelled) {
        throw err;
      }
      // 探活超时/网络异常：可能是实例仍在启动，继续重试到截止时间
    }
    if (fatalError) {
      throw fatalError;
    }
    if (Date.now() >= deadline) {
      throw new Error('识别服务启动超时，请稍后重试');
    }
    await sleep(OCR_WARMUP_INTERVAL_MS, scope);
  }
}

async function recognizePageByCloud(
  imagePath: string,
  layout: LayoutMode,
  scope?: CancelScope,
): Promise<PageOcrResponse> {
  await waitForOcrService(scope);
  // 服务就绪后再读图，避免在冷启动等待期间一直持有整张图的 base64。
  const prepared = await prepareImageForOcr(imagePath, scope);
  const base64 = await readPreparedImage(imagePath, prepared, scope);
  ensureActive(scope);
  const uploadId = `u${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const total = Math.max(1, Math.ceil(base64.length / OCR_CHUNK_SIZE));
  let jobId = '';
  for (let index = 0; index < total; index += 1) {
    ensureActive(scope);
    const chunk = base64.slice(index * OCR_CHUNK_SIZE, (index + 1) * OCR_CHUNK_SIZE);
    const res = await callOcrContainerWithRetry(
      {
        path: '/api/page-ocr-chunk',
        method: 'POST',
        data: {
          upload_id: uploadId,
          chunk_index: index,
          chunk_total: total,
          chunk_base64: chunk,
          layout,
          lexicon_id: 'cizhuhui',
          filename: 'page.jpg',
        },
        timeout: 15000,
      },
      scope,
    );
    const data = parseContainerPayload(res.data) as
      | { ok?: boolean; error?: string; job_id?: string; received?: number }
      | null;
    if (res.statusCode !== 200 || !data || !data.ok) {
      throw new Error((data && data.error) || `识别服务返回 ${res.statusCode}`);
    }
    if (data.job_id) {
      jobId = data.job_id;
    }
  }
  ensureActive(scope);
  if (!jobId) {
    throw new Error('图片上传未完成，请重试');
  }
  // 识别在云端后台线程执行，这里轮询结果（每次请求都很小，不受 15 秒限制）
  const deadline = Date.now() + OCR_POLL_DEADLINE_MS;
  let attempts = 0;
  while (Date.now() < deadline) {
    await sleep(attempts === 0 ? 800 : 1200, scope);
    attempts += 1;
    ensureActive(scope);
    let res: ContainerResponse;
    try {
      res = await callOcrContainer(
        {
          path: `/api/page-ocr-result/${jobId}`,
          method: 'GET',
          timeout: 15000,
        },
        scope,
      );
    } catch (err) {
      if (err instanceof RecognitionCancelled) {
        throw err;
      }
      continue;
    }
    const data = parseContainerPayload(res.data) as
      | { ok?: boolean; status?: string; result?: PageOcrResponse; error?: string }
      | null;
    // 任务不存在/已过期属于确定性失败，没必要继续轮询；429 与 5xx 则继续等
    if (res.statusCode === 400 || res.statusCode === 404) {
      throw new Error((data && data.error) || '识别任务不存在或已过期，请重试');
    }
    if (res.statusCode === 401 || res.statusCode === 403) {
      throw new Error((data && data.error) || '识别服务鉴权失败，请从小程序内重试');
    }
    if (res.statusCode !== 200 || !data) {
      continue;
    }
    if (data.status === 'done' && data.result) {
      return data.result;
    }
    if (data.status === 'error' || data.ok === false) {
      throw new Error(data.error || '识别失败，请重试');
    }
  }
  throw new Error('识别超时，请稍后重试');
}

const ScanPage: React.FC = () => {
  const { words } = useWords();
  const libraryMap = useMemo(() => {
    const map = new Map<string, Word>();
    words.forEach((word) => map.set(word.word.toLowerCase(), word));
    return map;
  }, [words]);

  const [imagePath, setImagePath] = useState('');
  const [layout, setLayout] = useState<LayoutMode>('wordbook');
  const [recognizing, setRecognizing] = useState(false);
  const [results, setResults] = useState<ResultItem[]>([]);
  const [error, setError] = useState('');
  const [serviceOnline, setServiceOnline] = useState<boolean | null>(null);
  const [savedCount, setSavedCount] = useState(0);
  const [filteredCount, setFilteredCount] = useState(0);
  const [manualText, setManualText] = useState('');
  // 每次识别/页面卸载都会自增：用于丢弃过期请求的 setState，避免旧图结果覆盖新状态
  const requestIdRef = useRef(0);
  const activeScopeRef = useRef<CancelScope | null>(null);
  const statusScopeRef = useRef<CancelScope | null>(null);

  const refreshServiceStatus = async () => {
    cancelScope(statusScopeRef.current);
    const scope = createCancelScope();
    statusScopeRef.current = scope;
    try {
      if (!canUseCloudContainer()) {
        setServiceOnline(false);
        return;
      }
      // 页面打开时的探活同时起到预热作用；冷启动期间多试几次，避免误显示「未连接」
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const res = await callOcrContainer(
            { path: '/api/health', method: 'GET', timeout: 8000 },
            scope,
          );
          ensureActive(scope);
          const data = parseContainerPayload(res.data) as { ok?: boolean } | null;
          if (res.statusCode === 200 && data && data.ok) {
            setServiceOnline(true);
            return;
          }
          if (!isTransientStatus(res.statusCode)) {
            setServiceOnline(false);
            return;
          }
        } catch (err) {
          if (err instanceof RecognitionCancelled) {
            return;
          }
          // 冷启动或网络异常：稍后重试
        }
        if (attempt < 2) {
          await sleep(3000, scope);
        }
      }
      ensureActive(scope);
      setServiceOnline(false);
    } catch (err) {
      if (!(err instanceof RecognitionCancelled)) {
        console.warn('[Scan] 识别服务探活中断', err);
      }
    } finally {
      if (statusScopeRef.current === scope) {
        statusScopeRef.current = null;
      }
    }
  };

  useDidShow(() => {
    void refreshServiceStatus();
  });

  useUnload(() => {
    // 页面卸载后既丢弃迟到结果，也立刻中止重试/轮询/探活等待
    requestIdRef.current += 1;
    cancelScope(activeScopeRef.current);
    cancelScope(statusScopeRef.current);
    activeScopeRef.current = null;
    statusScopeRef.current = null;
  });

  const goNotebook = () => {
    Taro.navigateTo({ url: '/pages/notebook/index' });
  };

  const pickImage = async (source: 'camera' | 'album') => {
    if (recognizing) {
      Taro.showToast({ title: '正在识别，请稍候', icon: 'none' });
      return;
    }
    if (results.length > 0) {
      let confirmed = false;
      try {
        const modal = await Taro.showModal({
          title: '重新选图？',
          content:
            savedCount > 0
              ? '当前列表已保存过。重新选图会清空当前结果。'
              : '当前列表中的单词尚未保存，重新选图会清空。',
          confirmText: '继续选图',
          cancelText: '取消',
        });
        confirmed = Boolean(modal.confirm);
      } catch {
        return;
      }
      if (!confirmed) {
        return;
      }
    }
    const pickedAtRequestId = requestIdRef.current;
    try {
      const res = await Taro.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sourceType: [source],
        sizeType: ['original'],
        camera: 'back',
      });
      const file = res.tempFiles && res.tempFiles[0];
      if (!file || !file.tempFilePath) {
        return;
      }
      if (pickedAtRequestId !== requestIdRef.current) {
        return;
      }
      setImagePath(file.tempFilePath);
      setResults([]);
      setError('');
      setSavedCount(0);
      setFilteredCount(0);
    } catch (err) {
      const message = String((err as { errMsg?: string })?.errMsg || '');
      if (message.includes('cancel')) {
        return;
      }
      Taro.showToast({ title: '选择图片失败，请重试', icon: 'none' });
    }
  };

  const changeLayout = (next: LayoutMode) => {
    if (recognizing || layout === next) {
      return;
    }
    setLayout(next);
    if (results.length || error) {
      setResults([]);
      setError('');
      setSavedCount(0);
      setFilteredCount(0);
    }
  };

  // 识别/手动添加/切换候选词后用离线词典补全释义与合法性；带按词缓存，来回切换时即时恢复
  const lookupCacheRef = useRef<Record<string, OcrWordLookupItem>>({});
  const enrichLookups = async (
    targets: { key: string; text: string }[],
    isStillCurrent?: () => boolean,
  ) => {
    const clean = targets
      .map((item) => ({ key: item.key, text: item.text.trim() }))
      .filter((item) => item.text);
    if (!clean.length) {
      return;
    }
    const applyInfo = (infoMap: Record<string, OcrWordLookupItem>) => {
      setResults((prev) =>
        prev.map((item) => {
          const target = clean.find((entry) => entry.key === item.key);
          if (!target || target.text !== item.text.trim()) {
            return item;
          }
          const info = infoMap[item.text.trim().toLowerCase()];
          if (!info) {
            return item;
          }
          return {
            ...item,
            phonetic: info.phonetic || undefined,
            translation: info.translation || undefined,
            valid: info.valid,
          };
        }),
      );
    };
    const cached: Record<string, OcrWordLookupItem> = {};
    const missing: string[] = [];
    clean.forEach((item) => {
      const key = item.text.toLowerCase();
      const hit = lookupCacheRef.current[key];
      if (hit) {
        cached[key] = hit;
      } else if (!missing.includes(item.text)) {
        missing.push(item.text);
      }
    });
    if (Object.keys(cached).length) {
      applyInfo(cached);
    }
    if (!missing.length) {
      return;
    }
    const { items: fetched, failed } = await lookupWords(missing);
    if (isStillCurrent && !isStillCurrent()) {
      return;
    }
    if (!failed) {
      Object.keys(fetched).forEach((key) => {
        lookupCacheRef.current[key] = fetched[key];
      });
    }
    if (Object.keys(fetched).length) {
      applyInfo(fetched);
    }
  };

  const handleRecognize = async () => {
    if (!imagePath || recognizing) {
      return;
    }
    if (!canUseCloudContainer()) {
      setError('当前环境无法调用识别服务，请在小程序内使用。');
      return;
    }
    cancelScope(activeScopeRef.current);
    const scope = createCancelScope();
    activeScopeRef.current = scope;
    const requestId = ++requestIdRef.current;
    const isCurrent = () => requestIdRef.current === requestId && !scope.cancelled;
    setRecognizing(true);
    setError('');
    setResults([]);
    setSavedCount(0);
    setFilteredCount(0);
    try {
      const payload = await recognizePageByCloud(imagePath, layout, scope);
      if (!isCurrent()) {
        return;
      }
      const items: ResultItem[] = (payload.words || []).map((word, index) => ({
        key: `${word.line}-${index}`,
        line: word.line,
        textRaw: word.text_raw || '',
        text: word.text || word.text_raw || '',
        corrected: Boolean(word.corrected),
        confidence: Number(word.confidence) || 0,
        candidates: Array.isArray(word.candidates) ? word.candidates : [],
      }));
      const filtered = Number(payload.filtered_count) || 0;
      setResults(items);
      setFilteredCount(filtered);
      void enrichLookups(
        items.map((item) => ({ key: item.key, text: item.text })),
        isCurrent,
      );
      if (items.length === 0) {
        setError(
          filtered > 0
            ? `识别到的 ${filtered} 个结果都不像有效英文单词，已自动略去。可以在下方手动添加，或换「普通页面」/重拍再试。`
            : '没有识别到单词。可以换「普通页面」模式，或重新拍一张更清晰、更正的照片。',
        );
      }
    } catch (err) {
      if (!isCurrent() || err instanceof RecognitionCancelled) {
        return;
      }
      const rawMessage = String(
        (err as { message?: string })?.message || (err as { errMsg?: string })?.errMsg || '',
      );
      if (
        rawMessage.includes('识别服务返回 50') ||
        rawMessage.includes('识别服务启动超时')
      ) {
        setError('识别服务正在启动中，请稍候几秒后再试一次。');
      } else if (
        rawMessage.includes('服务繁忙') ||
        rawMessage.includes('过于频繁') ||
        rawMessage.includes('上传任务过多')
      ) {
        setError('当前识别人数较多，请稍后片刻再试一次。');
      } else if (
        rawMessage.includes('uploadFile:fail') ||
        rawMessage.includes('callContainer') ||
        rawMessage.includes('timeout') ||
        rawMessage.includes('network') ||
        rawMessage.includes('readFile')
      ) {
        setError(
          `无法连接识别服务，请检查网络后重试。${rawMessage ? `（${rawMessage}）` : ''}`,
        );
      } else {
        setError(rawMessage || '识别失败，请稍后重试');
      }
    } finally {
      if (activeScopeRef.current === scope) {
        activeScopeRef.current = null;
      }
      if (isCurrent()) {
        setRecognizing(false);
      }
    }
  };

  const updateText = (key: string, text: string) => {
    setResults((prev) =>
      prev.map((item) =>
        item.key === key
          ? {
              ...item,
              text,
              corrected: false,
              phonetic: undefined,
              translation: undefined,
              valid: undefined,
            }
          : item,
      ),
    );
    setSavedCount(0);
  };

  const applyText = (key: string, text: string) => {
    setResults((prev) =>
      prev.map((item) =>
        item.key === key
          ? {
              ...item,
              text,
              corrected: text !== item.textRaw,
              phonetic: undefined,
              translation: undefined,
              valid: undefined,
            }
          : item,
      ),
    );
    // 切换候选词/原识别后重新取词典释义与合法性（命中缓存时立即恢复）
    void enrichLookups([{ key, text }]);
    setSavedCount(0);
  };

  const handleWordBlur = (key: string, text: string) => {
    const word = text.trim();
    if (!word) {
      return;
    }
    void enrichLookups([{ key, text: word }]);
  };

  const removeResult = (key: string) => {
    setResults((prev) => prev.filter((item) => item.key !== key));
    setSavedCount(0);
  };

  // 手动补加没识别上的单词/词组，加入待保存列表，和识别结果一起保存到生词本
  const handleManualAdd = () => {
    if (recognizing) {
      Taro.showToast({ title: '正在识别，请稍候', icon: 'none' });
      return;
    }
    const word = manualText.trim();
    if (!word) {
      Taro.showToast({ title: '请输入单词或词组', icon: 'none' });
      return;
    }
    if (results.some((item) => item.text.trim().toLowerCase() === word.toLowerCase())) {
      Taro.showToast({ title: '列表中已有这个词', icon: 'none' });
      return;
    }
    const item: ResultItem = {
      key: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      line: -1,
      textRaw: '',
      text: word,
      corrected: false,
      confidence: 1,
      candidates: [],
      manual: true,
    };
    setResults((prev) => [...prev, item]);
    setManualText('');
    setSavedCount(0);
    void enrichLookups([{ key: item.key, text: item.text }]);
    Taro.showToast({ title: '已添加到列表', icon: 'none' });
  };

  const validCount = useMemo(() => results.filter((item) => item.text.trim()).length, [results]);
  const hasOcrResult = useMemo(() => results.some((item) => !item.manual), [results]);

  const handleSave = () => {
    const inputs = results
      .map((item) => ({
        word: item.text.trim(),
        raw: item.manual ? undefined : item.textRaw,
        corrected: !item.manual && item.corrected && item.text.trim() !== item.textRaw,
        confidence: item.manual ? undefined : item.confidence,
        phonetic: item.phonetic || undefined,
        translation: item.translation || undefined,
        valid: item.valid,
      }))
      .filter((item) => item.word);
    if (!inputs.length) {
      Taro.showToast({ title: '没有可保存的词', icon: 'none' });
      return;
    }
    const { added, skipped, saved } = addNotebookWords(inputs);
    if (!saved) {
      // 写入失败时 writeJson 已提示用户，不能把未落盘的结果显示成已保存
      return;
    }
    if (added > 0) {
      setSavedCount(added);
      Taro.showToast({
        title: skipped > 0 ? `新增 ${added} 张，${skipped} 张已存在` : `已保存 ${added} 张生词卡`,
        icon: 'none',
        duration: 2000,
      });
    } else {
      setSavedCount(0);
      Taro.showToast({ title: '这些词已在生词本中', icon: 'none' });
    }
  };

  const cloudContainerMode = canUseCloudContainer();
  const serviceHost = cloudContainerMode
    ? `云托管 ${OCR_CLOUD_SERVICE}`
    : '云托管服务未配置';

  return (
    <View className={styles.page}>
      <View className={styles.masthead}>
        <Text className={styles.brand}>识词</Text>
        <View className={styles.mastRule} />
        <Text className={styles.mastLabel}>Scan</Text>
      </View>

      <View className={styles.head}>
        <Text className={styles.title}>拍照识词</Text>
        <Text className={styles.subtitle}>上传手写单词本照片，识别英文单词并整理成生词卡</Text>
      </View>

      <View className={styles.serviceLine}>
        <View
          className={classnames(
            styles.serviceDot,
            serviceOnline === true
              ? styles.serviceDotOn
              : serviceOnline === false
                ? styles.serviceDotOff
                : styles.serviceDotIdle,
          )}
        />
        <Text className={styles.serviceText}>
          {serviceOnline === true
            ? `识别服务在线 · ${serviceHost}`
            : serviceOnline === false
              ? `识别服务未连接 · ${serviceHost}`
              : '正在检查识别服务…'}
        </Text>
      </View>

      <View className={styles.layoutBlock}>
        <View className={styles.layoutHead}>
          <Text className={styles.layoutLabel}>版面模式</Text>
          <Text className={styles.layoutHint}>
            {layout === 'wordbook'
              ? '适合行首写英文、右侧写中文释义的单词本'
              : '适合普通单词表，每行可识别多个词'}
          </Text>
        </View>
        <View className={styles.segment}>
          {LAYOUTS.map((item) => (
            <View
              key={item.value}
              className={classnames(
                styles.segmentItem,
                layout === item.value && styles.segmentActive,
              )}
              onClick={() => changeLayout(item.value)}
            >
              <Text
                className={classnames(
                  styles.segmentText,
                  layout === item.value && styles.segmentTextActive,
                )}
              >
                {item.label}
              </Text>
            </View>
          ))}
        </View>
      </View>

      {!imagePath ? (
        <View className={styles.uploadCard}>
          <Text className={styles.uploadTitle}>上传单词本照片</Text>
          <Text className={styles.uploadHint}>
            一页约 25–27 行；行首写英文单词或词组，右侧写中文释义。横线本、蓝黑笔都可以，尽量拍正、拍清晰。
          </Text>
          <View className={styles.uploadActions}>
            <View
              className={classnames(styles.primaryBtn, recognizing && styles.btnDisabled)}
              onClick={() => pickImage('camera')}
            >
              <Text className={styles.primaryBtnText}>拍照</Text>
            </View>
            <View
              className={classnames(styles.ghostBtn, recognizing && styles.btnDisabled)}
              onClick={() => pickImage('album')}
            >
              <Text className={styles.ghostBtnText}>从相册选</Text>
            </View>
          </View>
          <Text className={styles.uploadFoot}>
            中文释义与中文手写暂不识别；人名、专有名词等识别结果可手动修改。
          </Text>
        </View>
      ) : (
        <View className={styles.previewBlock}>
          <View className={styles.previewHead}>
            <Text className={styles.previewLabel}>已选照片</Text>
            <Text
              className={classnames(styles.previewChange, recognizing && styles.btnDisabled)}
              onClick={() => pickImage('album')}
            >
              换一张
            </Text>
          </View>
          <View className={styles.previewFrame}>
            <Image className={styles.previewImage} src={imagePath} mode="aspectFit" />
          </View>
          <View className={styles.recognizeRow}>
            <View
              className={classnames(styles.ghostBtn, recognizing && styles.btnDisabled)}
              onClick={() => pickImage('camera')}
            >
              <Text className={styles.ghostBtnText}>重拍</Text>
            </View>
            <View
              className={classnames(
                styles.primaryBtn,
                styles.recognizeBtn,
                recognizing && styles.btnDisabled,
              )}
              onClick={handleRecognize}
            >
              <Text className={styles.primaryBtnText}>{recognizing ? '识别中…' : '开始识别'}</Text>
            </View>
          </View>
        </View>
      )}

      {recognizing && (
        <View className={styles.loadingCard}>
          <Text className={styles.loadingTitle}>正在切分与识别…</Text>
          <Text className={styles.loadingText}>
            自动找行、切词并逐词识别，单页通常需要几秒，请稍候。
          </Text>
        </View>
      )}

      {error && !recognizing && (
        <View className={styles.errorBox}>
          <Text className={styles.errorText}>{error}</Text>
        </View>
      )}

      {results.length > 0 && (
        <View className={styles.results}>
          <View className={styles.resultsHead}>
            <Text className={styles.resultsTitle}>{hasOcrResult ? '识别结果' : '待保存单词'}</Text>
            <Text className={styles.resultsMeta}>{results.length} WORDS</Text>
          </View>
          <Text className={styles.resultsHint}>
            点候选词替换，或直接在输入框里修改；识别错的可以点 × 移除。
          </Text>
          {filteredCount > 0 && (
            <Text className={styles.filteredNote}>
              已自动略去 {filteredCount} 个疑似无效词，没识别上的可在下方手动添加。
            </Text>
          )}

          {savedCount > 0 && (
            <View className={styles.savedNote}>
              <Text className={styles.savedNoteText}>已保存 {savedCount} 张生词卡</Text>
              <Text className={styles.savedNoteLink} onClick={goNotebook}>
                查看生词本 ›
              </Text>
            </View>
          )}

          {results.map((item, index) => {
            const text = item.text.trim();
            const lower = text.toLowerCase();
            const isPhrase = /\s/.test(text);
            const entry = text && !isPhrase ? libraryMap.get(lower) : undefined;
            const core = entry ? getCoreChunk(entry) : undefined;
            const lowConfidence = item.confidence < 0.6;
            const confPercent = Math.round(item.confidence * 100);

            const chips: CandidateChip[] = [];
            if (item.textRaw && item.textRaw !== item.text) {
              chips.push({ label: `原识别 ${item.textRaw}`, value: item.textRaw, raw: true });
            }
            item.candidates.forEach((cand) => {
              if (!cand.word) {
                return;
              }
              if (cand.word.toLowerCase() === lower) {
                return;
              }
              if (chips.some((chip) => chip.value.toLowerCase() === cand.word.toLowerCase())) {
                return;
              }
              chips.push({ label: cand.word, value: cand.word });
            });
            const showChips = chips.length > 0 && (item.corrected || lowConfidence || !entry);

            return (
              <View key={item.key} className={styles.resultItem}>
                <View className={styles.resultTop}>
                  <Text className={styles.resultIndex}>{String(index + 1).padStart(2, '0')}</Text>
                  <Input
                    className={styles.wordInput}
                    value={item.text}
                    maxlength={60}
                    placeholder="输入单词或词组"
                    placeholderClass={styles.inputPlaceholder}
                    onInput={(event) => updateText(item.key, event.detail.value)}
                    onBlur={() => handleWordBlur(item.key, item.text)}
                  />
                  <Text
                    className={classnames(
                      styles.confTag,
                      !item.manual && lowConfidence && styles.confLow,
                    )}
                  >
                    {item.manual ? '手动' : `置信 ${confPercent}%`}
                  </Text>
                  <View className={styles.removeBtn} onClick={() => removeResult(item.key)}>
                    <Text className={styles.removeIcon}>×</Text>
                  </View>
                </View>

                <View className={styles.resultMeta}>
                  {!text ? (
                    <Text className={styles.metaMuted}>空内容不会保存</Text>
                  ) : entry ? (
                    <>
                      <Text className={styles.tagLib}>词库已收录</Text>
                      {core && (
                        <Text className={styles.metaText}>
                          {core.chunk} · {core.cn}
                        </Text>
                      )}
                    </>
                  ) : item.valid === false ? (
                    <>
                      <Text className={styles.tagWarn}>疑似拼写错误</Text>
                      <Text className={styles.metaText}>
                        英文词典里没有找到这个词，请检查拼写或点候选切换
                      </Text>
                    </>
                  ) : (
                    <>
                      <Text className={styles.tagOut}>
                        {isPhrase ? '词组卡片' : item.valid ? '真实单词 · 词库未收录' : '词库未收录'}
                      </Text>
                      {item.phonetic && (
                        <Text className={styles.metaCorrected}>/{item.phonetic}/</Text>
                      )}
                      {item.translation ? (
                        <Text className={styles.metaText}>释义：{item.translation}</Text>
                      ) : (
                        <Text className={styles.metaText}>
                          {isPhrase ? '保存为词组生词卡' : '保存为生词卡，可继续修改'}
                        </Text>
                      )}
                    </>
                  )}
                  {item.corrected && item.textRaw && item.text !== item.textRaw && (
                    <Text className={styles.metaCorrected}>已按词表纠正</Text>
                  )}
                </View>

                {showChips && (
                  <View className={styles.candidates}>
                    <Text className={styles.candLabel}>候选</Text>
                    {chips.map((chip) => (
                      <View
                        key={`${chip.value}-${chip.raw ? 'raw' : 'cand'}`}
                        className={classnames(styles.candChip, chip.raw && styles.candChipRaw)}
                        onClick={() => applyText(item.key, chip.value)}
                      >
                        <Text
                          className={classnames(styles.candText, chip.raw && styles.candRawText)}
                        >
                          {chip.label}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}

      <View className={styles.manualBlock}>
        <View className={styles.manualHead}>
          <Text className={styles.manualTitle}>手动添加</Text>
          <Text className={styles.manualHint}>没识别上的单词或词组，可以在这里补上</Text>
        </View>
        <View className={styles.manualRow}>
          <Input
            className={styles.manualInput}
            value={manualText}
            maxlength={60}
            placeholder="输入单词或词组"
            placeholderClass={styles.inputPlaceholder}
            confirmType="done"
            onInput={(event) => setManualText(event.detail.value)}
            onConfirm={handleManualAdd}
          />
          <View
            className={classnames(styles.manualBtn, recognizing && styles.btnDisabled)}
            onClick={handleManualAdd}
          >
            <Text className={styles.manualBtnText}>添加</Text>
          </View>
        </View>
      </View>

      {results.length > 0 && (
        <View className={styles.actionBar}>
          <View className={styles.actionInfo}>
            <Text className={styles.actionCount}>{validCount}</Text>
            <Text className={styles.actionHint}> 个词将存入生词本</Text>
          </View>
          <View
            className={classnames(styles.saveBtn, validCount === 0 && styles.saveBtnDisabled)}
            onClick={handleSave}
          >
            <Text className={styles.saveBtnText}>保存到生词本</Text>
          </View>
        </View>
      )}
    </View>
  );
};

export default ScanPage;
