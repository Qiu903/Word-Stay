// 用户反馈统一写入入口：字段校验、限流、去重都必须在服务端完成，客户端守卫只用于即时提示。
// 部署：上传并部署本云函数；word_feedback / app_feedback 设为「仅创建者可读」，
// 禁止客户端直接写；新建 feedback_limits 集合保存每位用户的服务端频控状态。
const cloud = require('wx-server-sdk')
const crypto = require('crypto')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

const GUARD_COLLECTION = 'feedback_limits'
const COOLDOWN_MS = 30 * 1000
const DUPLICATE_WINDOW_MS = 24 * 60 * 60 * 1000
const MAX_GUARD_RECORDS = 50

const WORD_TYPES = {
  meaning: '释义有误',
  phonetic: '音标有误',
  example: '例句有误',
  chunk: '词块拆分有误',
  other: '其他问题',
}
const APP_TYPES = {
  suggestion: '功能建议',
  experience: '界面体验',
  issue: '使用问题',
  other: '其他',
}

function userError(message) {
  const error = new Error(message)
  error.userMessage = message
  return error
}

function cleanText(value, label, maxLength, required) {
  if (value === undefined || value === null) {
    value = ''
  }
  if (typeof value !== 'string') {
    throw userError(`${label}格式不正确`)
  }
  // 去掉不可见的控制字符；保留换行，因为补充说明允许多行。
  const text = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim()
  if (required && !text) {
    throw userError(`${label}不能为空`)
  }
  if (text.length > maxLength) {
    throw userError(`${label}不能超过 ${maxLength} 个字`)
  }
  return text
}

function assertType(value, allowed, label) {
  if (typeof value !== 'string' || !Object.prototype.hasOwnProperty.call(allowed, value)) {
    throw userError(`${label}不正确`)
  }
  return value
}

function fingerprint(parts) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(parts.map((part) => String(part).trim().toLowerCase())))
    .digest('hex')
}

function normalizeRecords(value) {
  if (!Array.isArray(value)) {
    return []
  }
  return value
    .filter(
      (item) =>
        item && typeof item.fp === 'string' && typeof item.at === 'number' && Number.isFinite(item.at),
    )
    .map((item) => ({ fp: item.fp, at: item.at }))
}

async function loadGuard(db, OPENID) {
  const res = await db.collection(GUARD_COLLECTION).where({ _id: OPENID }).limit(1).get()
  const doc = res && Array.isArray(res.data) && res.data.length ? res.data[0] : null
  if (!doc) {
    return null
  }
  return { lastAt: Number(doc.lastAt) || 0, records: normalizeRecords(doc.records) }
}

async function saveGuard(db, OPENID, state) {
  await db
    .collection(GUARD_COLLECTION)
    .doc(OPENID)
    .set({
      data: {
        _openid: OPENID,
        lastAt: state.lastAt,
        records: state.records,
        updatedAt: db.serverDate(),
      },
    })
}

async function rollbackGuard(db, OPENID, previous) {
  try {
    if (previous) {
      await saveGuard(db, OPENID, previous)
    } else {
      await db.collection(GUARD_COLLECTION).doc(OPENID).remove()
    }
  } catch (error) {
    console.error('[submitFeedback] 回滚频控状态失败', error)
  }
}

function rateLimitResult(guard, fingerprintValue, now) {
  if (guard && guard.lastAt && now - guard.lastAt < COOLDOWN_MS) {
    return {
      ok: false,
      code: 'COOLDOWN',
      message: `提交太频繁，请 ${Math.max(1, Math.ceil((COOLDOWN_MS - (now - guard.lastAt)) / 1000))} 秒后再试`,
    }
  }
  if (
    guard &&
    guard.records.some(
      (record) => record.fp === fingerprintValue && now - record.at < DUPLICATE_WINDOW_MS,
    )
  ) {
    return { ok: false, code: 'DUPLICATE', message: '这条反馈已经提交过，作者会尽快查看' }
  }
  return null
}

function validatePayload(event) {
  if (!event || typeof event !== 'object') {
    throw userError('请求格式不正确')
  }
  const kind = event.kind
  if (kind === 'word') {
    const word = cleanText(event.word, '单词', 80, true)
    const chunk = cleanText(event.chunk, '词块', 300, false)
    const cn = cleanText(event.cn, '释义', 500, false)
    const mode = cleanText(event.mode, '学习模式', 40, false)
    const type = assertType(event.type, WORD_TYPES, '问题类型')
    const content = cleanText(event.content, '补充说明', 200, false)
    const contact = cleanText(event.contact, '联系方式', 40, false)
    return {
      kind,
      collection: 'word_feedback',
      fp: fingerprint(['word', word, chunk, type, content]),
      data: {
        word,
        chunk,
        cn,
        key: `${word}::${chunk}`,
        type,
        typeLabel: WORD_TYPES[type],
        content,
        contact,
        mode,
        page: 'study',
      },
    }
  }
  if (kind === 'app') {
    const type = assertType(event.type, APP_TYPES, '反馈类型')
    const content = cleanText(event.content, '反馈内容', 500, true)
    const contact = cleanText(event.contact, '联系方式', 40, false)
    return {
      kind,
      collection: 'app_feedback',
      fp: fingerprint(['app', type, content]),
      data: {
        type,
        typeLabel: APP_TYPES[type],
        content,
        contact,
        page: 'mine',
      },
    }
  }
  throw userError('反馈类型不正确')
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  if (!OPENID) {
    return { ok: false, code: 'UNAUTHENTICATED', message: '无法识别用户身份，请稍后重试' }
  }
  let payload
  try {
    payload = validatePayload(event)
  } catch (error) {
    if (error && error.userMessage) {
      return { ok: false, code: 'INVALID', message: error.userMessage }
    }
    throw error
  }

  const db = cloud.database()
  let previous = null
  try {
    const current = await loadGuard(db, OPENID)
    previous = current
    const now = Date.now()
    const limited = rateLimitResult(current, payload.fp, now)
    if (limited) {
      return limited
    }
    const records = (current ? current.records : [])
      .filter((record) => now - record.at < DUPLICATE_WINDOW_MS)
      .slice(-(MAX_GUARD_RECORDS - 1))
    records.push({ fp: payload.fp, at: now })

    // 先占用本轮提交窗口，再写入反馈；写入失败会回滚，避免失败请求也消耗冷却时间。
    // 云数据库单文档写不是条件更新，极端并发下两个请求仍可能同时通过检查；
    // 客户端同步锁叠加服务端复核已能挡住常规连点与跨设备普通重试。
    await saveGuard(db, OPENID, { lastAt: now, records })
    try {
      const addRes = await db.collection(payload.collection).add({
        data: {
          ...payload.data,
          fingerprint: payload.fp,
          _openid: OPENID,
          createdAt: db.serverDate(),
        },
      })
      return { ok: true, id: addRes && addRes._id }
    } catch (error) {
      await rollbackGuard(db, OPENID, previous)
      throw error
    }
  } catch (error) {
    console.error('[submitFeedback] 提交失败', error)
    return { ok: false, code: 'SERVER_ERROR', message: '提交服务暂时不可用，请稍后重试' }
  }
}
