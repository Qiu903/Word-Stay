import Taro from '@tarojs/taro';
import { cloudReady } from '@/config/cloud';
import { initCloudSync, isCloudVerified, resumeSync, suspendSync } from '@/utils/cloudSync';
import {
  STORAGE_KEYS,
  isAccountDeletionPending,
  setAccountDeletionPending,
} from '@/utils/storage';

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
// 每次写入本地资料都递增：较早发出的云端读取即使更晚返回，也不能覆盖较新的本地修改。
let profileStateRevision = 0;

// 资料写入串行化：并发保存/首次上传头像时，避免同时「查不到资料 → 各 add 一条」。
let profileWriteQueue: Promise<void> = Promise.resolve();

function withProfileWriteLock<T>(task: () => Promise<T>): Promise<T> {
  const run = profileWriteQueue.then(task, task);
  profileWriteQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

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
  profileStateRevision += 1;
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
  const startedAtRevision = profileStateRevision;
  const local = loadLocalProfile();
  const cloud = await fetchCloudProfile();
  // 等待云端时用户可能已经保存了新昵称/头像，或已发起注销读完了旧资料；
  // 这时只返回当前本地状态，绝不能用迟到的旧云数据覆盖。
  if (profileStateRevision !== startedAtRevision || isAccountDeletionPending()) {
    return loadLocalProfile();
  }
  if (!cloud) {
    return loadLocalProfile();
  }
  if (cloud.updatedAt >= local.updatedAt) {
    saveLocalProfile(cloud);
    return cloud;
  }
  return local;
}

async function ensureProfileDocIdUnlocked(): Promise<string> {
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

function ensureProfileDocId(): Promise<string> {
  return withProfileWriteLock(ensureProfileDocIdUnlocked);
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
  if (isAccountDeletionPending()) {
    throw new Error('注销处理中，暂时无法更换头像，请稍后重试');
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

async function saveProfileUnlocked(profile: UserProfile): Promise<UserProfile> {
  if (isAccountDeletionPending()) {
    throw new Error('注销处理中，暂时无法保存资料，请稍后重试');
  }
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

export function saveProfile(profile: UserProfile): Promise<UserProfile> {
  return withProfileWriteLock(() => saveProfileUnlocked(profile));
}

function pendingDeletionError(message: string, cause?: unknown): Error {
  const error: any = new Error(message);
  error.accountDeletionPending = true;
  if (cause) {
    error.cause = cause;
  }
  return error;
}

async function deleteAccountUnlocked(): Promise<Record<string, number>> {
  if (!cloudReady() || !isCloudVerified()) {
    throw new Error('云环境未就绪，请稍后重试');
  }
  // 必须在发出删除请求之前落盘：请求成功但响应丢失/进程被杀时，重启后仍知道
  // 「不能恢复同步」，并会先重试幂等的云端注销，避免旧本地把资料推回来。
  if (!setAccountDeletionPending(true)) {
    throw new Error('本机存储异常，暂时无法注销，请清理微信存储空间后重试');
  }
  // 先停掉同步定时器并等待进行中的一轮同步结束，再删云端数据，防止删完又被推回去
  await suspendSync();

  let res: any;
  try {
    res = await wx.cloud.callFunction({ name: 'deleteAccount' });
  } catch (error) {
    // 网络异常/超时时服务端可能已经删完：不能恢复同步，保留标记等待重试。
    throw pendingDeletionError('网络异常，注销结果待确认。云同步已暂停，请稍后重试注销。', error);
  }

  const result = (res && res.result) || {};
  if (!result.ok) {
    const message = result.message || '注销失败，请稍后重试';
    // 服务端明确返回失败：数据仍在，恢复同步。
    if (!setAccountDeletionPending(false)) {
      throw pendingDeletionError('注销未完成，且本机状态保存异常。请稍后重试注销。');
    }
    resumeSync();
    throw new Error(message);
  }

  // 云端已确认全部删除：先让所有在途的资料读取失效，再立即清空本地（不能延迟）。
  profileStateRevision += 1;
  profileDocId = '';
  try {
    Taro.clearStorageSync();
  } catch (error) {
    // 云端已经删了，本地还在：继续暂停同步，保留标记，重启或重试时幂等清理。
    setAccountDeletionPending(true);
    throw pendingDeletionError('云端数据已注销，但本机数据清理失败。云同步已暂停，请重试注销。', error);
  }
  setAccountDeletionPending(false);
  resumeSync();
  return result.removed || {};
}

export function deleteAccount(): Promise<Record<string, number>> {
  return withProfileWriteLock(async () => {
    if (isAccountDeletionPending() && cloudReady() && !isCloudVerified()) {
      // 上次请求结果未知（或本地清理失败）后重试：先恢复 wx.cloud 初始化，
      // initCloudSync 在 pending 为真时只初始化、不会开始同步。
      await initCloudSync();
    }
    return deleteAccountUnlocked();
  });
}
