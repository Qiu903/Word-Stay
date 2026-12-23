import Taro from '@tarojs/taro';
import { cloudReady } from '@/config/cloud';
import { isCloudVerified } from '@/utils/cloudSync';

declare const wx: any;

// 作者反馈邮箱：云端提交失败时的兜底联系方式
export const AUTHOR_EMAIL = '1484052468@qq.com';

// 反馈统一走 submitFeedback 云函数：由服务端校验字段与频率，客户端不再直接写集合
const FEEDBACK_FUNCTION = 'submitFeedback';

export class FeedbackError extends Error {
  code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'FeedbackError';
    this.code = code;
  }
}

function readCloudFailure(result: any, fallback: string): never {
  const code = result && typeof result.code === 'string' ? result.code : 'FAILED';
  const message =
    result && typeof result.message === 'string' && result.message ? result.message : fallback;
  throw new FeedbackError(code, message);
}

// 词块纠错反馈集合：权限设为「仅创建者可读写」，小程序端可直接新增，
// 作者在云开发控制台 → 数据库 → word_feedback 查看全部反馈
export const FEEDBACK_COLLECTION = 'word_feedback';

// 体验反馈（整体使用体验）集合：权限同样设为「仅创建者可读写」
export const APP_FEEDBACK_COLLECTION = 'app_feedback';

export type FeedbackType = 'meaning' | 'phonetic' | 'example' | 'chunk' | 'other';

export interface FeedbackTypeOption {
  value: FeedbackType;
  label: string;
}

export const FEEDBACK_TYPES: FeedbackTypeOption[] = [
  { value: 'meaning', label: '释义有误' },
  { value: 'phonetic', label: '音标有误' },
  { value: 'example', label: '例句有误' },
  { value: 'chunk', label: '词块拆分有误' },
  { value: 'other', label: '其他问题' },
];

export interface FeedbackInput {
  word: string;
  chunk: string;
  cn: string;
  type: FeedbackType;
  content: string;
  contact: string;
  mode: string;
}

export function feedbackTypeLabel(type: FeedbackType): string {
  const found = FEEDBACK_TYPES.find((item) => item.value === type);
  return found ? found.label : '其他问题';
}

// 云端不可用时的兜底文案：用户复制后可直接发给作者
export function buildFeedbackText(input: FeedbackInput): string {
  const lines = [
    `单词：${input.word}`,
    `词块：${input.chunk || '（无）'}`,
    `释义：${input.cn || '（无）'}`,
    `问题类型：${feedbackTypeLabel(input.type)}`,
  ];
  const content = input.content.trim();
  if (content) {
    lines.push(`补充说明：${content}`);
  }
  const contact = input.contact.trim();
  if (contact) {
    lines.push(`联系方式：${contact}`);
  }
  return lines.join('\n');
}

// 云端不可用或写入失败时抛出错误，由页面提示重试并给出复制兜底。
// 仅提交用户可见的业务字段；_openid、指纹、服务端时间与频控状态由云函数生成。
export async function submitFeedback(input: FeedbackInput): Promise<void> {
  if (!cloudReady() || !isCloudVerified()) {
    throw new Error('cloud-unavailable');
  }
  const res = await wx.cloud.callFunction({
    name: FEEDBACK_FUNCTION,
    data: {
      kind: 'word',
      word: input.word,
      chunk: input.chunk,
      cn: input.cn,
      type: input.type,
      content: input.content,
      contact: input.contact,
      mode: input.mode,
    },
  });
  const result = res && res.result;
  if (!result || result.ok !== true) {
    readCloudFailure(result, '提交失败，请稍后重试');
  }
}

export type AppFeedbackType = 'suggestion' | 'experience' | 'issue' | 'other';

export interface AppFeedbackTypeOption {
  value: AppFeedbackType;
  label: string;
}

export const APP_FEEDBACK_TYPES: AppFeedbackTypeOption[] = [
  { value: 'suggestion', label: '功能建议' },
  { value: 'experience', label: '界面体验' },
  { value: 'issue', label: '使用问题' },
  { value: 'other', label: '其他' },
];

export interface AppFeedbackInput {
  type: AppFeedbackType;
  content: string;
  contact: string;
}

export function appFeedbackTypeLabel(type: AppFeedbackType): string {
  const found = APP_FEEDBACK_TYPES.find((item) => item.value === type);
  return found ? found.label : '其他';
}

export function buildAppFeedbackText(input: AppFeedbackInput): string {
  const lines = [
    `反馈类型：${appFeedbackTypeLabel(input.type)}`,
    `反馈内容：${input.content.trim() || '（无）'}`,
  ];
  const contact = input.contact.trim();
  if (contact) {
    lines.push(`联系方式：${contact}`);
  }
  return lines.join('\n');
}

// 体验反馈写入 app_feedback 集合，字段与词块纠错区分开
export async function submitAppFeedback(input: AppFeedbackInput): Promise<void> {
  if (!cloudReady() || !isCloudVerified()) {
    throw new Error('cloud-unavailable');
  }
  const res = await wx.cloud.callFunction({
    name: FEEDBACK_FUNCTION,
    data: {
      kind: 'app',
      type: input.type,
      content: input.content,
      contact: input.contact,
    },
  });
  const result = res && res.result;
  if (!result || result.ok !== true) {
    readCloudFailure(result, '提交失败，请稍后重试');
  }
}

