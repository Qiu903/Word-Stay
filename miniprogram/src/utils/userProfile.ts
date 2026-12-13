import Taro from '@tarojs/taro';
import { cloudReady } from '@/config/cloud';
import { isCloudVerified } from '@/utils/cloudSync';
import { STORAGE_KEYS } from '@/utils/storage';

declare const wx: any;

export interface UserProfile {
  nickname: string;
  avatarFileId: string;
  updatedAt: number;
}

const COLLECTION = 'user_profile';
const EMPTY_PROFILE: UserProfile = { nickname: '', avatarFileId: '', updatedAt: 0 };

export function loadLocalProfile(): UserProfile {
  try {
    const raw = Taro.getStorageSync(STORAGE_KEYS.userProfile);
    if (!raw) {
      return EMPTY_PROFILE;
    }
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return { ...EMPTY_PROFILE, ...(parsed || {}) };
  } catch (error) {
    console.error('[Profile] 读取本地资料失败', error);
    return EMPTY_PROFILE;
  }
}

function saveLocalProfile(profile: UserProfile): void {
  try {
    Taro.setStorageSync(STORAGE_KEYS.userProfile, JSON.stringify(profile));
  } catch (error) {
    console.error('[Profile] 写入本地资料失败', error);
  }
}

function profileCollection() {
  return wx.cloud.database().collection(COLLECTION);
}

// 小程序天然免登录：查询条件为空时，受「仅创建者可读写」权限约束，只会返回自己的资料
export async function fetchCloudProfile(): Promise<UserProfile | null> {
  if (!cloudReady() || !isCloudVerified()) {
    return null;
  }
  try {
    const { data } = await profileCollection().limit(1).get();
    const doc = Array.isArray(data) ? data[0] : null;
    if (!doc) {
      return null;
    }
    return {
      nickname: typeof doc.nickname === 'string' ? doc.nickname : '',
      avatarFileId: typeof doc.avatarFileId === 'string' ? doc.avatarFileId : '',
      updatedAt: Number(doc.updatedAt) || 0,
    };
  } catch (error) {
    console.warn('[Profile] 读取云端资料失败', error);
    return null;
  }
}

// 本地优先、云端较新则覆盖：换手机后用云端资料恢复
export async function loadProfile(): Promise<UserProfile> {
  const local = loadLocalProfile();
  const cloud = await fetchCloudProfile();
  if (!cloud) {
    return local;
  }
  if (cloud.updatedAt >= local.updatedAt) {
    saveLocalProfile(cloud);
    return cloud;
  }
  return local;
}

export async function uploadAvatar(tempFilePath: string): Promise<string> {
  if (!cloudReady() || !isCloudVerified()) {
    throw new Error('云环境未就绪');
  }
  const extMatch = tempFilePath.match(/\.[a-zA-Z0-9]+$/);
  const ext = extMatch ? extMatch[0] : '.png';
  const cloudPath = `avatars/${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
  const res = await wx.cloud.uploadFile({ cloudPath, filePath: tempFilePath });
  return String(res.fileID || '');
}

export async function saveProfile(profile: UserProfile): Promise<UserProfile> {
  const next: UserProfile = { ...profile, updatedAt: Date.now() };
  saveLocalProfile(next);
  if (!cloudReady() || !isCloudVerified()) {
    return next;
  }
  try {
    const payload = {
      nickname: next.nickname,
      avatarFileId: next.avatarFileId,
      updatedAt: next.updatedAt,
    };
    const { data } = await profileCollection().limit(1).get();
    const doc = Array.isArray(data) ? data[0] : null;
    if (doc && doc._id) {
      await profileCollection().doc(doc._id).set({ data: payload });
    } else {
      await profileCollection().add({ data: payload });
    }
  } catch (error) {
    console.warn('[Profile] 云端保存失败，仅保留本地', error);
  }
  return next;
}

export async function deleteAccount(): Promise<Record<string, number>> {
  if (!cloudReady() || !isCloudVerified()) {
    throw new Error('云环境未就绪');
  }
  const res = await wx.cloud.callFunction({ name: 'deleteAccount' });
  const result = (res && res.result) || {};
  if (!result.ok) {
    throw new Error(result.message || '注销失败');
  }
  return result.removed || {};
}
