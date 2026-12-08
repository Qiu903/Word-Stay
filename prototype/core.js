/* 词住会 v3 · 词块优先的领域层
 * 只处理数据与规则，不碰 DOM。
 * 所有页面都通过 window.Core 读写，避免每页各写一套进度逻辑。
 */
(function () {
  "use strict";

  const SETTINGS_KEY = "cizhuhui_settings_v3";
  const LEGACY_SETTINGS_KEY = "cizhuhui_settings_v2";
  const PROGRESS_KEY = "cizhuhui_chunk_progress_v3";
  const LEGACY_PROGRESS_KEY = "cizhuhui_progress_v1";
  const LEGACY_QUEUE_KEY = "cizhuhui_queue_v1";
  const EVENTS_KEY = "cizhuhui_events_v3";
  const SESSION_KEY = "cizhuhui_session_v3";
  const WRITE_KEY = "cizhuhui_write_log_v3";
  const CONFUSE_KEY = "cizhuhui_confuse_log_v3";
  const DETECT_KEY = "cizhuhui_detect_last_v3";
  const LEGACY_LOG_KEY = "cizhuhui_log_v1";
  const STARTED_KEY = "cizhuhui_v3_started";

  // 进度缓存：localStorage 读取 + JSON.parse 开销大，页面内复用同一份对象
  let progressCache = null;
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("storage", function (event) {
      if (event.key === PROGRESS_KEY) progressCache = null;
    });
  }

  const DEFAULT_SETTINGS = {
    dailyNewChunks: 8,
    reviewCap: 20,
    sessionSize: 0,
    exampleCount: 1,
    autoSpeak: true,
    theme: "paper",
    exam: "kaoyan"
  };

  const EXAMS = window.CIZHUHUI_EXAMS || [];
  const WORDS = window.CIZHUHUI_WORDS || [];
  const EXAM_KEYS = EXAMS.map(function (exam) { return exam.key; });

  const FUNCTION_RULES = [
    { tag: "数据引用", re: /\b(rate|rates|proportion|number|figure|statistic|percent|percentage|increase|decrease|decline|amount|account for)\b/i },
    { tag: "表原因", re: /\b(attribute|stem from|give rise|result from|lead to|contribute to|cause|owing to)\b/i },
    { tag: "表条件", re: /\b(subject to|depend on|provided|unless|condition|conditional)\b/i },
    { tag: "让步对比", re: /\b(despite|although|while|whereas|admit|even if|rather than|contrast|compare)\b/i },
    { tag: "表结论", re: /\b(conclusion|therefore|thus|consequently|result in|in sum|ultimately)\b/i },
    { tag: "举例", re: /\b(example|instance|such as|case)\b/i },
    { tag: "观点建议", re: /\b(should|must|necessary|important|require|advocate|argue|propose)\b/i },
    { tag: "正式表达", re: /\b(oneself|itself|be subject|with abandon|in terms of|address oneself)\b/i }
  ];

  function read(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      /* 本地存储不可用时保持页面可运行 */
    }
  }

  function remove(key) {
    try { localStorage.removeItem(key); } catch (err) { /* ignore */ }
  }

  function todayKey(date) {
    const d = date || new Date();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + month + "-" + day;
  }

  function dateKeyOffset(offset) {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return todayKey(d);
  }

  function isoAfterMinutes(minutes) {
    return new Date(Date.now() + minutes * 60 * 1000).toISOString();
  }

  function isoAfterDays(days) {
    return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
  }

  function startOfDayIso(dateKey) {
    return new Date(dateKey + "T00:00:00").toISOString();
  }

  function inferTags(chunk) {
    const haystack = chunk.chunk + " " + chunk.cn;
    const tags = [];
    FUNCTION_RULES.forEach(function (rule) {
      if (rule.re.test(haystack)) tags.push(rule.tag);
    });
    if (!tags.length) tags.push("固定搭配");
    return tags.slice(0, 2);
  }

  function examLabel(key) {
    const exam = EXAMS.filter(function (item) { return item.key === key; })[0];
    return exam ? exam.label : key;
  }

  /* ---------------------------------------------------------------- 内容 */

  const CHUNKS = [];
  const CHUNK_MAP = {};
  const WORDS_BY_EXAM = {};

  WORDS.forEach(function (word) {
    if (!WORDS_BY_EXAM[word.exam]) WORDS_BY_EXAM[word.exam] = [];
    WORDS_BY_EXAM[word.exam].push(word);

    (word.chunks || []).forEach(function (chunk) {
      const id = word.key + "::" + chunk.chunk;
      const item = {
        id: id,
        exam: word.exam,
        examLabel: word.examLabel,
        headword: word.word,
        wordKey: word.key,
        text: chunk.chunk,
        cn: chunk.cn,
        core: Boolean(chunk.core),
        tier: chunk.core ? "core" : "extension",
        examples: chunk.examples || {},
        phonetic: word.phonetic || {},
        senses: word.senses || [],
        tags: inferTags(chunk)
      };
      CHUNKS.push(item);
      CHUNK_MAP[id] = item;
    });
  });

  function getExams() { return EXAMS.slice(); }

  /* 一次性迁移：旧本地记录里带 cet4/cet6 前缀的词块 ID，统一改成 kaoyan。 */
  const EXAM_SCOPE_KEY = "cizhuhui_exam_unified_v1";

  function normalizeExamKey(exam) {
    return exam === "cet4" || exam === "cet6" ? "kaoyan" : exam;
  }

  function normalizeChunkId(chunkId) {
    if (typeof chunkId !== "string" || CHUNK_MAP[chunkId]) return chunkId;
    const next = chunkId.replace(/^(cet4|cet6):/, "kaoyan:");
    return CHUNK_MAP[next] ? next : chunkId;
  }

  function repairExamScope() {
    try {
      if (localStorage.getItem(EXAM_SCOPE_KEY)) return;
    } catch (err) {
      return;
    }
    const progress = read(PROGRESS_KEY, null);
    if (progress && typeof progress === "object") {
      const next = {};
      Object.keys(progress).forEach(function (chunkId) {
        const target = normalizeChunkId(chunkId);
        if (!next[target]) next[target] = progress[chunkId];
      });
      write(PROGRESS_KEY, next);
    }
    const events = read(EVENTS_KEY, null);
    if (Array.isArray(events)) {
      write(EVENTS_KEY, events.map(function (event) {
        return Object.assign({}, event, {
          exam: normalizeExamKey(event.exam),
          chunkId: normalizeChunkId(event.chunkId)
        });
      }));
    }
    const session = read(SESSION_KEY, null);
    if (session && typeof session === "object") {
      session.exam = normalizeExamKey(session.exam);
      if (Array.isArray(session.items)) session.items = session.items.map(normalizeChunkId);
      write(SESSION_KEY, session);
    }
    const writing = read(WRITE_KEY, null);
    if (Array.isArray(writing)) {
      write(WRITE_KEY, writing.map(function (entry) {
        return Object.assign({}, entry, {
          exam: normalizeExamKey(entry.exam),
          chunkIds: Array.isArray(entry.chunkIds) ? entry.chunkIds.map(normalizeChunkId) : entry.chunkIds
        });
      }));
    }
    const confuse = read(CONFUSE_KEY, null);
    if (confuse && Array.isArray(confuse.answers)) {
      confuse.answers.forEach(function (entry) { entry.exam = normalizeExamKey(entry.exam); });
      write(CONFUSE_KEY, confuse);
    }
    write(EXAM_SCOPE_KEY, "1");
  }

  repairExamScope();

  // 词库只保留一个考试，不再做多考试的层级合并。
  function getWords(exam) {
    if (!exam) return WORDS.slice();
    return WORDS.filter(function (word) { return word.exam === exam; });
  }
  function getChunks(exam) {
    if (!exam) return CHUNKS.slice();
    return CHUNKS.filter(function (chunk) { return chunk.exam === exam; });
  }
  function getChunk(id) { return CHUNK_MAP[id] || null; }
  function getChunkForWord(exam, headword) {
    return CHUNKS.filter(function (chunk) {
      return chunk.exam === exam && chunk.headword === headword;
    });
  }
  function getWord(exam, headword) {
    return getWords(exam).filter(function (word) {
      return word.word === headword;
    })[0] || null;
  }
  function getFamily(chunkOrId) {
    const chunk = typeof chunkOrId === "string" ? getChunk(chunkOrId) : chunkOrId;
    if (!chunk) return [];
    return getChunkForWord(chunk.exam, chunk.headword);
  }
  function getExample(chunk) {
    const examples = chunk.examples || {};
    return examples.normal || examples.simple || examples.advanced || null;
  }

  const EXAMPLE_LEVELS = ["simple", "normal", "advanced"];

  // 按数量返回例句，固定按简单 → 正常 → 高级排序
  function getExamples(chunk, count) {
    if (!chunk || !chunk.examples) return [];
    const total = Math.max(1, Math.min(3, Math.round(Number(count) || 1)));
    return EXAMPLE_LEVELS
      .filter(function (level) { return chunk.examples[level]; })
      .slice(0, total)
      .map(function (level) { return { level: level, example: chunk.examples[level] }; });
  }

  /* ---------------------------------------------------------------- 设置 */

  function getSettings() {
    ensureReady();
    const stored = read(SETTINGS_KEY, {}) || {};
    const settings = Object.assign({}, DEFAULT_SETTINGS, stored);
    settings.dailyNewChunks = Math.max(1, Math.min(999, Math.round(Number(settings.dailyNewChunks) || DEFAULT_SETTINGS.dailyNewChunks)));
    settings.reviewCap = Math.max(1, Math.min(999, Math.round(Number(settings.reviewCap) || DEFAULT_SETTINGS.reviewCap)));
    // 0 表示跟随每日计划，不做单次数量限制
    settings.sessionSize = Math.max(0, Math.min(999, Math.round(Number(settings.sessionSize) || 0)));
    settings.exampleCount = Math.max(1, Math.min(3, Math.round(Number(settings.exampleCount) || 1)));
    if (EXAM_KEYS.length && EXAM_KEYS.indexOf(settings.exam) === -1) {
      settings.exam = EXAM_KEYS[0];
    }
    // 已移除的主题（如 peach）自动回退到暖纸，避免设置里出现无效值
    if (["paper", "mint", "sky", "lavender", "night"].indexOf(settings.theme) === -1) {
      settings.theme = "paper";
    }
    return settings;
  }

  function saveSettings(patch) {
    const next = Object.assign({}, getSettings(), patch || {});
    write(SETTINGS_KEY, next);
    return next;
  }

  /* ---------------------------------------------------------------- 迁移 */

  let readyState = false;

  function ensureReady() {
    if (readyState) return;
    readyState = true;
    try {
      if (localStorage.getItem(STARTED_KEY)) return;
    } catch (err) {
      return;
    }
    try { migrateSettings(); } catch (err) { /* 单条旧设置异常时继续用默认值 */ }
    try { migrateProgress(); } catch (err) { /* 单条旧进度异常时不阻断启动 */ }
    try { migrateQueue(); } catch (err) { /* 单条旧队列异常时不阻断启动 */ }
    try { localStorage.setItem(STARTED_KEY, todayKey()); } catch (err) { /* ignore */ }
  }

  function migrateSettings() {
    const legacy = read(LEGACY_SETTINGS_KEY, null);
    if (!legacy) return;
    const dailyGoal = Number(legacy.dailyGoal) || 10;
    const dailyNewChunks = dailyGoal >= 20 ? 12 : dailyGoal >= 15 ? 10 : dailyGoal >= 10 ? 8 : 6;
    write(SETTINGS_KEY, Object.assign({}, DEFAULT_SETTINGS, {
      dailyNewChunks: dailyNewChunks,
      autoSpeak: legacy.autoSpeak !== false,
      exam: EXAM_KEYS.indexOf(legacy.exam) >= 0 ? legacy.exam : DEFAULT_SETTINGS.exam
    }));
  }

  function migrateProgress() {
    const legacy = read(LEGACY_PROGRESS_KEY, null);
    if (!legacy) return;
    const progress = {};
    Object.keys(legacy).forEach(function (key) {
      const parts = key.split(":");
      const exam = parts[0];
      const headword = parts.slice(1).join(":");
      const family = getChunkForWord(exam, headword);
      if (!family.length) return;
      const core = family.filter(function (chunk) { return chunk.core; })[0] || family[0];
      const old = legacy[key] || {};
      const cost = Number(old.cost);
      const nextReview = old.nextReview ? new Date(old.nextReview) : new Date();
      const firstDate = old.firstDate || todayKey();
      const lastDate = old.lastDate || todayKey();
      const intervalDays = cost === 1 ? 3 : cost === 2 ? 1 : 0;
      progress[core.id] = {
        state: intervalDays >= 30 ? "mastered" : intervalDays > 0 ? "review" : "learning",
        dueAt: nextReview.toISOString(),
        intervalDays: intervalDays,
        reps: Number(old.reviews) || 1,
        lapses: cost === 0 ? 1 : 0,
        goodStreak: cost === 1 ? 1 : 0,
        firstAt: startOfDayIso(firstDate),
        lastAt: startOfDayIso(lastDate),
        lastRating: cost === 1 ? 3 : cost === 2 ? 2 : 1,
        source: "migrated"
      };
    });
    write(PROGRESS_KEY, progress);
  }

  function migrateQueue() {
    const legacy = read(LEGACY_QUEUE_KEY, null);
    if (!legacy) return;
    const progress = getProgress();
    Object.keys(legacy).forEach(function (key) {
      const parts = key.split(":");
      const exam = parts[0];
      const headword = parts.slice(1).join(":");
      const family = getChunkForWord(exam, headword);
      if (!family.length) return;
      const core = family.filter(function (chunk) { return chunk.core; })[0] || family[0];
      if (!progress[core.id]) {
        progress[core.id] = {
          state: "learning",
          dueAt: new Date().toISOString(),
          intervalDays: 0,
          reps: 0,
          lapses: 0,
          goodStreak: 0,
          firstAt: new Date().toISOString(),
          lastAt: new Date().toISOString(),
          lastRating: 1,
          source: "migrated"
        };
      } else {
        progress[core.id].dueAt = new Date().toISOString();
      }
    });
    write(PROGRESS_KEY, progress);
  }

  /* ---------------------------------------------------------------- 进度 */

  function getProgress() {
    ensureReady();
    if (!progressCache) progressCache = read(PROGRESS_KEY, {}) || {};
    return progressCache;
  }

  function saveProgress(progress) {
    progressCache = progress;
    write(PROGRESS_KEY, progress);
  }

  function getProgressFor(chunkOrId) {
    const id = typeof chunkOrId === "string" ? chunkOrId : chunkOrId.id;
    return getProgress()[id] || null;
  }

  function getStatus(chunkOrId) {
    const chunk = typeof chunkOrId === "string" ? getChunk(chunkOrId) : chunkOrId;
    if (!chunk) return "new";
    const item = getProgressFor(chunk);
    if (!item) return "new";
    if (item.state === "mastered") return "mastered";
    if (item.state === "learning") return "learning";
    return "review";
  }

  function getStatusLabel(status) {
    return {
      new: "未学",
      learning: "学习中",
      review: "复习中",
      mastered: "稳定"
    }[status] || "未学";
  }

  function getStatusClass(status) {
    return "badge badge-" + status;
  }

  function dueLabel(iso) {
    if (!iso) return "待安排";
    const diff = new Date(iso).getTime() - Date.now();
    if (diff <= 0) return "现在";
    if (diff < 60 * 60 * 1000) return Math.max(1, Math.round(diff / 60000)) + " 分钟后";
    if (diff < 24 * 60 * 60 * 1000) return Math.round(diff / 3600000) + " 小时后";
    return Math.round(diff / 86400000) + " 天后";
  }

  function nextIntervalLabel(state, rating) {
    if (rating === 1) return "10 分钟后";
    if (rating === 2) {
      if (!state || state === "new" || state === "learning") return "明天";
      return "约 " + Math.max(1, Math.round(state.intervalDays * 1.2)) + " 天后";
    }
    if (!state || state === "new" || state === "learning") return "3 天后";
    return "约 " + Math.min(90, Math.max(3, Math.round((state.intervalDays || 3) * 2.2))) + " 天后";
  }

  function rateChunk(chunkOrId, rating, mode, sourceOverride) {
    const chunk = typeof chunkOrId === "string" ? getChunk(chunkOrId) : chunkOrId;
    if (!chunk) return null;
    const progress = getProgress();
    const now = new Date();
    const previous = progress[chunk.id] || {
      state: "new",
      intervalDays: 0,
      reps: 0,
      lapses: 0,
      goodStreak: 0,
      firstAt: now.toISOString(),
      lastAt: now.toISOString(),
      lastRating: 0,
      source: "study"
    };
    const wasNew = !progress[chunk.id];
    const item = Object.assign({}, previous);
    // source 记录首次进入学习库的来源；后续检测/辨析不覆盖，避免“今日新学”统计回退
    item.source = wasNew ? (sourceOverride || "study") : (previous.source || "study");

    item.reps = (previous.reps || 0) + 1;
    item.lastAt = now.toISOString();
    item.lastRating = rating;

    if (rating === 1) {
      item.state = "learning";
      item.intervalDays = 0;
      item.lapses = (previous.lapses || 0) + 1;
      item.goodStreak = 0;
      item.dueAt = isoAfterMinutes(10);
    } else if (rating === 2) {
      item.intervalDays = previous.state === "new" || previous.state === "learning"
        ? 1
        : Math.max(1, Math.round((previous.intervalDays || 1) * 1.2));
      item.state = "review";
      item.goodStreak = 0;
      item.dueAt = isoAfterDays(item.intervalDays);
    } else {
      item.intervalDays = previous.state === "new" || previous.state === "learning"
        ? 3
        : Math.min(90, Math.max(3, Math.round((previous.intervalDays || 3) * 2.2)));
      item.goodStreak = (previous.goodStreak || 0) + 1;
      item.state = item.intervalDays >= 30 && item.goodStreak >= 3 ? "mastered" : "review";
      item.dueAt = isoAfterDays(item.intervalDays);
    }

    item.firstAt = previous.firstAt || now.toISOString();
    progress[chunk.id] = item;
    saveProgress(progress);
    addEvent({
      type: "rate",
      chunkId: chunk.id,
      exam: chunk.exam,
      rating: rating,
      mode: mode || "study"
    });
    return {
      progress: item,
      wasNew: wasNew,
      dueLabel: dueLabel(item.dueAt)
    };
  }

  function markDue(chunkOrId, reason) {
    const chunk = typeof chunkOrId === "string" ? getChunk(chunkOrId) : chunkOrId;
    if (!chunk) return;
    const progress = getProgress();
    const now = new Date().toISOString();
    const item = progress[chunk.id] || {
      state: "learning",
      intervalDays: 0,
      reps: 0,
      lapses: 0,
      goodStreak: 0,
      firstAt: now,
      lastAt: now,
      lastRating: 1,
      source: reason || "manual"
    };
    item.dueAt = now;
    item.state = item.state === "mastered" ? "review" : item.state || "learning";
    progress[chunk.id] = item;
    saveProgress(progress);
    addEvent({ type: "due", chunkId: chunk.id, exam: chunk.exam, reason: reason || "manual" });
  }

  /* ---------------------------------------------------------------- 事件 */

  function getEvents() {
    ensureReady();
    return read(EVENTS_KEY, []) || [];
  }

  function addEvent(event) {
    const events = getEvents();
    events.push(Object.assign({
      id: "e" + Date.now() + Math.random().toString(36).slice(2, 6),
      at: new Date().toISOString()
    }, event));
    write(EVENTS_KEY, events.slice(-5000));
  }

  function getTodayEvents(exam) {
    const today = todayKey();
    return getEvents().filter(function (event) {
      if (!event.at || todayKey(new Date(event.at)) !== today) return false;
      if (exam && event.exam && event.exam !== exam) return false;
      return true;
    });
  }

  function countTodayNew(exam) {
    const progress = getProgress();
    const today = todayKey();
    return getChunks(exam).filter(function (chunk) {
      const item = progress[chunk.id];
      if (!item || !item.firstAt) return false;
      // 摸底/辨析里第一次遇到的词块不算“今日新学”，它们只是被排进了复习
      if (item.source === "detect" || item.source === "confuse") return false;
      return todayKey(new Date(item.firstAt)) === today;
    }).length;
  }

  function countTodayReview(exam) {
    const progress = getProgress();
    const today = todayKey();
    return getChunks(exam).filter(function (chunk) {
      const item = progress[chunk.id];
      return item && item.lastAt && todayKey(new Date(item.lastAt)) === today &&
        item.firstAt && todayKey(new Date(item.firstAt)) !== today;
    }).length;
  }

  /* ---------------------------------------------------------------- 计划与队列 */

  function getDueChunks(exam) {
    const progress = getProgress();
    const now = Date.now();
    return getChunks(exam).filter(function (chunk) {
      const item = progress[chunk.id];
      return item && item.dueAt && new Date(item.dueAt).getTime() <= now;
    }).sort(function (a, b) {
      const pa = progress[a.id] || {};
      const pb = progress[b.id] || {};
      const overdueA = now - new Date(pa.dueAt || now).getTime();
      const overdueB = now - new Date(pb.dueAt || now).getTime();
      if (overdueB !== overdueA) return overdueB - overdueA;
      return (pb.lapses || 0) - (pa.lapses || 0);
    });
  }

  function getNewChunks(exam) {
    const progress = getProgress();
    return getChunks(exam).filter(function (chunk) { return !progress[chunk.id]; });
  }

  function getLearnedChunks(exam) {
    const progress = getProgress();
    return getChunks(exam).filter(function (chunk) { return Boolean(progress[chunk.id]); });
  }

  function getTodayPlan(exam) {
    const settings = getSettings();
    const todayNew = countTodayNew(exam);
    const remaining = Math.max(0, settings.dailyNewChunks - todayNew);
    const due = getDueChunks(exam);
    // 单次词块数量优先于每日复习上限；未设置时保持原有计划逻辑
    const sessionSize = settings.sessionSize > 0 ? settings.sessionSize : 0;
    const reviewLimit = sessionSize || settings.reviewCap;
    const newLimit = sessionSize ? Math.min(remaining, sessionSize) : remaining;
    const newChunks = getNewChunks(exam).slice(0, newLimit);
    return {
      exam: exam,
      dueCount: due.length,
      reviewCount: Math.min(due.length, reviewLimit),
      reviewLimit: reviewLimit,
      review: due.slice(0, reviewLimit),
      todayNew: todayNew,
      newTarget: settings.dailyNewChunks,
      newRemaining: remaining,
      newCount: newChunks.length,
      newChunks: newChunks,
      learnedCount: getLearnedChunks(exam).length,
      completed: due.length === 0 && remaining === 0
    };
  }

  function getSession() {
    ensureReady();
    return read(SESSION_KEY, null);
  }

  function saveSession(session) {
    write(SESSION_KEY, session);
  }

  function clearSession() {
    remove(SESSION_KEY);
  }

  function startSession(exam, mode, options) {
    const opts = options || {};
    const settings = getSettings();
    const plan = getTodayPlan(exam);
    let items = [];
    let ahead = false;

    if (opts.chunkId) {
      items = [opts.chunkId];
    } else if (mode === "review") {
      items = plan.review.map(function (chunk) { return chunk.id; });
      if (!items.length && opts.ahead) {
        items = getLearnedChunks(exam)
          .sort(function (a, b) {
            const pa = getProgressFor(a) || {};
            const pb = getProgressFor(b) || {};
            return new Date(pa.lastAt || 0) - new Date(pb.lastAt || 0);
          })
          .slice(0, settings.sessionSize > 0 ? settings.sessionSize : settings.reviewCap)
          .map(function (chunk) { return chunk.id; });
        ahead = items.length > 0;
      }
    } else {
      items = plan.newChunks.map(function (chunk) { return chunk.id; });
    }

    const session = {
      id: "s" + Date.now(),
      date: todayKey(),
      exam: exam,
      mode: mode,
      items: items,
      index: 0,
      ratings: {},
      repeats: {},
      ahead: ahead,
      createdAt: new Date().toISOString()
    };
    saveSession(session);
    return session;
  }

  function getOrCreateSession(exam, mode, options) {
    const opts = options || {};
    const existing = getSession();
    const today = todayKey();
    if (existing && !opts.force && existing.date === today && existing.exam === exam &&
      existing.mode === mode && !opts.chunkId && existing.index < existing.items.length) {
      return existing;
    }
    return startSession(exam, mode, opts);
  }

  function currentSessionChunk(session) {
    if (!session || !session.items) return null;
    return getChunk(session.items[session.index]) || null;
  }

  function rateSession(session, rating) {
    if (!session) return null;
    const chunk = currentSessionChunk(session);
    if (!chunk) return null;
    const result = rateChunk(chunk, rating, session.mode);
    session.ratings[chunk.id] = { rating: rating, at: new Date().toISOString(), dueLabel: result.dueLabel };
    if (rating === 1) {
      const repeats = session.repeats[chunk.id] || 0;
      if (repeats < 2) {
        session.items.push(chunk.id);
        session.repeats[chunk.id] = repeats + 1;
      }
    }
    session.index += 1;
    saveSession(session);
    return {
      chunk: chunk,
      dueLabel: result.dueLabel,
      done: session.index >= session.items.length
    };
  }

  function sessionBack(session) {
    if (!session || session.index <= 0) return session;
    session.index -= 1;
    saveSession(session);
    return session;
  }

  function getSessionSummary(session) {
    if (!session) return { familiar: 0, fuzzy: 0, forgot: 0, total: 0 };
    const seen = {};
    Object.keys(session.ratings || {}).forEach(function (id) {
      seen[id] = session.ratings[id];
    });
    const values = Object.keys(seen).map(function (id) { return seen[id].rating; });
    return {
      familiar: values.filter(function (rating) { return rating === 3; }).length,
      fuzzy: values.filter(function (rating) { return rating === 2; }).length,
      forgot: values.filter(function (rating) { return rating === 1; }).length,
      total: values.length
    };
  }

  /* ---------------------------------------------------------------- 写作 / 混淆 / 检测 */

  function getWritingLog() {
    ensureReady();
    return read(WRITE_KEY, []) || [];
  }

  function logWriting(entry) {
    const log = getWritingLog();
    log.push(Object.assign({
      id: "w" + Date.now(),
      at: new Date().toISOString(),
      date: todayKey()
    }, entry));
    write(WRITE_KEY, log.slice(-300));
    addEvent({ type: "write", exam: entry.exam, chunkIds: entry.chunkIds || [], score: entry.score || 0 });
  }

  function getWritingSummary(exam) {
    let log = getWritingLog();
    if (exam) log = log.filter(function (item) { return !item.exam || item.exam === exam; });
    const today = todayKey();
    const todayItems = log.filter(function (item) { return item.date === today; });
    const days = [];
    for (let offset = 6; offset >= 0; offset--) {
      const key = dateKeyOffset(-offset);
      days.push({
        key: key,
        label: String(new Date(key + "T00:00:00").getMonth() + 1) + "/" + String(new Date(key + "T00:00:00").getDate()),
        count: log.filter(function (item) { return item.date === key; }).length
      });
    }
    const totalScore = log.reduce(function (sum, item) { return sum + (item.score || 0); }, 0);
    return {
      today: todayItems.length,
      total: log.length,
      avgScore: log.length ? Math.round(totalScore / log.length) : 0,
      days: days,
      log: log
    };
  }

  function getConfuseLog() {
    ensureReady();
    return read(CONFUSE_KEY, { answers: [] }) || { answers: [] };
  }

  function logConfuse(entry) {
    const log = getConfuseLog();
    log.answers = log.answers || [];
    log.answers.push(Object.assign({
      id: "c" + Date.now(),
      at: new Date().toISOString(),
      date: todayKey()
    }, entry));
    log.answers = log.answers.slice(-500);
    write(CONFUSE_KEY, log);
    addEvent({ type: "confuse", exam: entry.exam, pairId: entry.pairId, correct: Boolean(entry.correct) });
  }

  function getConfuseSummary(exam) {
    const log = getConfuseLog();
    let answers = log.answers || [];
    if (exam) answers = answers.filter(function (item) { return !item.exam || item.exam === exam; });
    const today = todayKey();
    const todayAnswers = answers.filter(function (item) { return item.date === today; });
    const correct = todayAnswers.filter(function (item) { return item.correct; }).length;
    return {
      today: todayAnswers.length,
      total: answers.length,
      correct: correct,
      accuracy: todayAnswers.length ? Math.round((correct / todayAnswers.length) * 100) : 0
    };
  }

  function saveDetectResult(result) {
    write(DETECT_KEY, Object.assign({ date: todayKey() }, result));
  }

  function getLastDetect() {
    ensureReady();
    return read(DETECT_KEY, null);
  }

  /* ---------------------------------------------------------------- 混淆词对 */

  const CROSS_PAIRS = [
    ["adopt", "adapt"],
    ["affect", "exert"],
    ["assert", "assess"],
    ["comply", "apply"],
    ["eliminate", "alleviate"],
    ["confront", "contradict"],
    ["dispose", "impose"],
    ["attribute", "contribute"],
    ["compensate", "accommodate"],
    ["deteriorate", "deprive"],
    ["appreciate", "anticipate"],
    ["aspire", "abide"],
    ["affirm", "avail"],
    ["attain", "ascertain"]
  ];

  function blankSentence(sentence, surface) {
    if (!sentence) return "";
    if (!surface) return sentence;
    const at = sentence.toLowerCase().indexOf(surface.toLowerCase());
    if (at < 0) return "";
    return sentence.slice(0, at) + "______" + sentence.slice(at + surface.length);
  }

  function makePair(a, b) {
    const example = getExample(a);
    if (!example) return null;
    const question = blankSentence(example.sentence, example.chunkSurface || a.text);
    if (!question) return null;
    return {
      id: a.id + "|" + b.id,
      a: a,
      b: b,
      question: question,
      translation: example.translation,
      options: [a.text, b.text],
      answer: a.text,
      answerId: a.id,
      note: a.text + " = " + a.cn + "；" + b.text + " = " + b.cn +
        (a.headword === b.headword ? "。同一个词的不同词块，注意义项和搭配。" : "。两个词常被混淆。")
    };
  }

  function getConfusionPairs(exam) {
    const chunks = getChunks(exam);
    const byWord = {};
    chunks.forEach(function (chunk) {
      if (!byWord[chunk.headword]) byWord[chunk.headword] = [];
      byWord[chunk.headword].push(chunk);
    });

    const pairs = [];
    const seen = {};
    function push(pair) {
      if (!pair || seen[pair.id]) return;
      seen[pair.id] = true;
      pairs.push(pair);
    }

    Object.keys(byWord).forEach(function (headword) {
      const list = byWord[headword];
      if (list.length < 2) return;
      const core = list.filter(function (chunk) { return chunk.core; })[0] || list[0];
      list.forEach(function (chunk) {
        if (chunk.id === core.id) return;
        push(makePair(core, chunk));
        push(makePair(chunk, core));
      });
    });

    CROSS_PAIRS.forEach(function (pair) {
      const listA = byWord[pair[0]];
      const listB = byWord[pair[1]];
      if (!listA || !listB) return;
      const a = listA.filter(function (chunk) { return chunk.core; })[0] || listA[0];
      const b = listB.filter(function (chunk) { return chunk.core; })[0] || listB[0];
      push(makePair(a, b));
      push(makePair(b, a));
    });

    return pairs;
  }

  /* ---------------------------------------------------------------- 写作目标与检查 */

  function getWritingTargets(exam, count) {
    const targetCount = count || 3;
    const today = todayKey();
    const ratedToday = getChunks(exam).filter(function (chunk) {
      const item = getProgressFor(chunk);
      return item && item.lastAt && todayKey(new Date(item.lastAt)) === today;
    });
    const learned = getChunks(exam).filter(function (chunk) {
      return Boolean(getProgressFor(chunk));
    });
    const newOnes = getNewChunks(exam);
    const recentUsed = {};
    getWritingLog().slice(-2).forEach(function (entry) {
      (entry.chunkIds || []).forEach(function (id) { recentUsed[id] = true; });
    });

    const candidates = [];
    function add(list) {
      list.forEach(function (chunk) {
        if (!candidates.some(function (item) { return item.id === chunk.id; })) candidates.push(chunk);
      });
    }
    // 优先今天动过的词块，再补已学，最后才用新词块
    add(ratedToday);
    add(learned);
    add(newOnes);

    // 最近写过的先往后排，保证“换一组”真的能换
    const fresh = candidates.filter(function (chunk) { return !recentUsed[chunk.id]; });
    const used = candidates.filter(function (chunk) { return recentUsed[chunk.id]; });
    return fresh.concat(used).slice(0, targetCount);
  }

  function normalizeWord(word) {
    const lower = String(word || "").toLowerCase();
    if (lower.length > 4) return lower.replace(/[^a-z]/g, "").slice(0, 5);
    return lower.replace(/[^a-z]/g, "");
  }

  function chunkHit(text, chunkText) {
    const stop = ["be", "oneself", "itself", "sb", "sth"];
    const chunkWords = String(chunkText || "").toLowerCase().split(/\s+/)
      .filter(function (word) { return word && stop.indexOf(word) === -1; });
    const textWords = String(text || "").toLowerCase().match(/[a-z']+/g) || [];
    let cursor = 0;
    for (let i = 0; i < chunkWords.length; i++) {
      const target = normalizeWord(chunkWords[i]);
      let found = false;
      while (cursor < textWords.length) {
        if (normalizeWord(textWords[cursor]) === target) {
          found = true;
          cursor += 1;
          break;
        }
        cursor += 1;
      }
      if (!found) return false;
    }
    return true;
  }

  function checkWriting(text, targets) {
    const trimmed = String(text || "").trim();
    const words = trimmed ? trimmed.match(/[A-Za-z']+/g) || [] : [];
    const checks = [];
    let hits = 0;
    targets.forEach(function (target) {
      const hit = chunkHit(trimmed, target.text);
      if (hit) hits += 1;
      checks.push({ ok: hit, text: hit ? "用上了 " + target.text : "还没用上 " + target.text });
    });
    const lengthOk = words.length >= 20 && words.length <= 80;
    checks.push({
      ok: lengthOk,
      text: lengthOk ? "长度合适（" + words.length + " 词）" : "建议 20–80 词，现在 " + words.length + " 词"
    });
    const englishOnly = !/[\u4e00-\u9fa5]/.test(trimmed);
    checks.push({ ok: englishOnly, text: englishOnly ? "英文表达，没有夹中文" : "混入了中文，先去掉" });
    const punctuation = /[.!?]\s*$/.test(trimmed);
    checks.push({ ok: punctuation, text: punctuation ? "句末有标点" : "句末补一个标点" });
    const capital = /^[A-Z]/.test(trimmed);
    checks.push({ ok: capital, text: capital ? "句首大写" : "句首字母要大写" });

    const score = hits * 20 + (lengthOk ? 15 : 0) + (englishOnly ? 10 : 0) +
      (punctuation ? 10 : 0) + (capital ? 5 : 0);
    return {
      score: Math.min(100, score),
      words: words.length,
      hits: hits,
      checks: checks,
      complete: hits === targets.length
    };
  }

  /* ---------------------------------------------------------------- 统计 */

  function getDayCount(dateKey, exam) {
    if (dateKey === todayKey()) {
      return countTodayNew(exam) + countTodayReview(exam);
    }
    const ids = {};
    getEvents().forEach(function (event) {
      if (event.type !== "rate") return;
      if (exam && event.exam !== exam) return;
      if (!event.at) return;
      if (todayKey(new Date(event.at)) !== dateKey) return;
      ids[event.chunkId] = true;
    });
    let count = Object.keys(ids).length;
    if (!count) {
      const legacy = read(LEGACY_LOG_KEY, {}) || {};
      if (legacy[dateKey]) count = legacy[dateKey].studied || 0;
    }
    return count;
  }

  function computeStreak(exam) {
    let cursor = new Date();
    if (!getDayCount(todayKey(cursor), exam)) cursor.setDate(cursor.getDate() - 1);
    let streak = 0;
    for (let i = 0; i < 400; i++) {
      const key = todayKey(cursor);
      if (!getDayCount(key, exam)) break;
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }

  function getStats(exam) {
    const chunks = getChunks(exam);
    const progress = getProgress();
    const counts = { new: 0, learning: 0, review: 0, mastered: 0 };
    const now = Date.now();

    chunks.forEach(function (chunk) {
      const status = getStatus(chunk);
      counts[status] += 1;
    });

    const due = chunks.filter(function (chunk) {
      const item = progress[chunk.id];
      return item && item.dueAt && new Date(item.dueAt).getTime() <= now;
    }).length;

    const days = [];
    for (let offset = 6; offset >= 0; offset--) {
      const key = dateKeyOffset(-offset);
      const d = new Date(key + "T00:00:00");
      days.push({
        key: key,
        label: String(d.getMonth() + 1) + "/" + String(d.getDate()),
        count: getDayCount(key, exam)
      });
    }

    const writing = getWritingSummary(exam);
    const confuse = getConfuseSummary(exam);

    return {
      exam: exam || "all",
      totalChunks: chunks.length,
      totalWords: exam ? getWords(exam).length : WORDS.length,
      counts: counts,
      learned: counts.learning + counts.review + counts.mastered,
      due: due,
      todayNew: countTodayNew(exam),
      todayReview: countTodayReview(exam),
      streak: computeStreak(exam),
      days: days,
      writing: writing,
      confuse: confuse
    };
  }

  function getProductionGaps(exam, limit) {
    const used = {};
    getWritingLog().forEach(function (entry) {
      (entry.chunkIds || []).forEach(function (id) { used[id] = true; });
    });
    return getChunks(exam).filter(function (chunk) {
      return getStatus(chunk) !== "new" && !used[chunk.id];
    }).slice(0, limit || 5);
  }

  /* ---------------------------------------------------------------- 备份 / 重置 */

  function exportData() {
    return {
      app: "词住会",
      schemaVersion: 3,
      exportedAt: new Date().toISOString(),
      settings: getSettings(),
      progress: getProgress(),
      events: getEvents(),
      writeLog: getWritingLog(),
      confuseLog: getConfuseLog(),
      detectLast: getLastDetect()
    };
  }

  function importData(data) {
    if (!data || typeof data !== "object") throw new Error("文件内容不是有效的备份");
    if (!data.progress || typeof data.progress !== "object") throw new Error("缺少词块进度");
    if (!Array.isArray(data.events)) throw new Error("缺少学习事件");
    write(PROGRESS_KEY, data.progress);
    progressCache = null;
    write(EVENTS_KEY, data.events.slice(-5000));
    write(WRITE_KEY, Array.isArray(data.writeLog) ? data.writeLog : []);
    write(CONFUSE_KEY, data.confuseLog && Array.isArray(data.confuseLog.answers) ? data.confuseLog : { answers: [] });
    if (data.detectLast) write(DETECT_KEY, data.detectLast);
    if (data.settings) write(SETTINGS_KEY, Object.assign({}, DEFAULT_SETTINGS, data.settings));
    try { localStorage.setItem(STARTED_KEY, todayKey()); } catch (err) { /* ignore */ }
    return true;
  }

  function reset(scope) {
    if (scope === "exam") {
      const exam = getSettings().exam;
      const progress = getProgress();
      const chunkIds = {};
      getChunks(exam).forEach(function (chunk) {
        delete progress[chunk.id];
        chunkIds[chunk.id] = true;
      });
      saveProgress(progress);
      write(EVENTS_KEY, getEvents().filter(function (event) {
        return event.exam !== exam && !chunkIds[event.chunkId];
      }));
      write(WRITE_KEY, getWritingLog().filter(function (entry) { return entry.exam && entry.exam !== exam; }));
      const confuse = getConfuseLog();
      confuse.answers = (confuse.answers || []).filter(function (entry) { return entry.exam && entry.exam !== exam; });
      write(CONFUSE_KEY, confuse);
      remove(SESSION_KEY);
      remove(DETECT_KEY);
      return;
    }

    write(PROGRESS_KEY, {});
    progressCache = null;
    write(EVENTS_KEY, []);
    write(WRITE_KEY, []);
    write(CONFUSE_KEY, { answers: [] });
    remove(SESSION_KEY);
    remove(DETECT_KEY);
    // 保留 STARTED_KEY，避免旧版数据再次被迁移回来
  }

  window.Core = {
    EXAMS: EXAMS,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    getExams: getExams,
    examLabel: examLabel,
    getWords: getWords,
    getWord: getWord,
    getChunks: getChunks,
    getChunk: getChunk,
    getChunkForWord: getChunkForWord,
    getFamily: getFamily,
    getExample: getExample,
    getExamples: getExamples,
    getSettings: getSettings,
    saveSettings: saveSettings,
    getProgress: getProgress,
    getProgressFor: getProgressFor,
    getStatus: getStatus,
    getStatusLabel: getStatusLabel,
    getStatusClass: getStatusClass,
    dueLabel: dueLabel,
    nextIntervalLabel: nextIntervalLabel,
    rateChunk: rateChunk,
    markDue: markDue,
    getEvents: getEvents,
    getTodayEvents: getTodayEvents,
    countTodayNew: countTodayNew,
    countTodayReview: countTodayReview,
    getDueChunks: getDueChunks,
    getNewChunks: getNewChunks,
    getLearnedChunks: getLearnedChunks,
    getTodayPlan: getTodayPlan,
    getSession: getSession,
    startSession: startSession,
    getOrCreateSession: getOrCreateSession,
    currentSessionChunk: currentSessionChunk,
    rateSession: rateSession,
    sessionBack: sessionBack,
    getSessionSummary: getSessionSummary,
    clearSession: clearSession,
    getWritingLog: getWritingLog,
    logWriting: logWriting,
    getWritingSummary: getWritingSummary,
    getConfuseLog: getConfuseLog,
    logConfuse: logConfuse,
    getConfuseSummary: getConfuseSummary,
    saveDetectResult: saveDetectResult,
    getLastDetect: getLastDetect,
    getConfusionPairs: getConfusionPairs,
    getWritingTargets: getWritingTargets,
    chunkHit: chunkHit,
    checkWriting: checkWriting,
    getStats: getStats,
    getProductionGaps: getProductionGaps,
    exportData: exportData,
    importData: importData,
    reset: reset,
    todayKey: todayKey
  };
})();