// ---------- 客户端提交频控 ----------
// 集合权限只约束「谁能写」，挡不住同一用户反复提交；这里再加一层本地防刷：
// 1）两次成功提交至少间隔 30 秒；2）指纹相同（业务 + 目标 + 类型 + 说明内容）的反馈 24 小时内只提交一次
const GUARD_KEY = 'cizhuhui:mini:v1:feedbackGuard';
const COOLDOWN_MS = 30 * 1000;
const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_GUARD_RECORDS = 50;

interface GuardRecord {
  fp: string;
  at: number;
}

interface GuardState {
  lastAt: number;
  records: GuardRecord[];
}

function loadGuardState(): GuardState {
  try {
    const raw = Taro.getStorageSync(GUARD_KEY);
    if (!raw) {
      return { lastAt: 0, records: [] };
    }
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const records = Array.isArray(parsed?.records)
      ? (parsed.records as GuardRecord[]).filter(
          (item) => item && typeof item.fp === 'string' && Number.isFinite(Number(item.at)),
        )
      : [];
    return { lastAt: Number(parsed?.lastAt) || 0, records };
  } catch (error) {
    console.warn('[Feedback] 读取提交频控失败', error);
    return { lastAt: 0, records: [] };
  }
}

function saveGuardState(state: GuardState): boolean {
  try {
    Taro.setStorageSync(GUARD_KEY, JSON.stringify(state));
    return true;
  } catch (error) {
    console.warn('[Feedback] 写入提交频控失败', error);
    return false;
  }
}

export function feedbackFingerprint(parts: Array<string | number>): string {
  return parts.map((part) => String(part).trim().toLowerCase()).join('|');
}

export type FeedbackGuardResult =
  | { allowed: true }
  | { allowed: false; reason: 'cooldown'; waitSeconds: number }
  | { allowed: false; reason: 'duplicate' };

export interface FeedbackGuardTicket {
  fingerprint: string;
  at: number;
  previous: GuardState;
  persisted: boolean;
}

export function checkFeedbackGuard(fingerprint: string): FeedbackGuardResult {
  const now = Date.now();
  const state = loadGuardState();
  if (state.lastAt && now - state.lastAt < COOLDOWN_MS) {
    return {
      allowed: false,
      reason: 'cooldown',
      waitSeconds: Math.max(1, Math.ceil((COOLDOWN_MS - (now - state.lastAt)) / 1000)),
    };
  }
  const duplicated = state.records.some(
    (record) => record.fp === fingerprint && now - record.at < DUPLICATE_WINDOW_MS,
  );
  if (duplicated) {
    return { allowed: false, reason: 'duplicate' };
  }
  return { allowed: true };
}

export function markFeedbackSubmitted(fingerprint: string): void {
  const now = Date.now();
  const state = loadGuardState();
  const records = state.records
    .filter((record) => now - record.at < DUPLICATE_WINDOW_MS)
    .slice(-(MAX_GUARD_RECORDS - 1));
  records.push({ fp: fingerprint, at: now });
  saveGuardState({ lastAt: now, records });
}

// 提交前同步占用本地频控：检查 + 写入在同一次事件循环内完成，
// 防止连点或跨页面同时发起的提交都通过检查。提交失败用 rollbackFeedbackGuard 恢复。
export function reserveFeedbackGuard(
  fingerprint: string,
): { allowed: true; ticket: FeedbackGuardTicket } | Exclude<FeedbackGuardResult, { allowed: true }> {
  const checked = checkFeedbackGuard(fingerprint);
  if (!checked.allowed) {
    return checked;
  }
  const state = loadGuardState();
  const now = Date.now();
  const previous: GuardState = {
    lastAt: state.lastAt,
    records: state.records.map((record) => ({ ...record })),
  };
  const records = state.records
    .filter((record) => now - record.at < DUPLICATE_WINDOW_MS)
    .slice(-(MAX_GUARD_RECORDS - 1));
  records.push({ fp: fingerprint, at: now });
  const persisted = saveGuardState({ lastAt: now, records });
  return {
    allowed: true,
    ticket: { fingerprint, at: now, previous, persisted },
  };
}

// 只有本次占用仍是当前频控状态时才回滚；若期间已有其他提交推进状态，不覆盖新记录。
export function rollbackFeedbackGuard(ticket: FeedbackGuardTicket): void {
  if (!ticket.persisted) {
    return;
  }
  const state = loadGuardState();
  const ownsCurrent =
    state.lastAt === ticket.at &&
    state.records.some((record) => record.fp === ticket.fingerprint && record.at === ticket.at);
  if (!ownsCurrent) {
    return;
  }
  saveGuardState(ticket.previous);
}

export function feedbackGuardMessage(
  result: Exclude<FeedbackGuardResult, { allowed: true }>,
): string {
  if (result.reason === 'cooldown') {
    return `提交太频繁，请 ${result.waitSeconds} 秒后再试`;
  }
  return '这条反馈已经提交过，作者会尽快查看';
}
