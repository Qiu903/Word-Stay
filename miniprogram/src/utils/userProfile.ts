import Taro from '@tarojs/taro';
import { cloudReady } from '@/config/cloud';
import { isCloudVerified, resumeSync, suspendSync } from '@/utils/cloudSync';
import { STORAGE_KEYS } from '@/utils/storage';

declare const wx: any;

export interface UserProfile {
  nickname: string;
  avatarFileId: string;
  updatedAt: number;
}

const COLLECTION = 'user_profile';
const AVATAR_DIR = 'avatars';
const EMPTY_PROFILE: UserProfile = { nickname: '', avatarFileId: '', updatedAt: 0 };

// 云端 user_profile 文档的 _id。头像对象路径用它做归属命名空间：
// avatars/<docId>/<时间>-<随机>.<ext>，注销时云函数只删这个命名空间里的文件。
let profileDocId = '';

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

function toProfile(doc: any): UserProfile {
  return {
    nickname: typeof doc.nickname === 'string' ? doc.nickname : '',
    avatarFileId: typeof doc.avatarFileId === 'string' ? doc.avatarFileId : '',
    updatedAt: Number(doc.updatedAt) || 0,
  };
}

interface CloudProfileDoc {
  docId: string;
  profile: UserProfile;
}

// 小程序天然免登录：查询条件为空时，受「仅创建者可读写」权限约束，只会返回自己的资料
async function fetchProfileDoc(): Promise<CloudProfileDoc | null> {
  if (!cloudReady() || !isCloudVerified()) {
    return null;
  }
  const { data } = await profileCollection().limit(1).get();
  const doc = Array.isArray(data) ? data[0] : null;
  if (!doc || !doc._id) {
    return null;
  }
  profileDocId = String(doc._id);
  return { docId: profileDocId, profile: toProfile(doc) };
}

