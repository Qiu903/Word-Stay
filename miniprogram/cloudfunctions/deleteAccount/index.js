// 注销账号：删除当前微信用户在该小程序下的全部云端数据
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const COLLECTIONS = ['user_state', 'user_profile']

exports.main = async () => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) {
    return { ok: false, message: '无法识别用户身份' }
  }

  const db = cloud.database()
  const removed = {}

  // 先清理头像文件，再删文档，避免留下孤儿文件
  try {
    const profileRes = await db.collection('user_profile').where({ _openid: OPENID }).get()
    const fileList = (profileRes.data || [])
      .map((doc) => doc.avatarFileId)
      .filter((id) => typeof id === 'string' && id.startsWith('cloud://'))
    if (fileList.length) {
      await cloud.deleteFile({ fileList })
    }
  } catch (error) {
    console.warn('[deleteAccount] 清理头像失败', error)
  }

  for (const name of COLLECTIONS) {
    try {
      const res = await db.collection(name).where({ _openid: OPENID }).remove()
      removed[name] = (res.stats && res.stats.removed) || 0
    } catch (error) {
      // 集合不存在或没有数据时按 0 处理，不阻断注销
      removed[name] = 0
    }
  }

  return { ok: true, openidTail: OPENID.slice(-6), removed }
}
