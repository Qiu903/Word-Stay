// 注销账号：删除当前微信用户在该小程序下的全部云端数据
// 约定：只有数据库文档与本人头像全部确认删除后，才返回 ok: true。
// 任何一步失败都会返回 ok: false 与失败明细，前端不得清空本地数据，用户可安全重试（重复删除是幂等的）。
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

// 反馈集合也按 _openid 归当前用户所有，注销时一并删除（可能含用户主动填写的联系方式）；
// feedback_limits 是反馈云函数为每位用户保存的频控状态，同属账号数据，也必须一并删除
const COLLECTIONS = ['user_state', 'user_profile', 'word_feedback', 'app_feedback', 'feedback_limits']
// 新头像上传路径：avatars/<user_profile 文档 _id>/<时间>-<随机>.<ext>
// 只有路径属于本人资料文档的头像才允许删除，防止客户端把别人的 cloud:// fileID 写进自己的资料后借注销删除。
const AVATAR_DIR = 'avatars'

function isCollectionMissing(error) {
  const code = Number(error && (error.errCode !== undefined ? error.errCode : error.code))
  const message = String((error && (error.errMsg || error.message)) || '')
  return code === -502005 || /collection.+not.+exist/i.test(message) || message.indexOf('集合不存在') >= 0
}

function isOwnAvatarFile(fileId, docId) {
  if (typeof fileId !== 'string' || fileId.indexOf('cloud://') !== 0) {
    return false
  }
  // fileID 形如 cloud://<env>.<bucket>/avatars/<docId>/xxx.png，也兼容不带前导斜杠的路径形式
  const marker = `/${AVATAR_DIR}/${docId}/`
  return fileId.indexOf(marker) >= 0 && fileId.indexOf('..') < 0
}

async function deleteAvatars(db, OPENID) {
  const profileRes = await db.collection('user_profile').where({ _openid: OPENID }).get()
  const profiles = Array.isArray(profileRes.data) ? profileRes.data : []
  const deletable = []
  const skipped = []
  profiles.forEach((doc) => {
    const docId = doc && doc._id
    const fileId = doc && doc.avatarFileId
    if (typeof fileId !== 'string' || !fileId) {
      return
    }
    if (docId && isOwnAvatarFile(fileId, docId)) {
      if (deletable.indexOf(fileId) < 0) {
        deletable.push(fileId)
      }
    } else {
      skipped.push(fileId)
    }
  })
  const failed = []
  const deleted = []
  if (deletable.length) {
    const fileRes = await cloud.deleteFile({ fileList: deletable })
    const fileList = fileRes && Array.isArray(fileRes.fileList) ? fileRes.fileList : null
    if (fileList) {
      fileList.forEach((item) => {
        const fileId = item && item.fileID ? item.fileID : 'unknown'
        if (item && item.status !== undefined && Number(item.status) !== 0) {
          failed.push(fileId)
        } else {
          deleted.push(fileId)
        }
      })
    } else {
      // 旧版 SDK 可能不返回逐文件明细：请求成功即视为已删除
      deletable.forEach((fileId) => deleted.push(fileId))
    }
  }
  return { failed, deleted, skipped: skipped.length }
}

exports.main = async () => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) {
    return { ok: false, message: '无法识别用户身份，请稍后重试' }
  }

  const db = cloud.database()
  const removed = {}
  const failures = []
  let skippedAvatarFiles = 0

  // 1) 删除本人资料文档命名空间下的头像文件（失败的话数据库文档先不动，用户重试时还能找到 fileID）
  try {
    const avatarResult = await deleteAvatars(db, OPENID)
    skippedAvatarFiles = avatarResult.skipped
    if (avatarResult.failed.length) {
      failures.push({ collection: 'avatarFiles', message: `头像文件删除失败（${avatarResult.failed.length} 个）` })
    } else if (avatarResult.deleted.length) {
      // 已删掉的头像从资料里解绑，后续重试不会再次删除同一个文件
      try {
        await db.collection('user_profile').where({ _openid: OPENID }).update({ data: { avatarFileId: '' } })
      } catch (error) {
        console.warn('[deleteAccount] 解绑已删除头像失败', error)
      }
    }
  } catch (error) {
    console.error('[deleteAccount] 清理头像失败', error)
    failures.push({ collection: 'avatarFiles', message: '头像文件清理失败' })
  }

  if (failures.length) {
    // 头像没删掉时不删文档也不删账号其他数据：用户重试时还能从资料文档里取回头像 fileID
    return { ok: false, message: '云端数据未能全部删除，本地数据已保留，请稍后重试', removed: {}, failed: failures, skippedAvatarFiles }
  }

  // 2) 删除数据库文档，并逐个集合 count 复核
  for (const name of COLLECTIONS) {
    try {
      const res = await db.collection(name).where({ _openid: OPENID }).remove()
      removed[name] = (res && res.stats && res.stats.removed) || 0
    } catch (error) {
      if (isCollectionMissing(error)) {
        // 集合从未创建过，相当于没有数据
        removed[name] = 0
        continue
      }
      console.error('[deleteAccount] 删除集合失败', name, error)
      failures.push({ collection: name, message: '删除失败' })
      continue
    }
    try {
      const countRes = await db.collection(name).where({ _openid: OPENID }).count()
      const remaining = Number(countRes && countRes.total) || 0
      if (remaining > 0) {
        failures.push({ collection: name, message: `仍有 ${remaining} 条记录未删除` })
      }
    } catch (error) {
      console.error('[deleteAccount] 复核删除结果失败', name, error)
      failures.push({ collection: name, message: '无法确认数据已删除' })
    }
  }

  if (failures.length) {
    return { ok: false, message: '云端数据未能全部删除，本地数据已保留，请稍后重试', removed, failed: failures, skippedAvatarFiles }
  }

  return { ok: true, openidTail: OPENID.slice(-6), removed, skippedAvatarFiles }
}