export async function fetchCloudProfile(): Promise<UserProfile | null> {
  try {
    const found = await fetchProfileDoc();
    return found ? found.profile : null;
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

async function ensureProfileDocId(): Promise<string> {
  if (profileDocId) {
    return profileDocId;
  }
  const found = await fetchProfileDoc();
  if (found) {
    return found.docId;
  }
  const local = loadLocalProfile();
  const added = await profileCollection().add({
    data: { nickname: local.nickname || '', avatarFileId: '', updatedAt: 0 },
  });
  const id = String((added && added._id) || '');
  if (!id) {
    throw new Error('云端资料初始化失败，请稍后重试');
  }
  profileDocId = id;
  return id;
}

function isOwnAvatarFile(fileId: string, docId: string): boolean {
  if (typeof fileId !== 'string' || !docId || fileId.indexOf('cloud://') !== 0) {
    return false;
  }
  return fileId.indexOf(`/${AVATAR_DIR}/${docId}/`) >= 0 && fileId.indexOf('..') < 0;
}

async function removeOwnAvatarFile(fileId: string, docId: string): Promise<void> {
  if (!isOwnAvatarFile(fileId, docId)) {
    return;
  }
  try {
    await wx.cloud.deleteFile({ fileList: [fileId] });
  } catch (error) {
    console.warn('[Profile] 清理旧头像失败', error);
  }
}

// 头像上传到本人资料文档的命名空间下，云函数注销时会校验路径归属
export async function uploadAvatar(tempFilePath: string): Promise<string> {
  if (!cloudReady() || !isCloudVerified()) {
    throw new Error('云环境未就绪，请稍后重试');
  }
  const docId = await ensureProfileDocId();
  const extMatch = tempFilePath.match(/\.[a-zA-Z0-9]+$/);
  const ext = extMatch ? extMatch[0].toLowerCase() : '.png';
  const cloudPath = `${AVATAR_DIR}/${docId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
  const res = await wx.cloud.uploadFile({ cloudPath, filePath: tempFilePath });
  const fileId = String((res && res.fileID) || '');
  if (!fileId) {
    throw new Error('头像上传失败，请重试');
  }
  return fileId;
}

// 头像上传成功但资料保存失败时，调用方用它清掉刚上传的孤儿文件（尽力而为）
export async function discardUploadedAvatar(fileId: string): Promise<void> {
  if (!isOwnAvatarFile(fileId, profileDocId)) {
    return;
  }
  await removeOwnAvatarFile(fileId, profileDocId);
}

function conflictError(remote: UserProfile): Error {
  const error: any = new Error('云端资料已在其他设备更新，已为你载入最新内容，请确认后重试');
  error.remoteProfile = remote;
  return error;
}

function isRemoteNewer(remote: UserProfile, baseUpdatedAt: number): boolean {
  return remote.updatedAt > baseUpdatedAt;
}

export async function saveProfile(profile: UserProfile): Promise<UserProfile> {
  const baseUpdatedAt = Number(profile.updatedAt) || 0;
  const next: UserProfile = {
    ...profile,
    nickname: (profile.nickname || '').trim(),
    updatedAt: Math.max(Date.now(), baseUpdatedAt + 1),
  };
  if (!cloudReady() || !isCloudVerified()) {
    // 云不可用时仍保留本地资料，但不能假装已同步到云端
    saveLocalProfile(next);
    return next;
  }

  let found: CloudProfileDoc | null = null;
  try {
    found = await fetchProfileDoc();
  } catch (error) {
    console.error('[Profile] 读取云端资料失败', error);
    throw new Error('无法连接云端，请检查网络后重试');
  }
  if (found && isRemoteNewer(found.profile, baseUpdatedAt)) {
    saveLocalProfile(found.profile);
    throw conflictError(found.profile);
  }

  const payload = {
    nickname: next.nickname,
    avatarFileId: next.avatarFileId,
    updatedAt: next.updatedAt,
  };
  const collection = profileCollection();

  if (found) {
    let updated = 0;
    try {
      // 只有云端仍是刚读到的版本时才写入，避免覆盖其他设备同时提交的修改
      const res = await collection
        .where({ _id: found.docId, updatedAt: found.profile.updatedAt })
        .update({ data: payload });
      updated = Number(res && res.stats && res.stats.updated) || 0;
    } catch (error) {
      console.error('[Profile] 云端保存失败', error);
      throw new Error('保存失败，请检查网络后重试');
    }
    if (!updated) {
      let latest: CloudProfileDoc | null = null;
      try {
        latest = await fetchProfileDoc();
      } catch (error) {
        latest = null;
      }
      if (latest && isRemoteNewer(latest.profile, baseUpdatedAt)) {
        saveLocalProfile(latest.profile);
        throw conflictError(latest.profile);
      }
      throw new Error('云端资料刚刚发生变化，请重试');
    }
  } else {
    try {
      const added = await collection.add({ data: payload });
      const id = String((added && added._id) || '');
      if (id) {
        profileDocId = id;
      }
    } catch (error) {
      console.error('[Profile] 云端保存失败', error);
      throw new Error('保存失败，请检查网络后重试');
    }
  }

  // 云端确认写入后才更新本地，避免本地显示成功而云端没有
  saveLocalProfile(next);
  if (found && found.profile.avatarFileId && found.profile.avatarFileId !== next.avatarFileId) {
    // 旧头像清不掉不影响本次保存（最多留下一个孤儿文件）
    await removeOwnAvatarFile(found.profile.avatarFileId, found.docId);
  }
  return next;
}

export async function deleteAccount(): Promise<Record<string, number>> {
  if (!cloudReady() || !isCloudVerified()) {
    throw new Error('云环境未就绪，请稍后重试');
  }
  // 先停掉同步定时器并等待进行中的一轮同步结束，再删云端数据，防止删完又被推回去
  await suspendSync();
  try {
    const res = await wx.cloud.callFunction({ name: 'deleteAccount' });
    const result = (res && res.result) || {};
    if (!result.ok) {
      throw new Error(result.message || '注销失败，请稍后重试');
    }
    profileDocId = '';
    return result.removed || {};
  } catch (error) {
    // 没注销成功：恢复同步，本地数据原样保留
    resumeSync();
    throw error;
  }
}
