(function () {
  const SETTINGS_KEY = "cizhuhui_settings_v2";
  const PROGRESS_KEY = "cizhuhui_progress_v1";
  const LOG_KEY = "cizhuhui_log_v1";
  const MARKS_KEY = "cizhuhui_chunk_marks_v1";
  const QUEUE_KEY = "cizhuhui_queue_v1";
  const WRITE_KEY = "cizhuhui_write_log_v1";
  const CONFUSE_KEY = "cizhuhui_confuse_log_v1";

  const DEFAULT_SETTINGS = {
    chunkCount: 2,
    difficulty: "normal",
    accent: "uk",
    browse: false,
    autoSpeak: true,
    dailyGoal: 10,
    exam: "cet4"
  };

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
      /* 本地文件模式下若浏览器禁用存储，忽略即可 */
    }
  }

  function todayKey(date) {
    const d = date || new Date();
    const month = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + month + "-" + day;
  }

  function loadSettings() {
    return Object.assign({}, DEFAULT_SETTINGS, read(SETTINGS_KEY, {}));
  }

  function saveSettings(settings) {
    write(SETTINGS_KEY, settings);
  }

  function updateSettings(patch) {
    const next = Object.assign(loadSettings(), patch);
    saveSettings(next);
    return next;
  }

  function loadProgress() {
    return read(PROGRESS_KEY, {});
  }

  function saveProgress(progress) {
    write(PROGRESS_KEY, progress);
  }

  function wordKey(exam, word) {
    return exam + ":" + word;
  }

  function getWordProgress(exam, word) {
    return loadProgress()[wordKey(exam, word)] || null;
  }

  function getLog() {
    return read(LOG_KEY, {});
  }

  function logStudy(cost) {
    const log = getLog();
    const day = todayKey();
    if (!log[day]) {
      log[day] = { studied: 0, familiar: 0, fuzzy: 0, forgot: 0 };
    }
    log[day].studied++;
    if (cost === 1) log[day].familiar++;
    else if (cost === 2) log[day].fuzzy++;
    else log[day].forgot++;
    write(LOG_KEY, log);
  }

  function rateWord(exam, word, cost) {
    const key = wordKey(exam, word);
    const progress = loadProgress();
    const previous = progress[key] || { reviews: 0 };
    const nextReview = new Date();

    if (cost === 1) {
      nextReview.setDate(nextReview.getDate() + 3);
    } else if (cost === 2) {
      nextReview.setDate(nextReview.getDate() + 1);
    } else {
      nextReview.setHours(20, 0, 0, 0);
    }

    progress[key] = {
      cost: cost,
      reviews: previous.reviews + 1,
      firstDate: previous.firstDate || todayKey(),
      lastDate: todayKey(),
      nextReview: nextReview.toISOString()
    };

    saveProgress(progress);
    logStudy(cost);
    unqueueWord(key);
    return progress[key];
  }

  function getWords() {
    return window.CIZHUHUI_WORDS || [];
  }

  function getWord(key) {
    return getWords().filter(function (word) { return word.key === key; })[0] || null;
  }

  function getStatus(word) {
    const progress = loadProgress()[word.key];
    if (!progress) return "new";
    if (progress.reviews >= 3 && progress.cost === 1) return "mastered";
    if (progress.cost === 1) return "familiar";
    return "learning";
  }

  function getStatusLabel(status) {
    return {
      new: "未学",
      learning: "学习中",
      familiar: "熟悉",
      mastered: "已掌握"
    }[status] || "未学";
  }

  function getDueWords() {
    const now = new Date();
    const progress = loadProgress();
    const queue = getQueue();
    return getWords().filter(function (word) {
      if (queue[word.key]) return true;
      const item = progress[word.key];
      return item && item.nextReview && new Date(item.nextReview) <= now;
    });
  }

  function getNewWords() {
    const progress = loadProgress();
    return getWords().filter(function (word) {
      return !progress[word.key];
    });
  }

  function getLearnedWords() {
    const progress = loadProgress();
    return getWords().filter(function (word) {
      return Boolean(progress[word.key]);
    });
  }

  // ---------------------------------------------------------------- 词块标注
  // 价值台用：mark = keep(值得背) / drop(淘汰)；freq = 1 高频 / 2 中频 / 3 低频

  function chunkKey(exam, word, chunk) {
    return exam + ":" + word + "::" + chunk;
  }

  function getChunkMarks() {
    return read(MARKS_KEY, {});
  }

  function getChunkMark(exam, word, chunk) {
    return getChunkMarks()[chunkKey(exam, word, chunk)] || null;
  }

  function setChunkMark(exam, word, chunk, patch) {
    const marks = getChunkMarks();
    const key = chunkKey(exam, word, chunk);
    const next = Object.assign({}, marks[key] || {}, patch);
    next.updated = new Date().toISOString();
    Object.keys(next).forEach(function (field) {
      if (next[field] === null || next[field] === "" || next[field] === undefined) delete next[field];
    });
    if (next.mark || next.freq) marks[key] = next;
    else delete marks[key];
    write(MARKS_KEY, marks);
    return marks[key] || null;
  }

  function getMarkCounts() {
    const marks = getChunkMarks();
    const counts = { keep: 0, drop: 0, freq: { 1: 0, 2: 0, 3: 0 }, total: 0 };
    Object.keys(marks).forEach(function (key) {
      counts.total++;
      if (marks[key].mark === "keep") counts.keep++;
      if (marks[key].mark === "drop") counts.drop++;
      if (marks[key].freq) counts.freq[marks[key].freq]++;
    });
    return counts;
  }

  function exportMarks() {
    const marks = getChunkMarks();
    const rows = Object.keys(marks).map(function (key) {
      const parts = key.split("::");
      const head = parts[0].split(":");
      return {
        exam: head[0],
        word: head.slice(1).join(":"),
        chunk: parts[1],
        mark: marks[key].mark || "",
        freq: marks[key].freq || ""
      };
    });
    return { exported: new Date().toISOString(), chunks: rows };
  }

  // ---------------------------------------------------------------- 复习队列

  function getQueue() {
    return read(QUEUE_KEY, {});
  }

  function isQueued(key) {
    return Boolean(getQueue()[key]);
  }

  function queueWord(word, reason) {
    const queue = getQueue();
    queue[word.key] = { reason: reason || "manual", added: new Date().toISOString() };
    write(QUEUE_KEY, queue);
  }

  function unqueueWord(key) {
    const queue = getQueue();
    if (!queue[key]) return;
    delete queue[key];
    write(QUEUE_KEY, queue);
  }

  function getQueuedWords() {
    const queue = getQueue();
    return getWords().filter(function (word) { return Boolean(queue[word.key]); });
  }

  function clearQueue() {
    write(QUEUE_KEY, {});
  }

  // ---------------------------------------------------------------- 输出训练

  function logWriting(entry) {
    const log = read(WRITE_KEY, []);
    log.push({
      date: todayKey(),
      key: entry.key,
      chunk: entry.chunk,
      sentence: entry.sentence,
      score: entry.score,
      words: entry.words
    });
    write(WRITE_KEY, log.slice(-300));
  }

  function getWritingLog() {
    return read(WRITE_KEY, []);
  }

  function getWritingSummary() {
    const log = getWritingLog();
    const today = todayKey();
    const todayItems = log.filter(function (item) { return item.date === today; });
    const days = [];
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date();
      d.setDate(d.getDate() - offset);
      const key = todayKey(d);
      days.push({
        key: key,
        label: String(d.getMonth() + 1) + "/" + String(d.getDate()),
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

  // ---------------------------------------------------------------- 混淆快判

  function logConfuse(round) {
    const log = read(CONFUSE_KEY, { rounds: [], wrong: {} });
    log.rounds.push({ date: todayKey(), correct: round.correct, total: round.total });
    log.rounds = log.rounds.slice(-200);
    (round.wrong || []).forEach(function (pair) {
      log.wrong[pair] = (log.wrong[pair] || 0) + 1;
    });
    write(CONFUSE_KEY, log);
  }

  function getConfuseSummary() {
    const log = read(CONFUSE_KEY, { rounds: [], wrong: {} });
    const today = todayKey();
    const todayRounds = log.rounds.filter(function (item) { return item.date === today; });
    const totalCorrect = todayRounds.reduce(function (sum, item) { return sum + item.correct; }, 0);
    const totalQuestions = todayRounds.reduce(function (sum, item) { return sum + item.total; }, 0);
    return {
      today: todayRounds.length,
      rounds: log.rounds.length,
      correct: totalCorrect,
      total: totalQuestions,
      accuracy: totalQuestions ? Math.round((totalCorrect / totalQuestions) * 100) : 0,
      wrong: log.wrong
    };
  }

  function computeStreak(log) {
    const cursor = new Date();
    if (!log[todayKey(cursor)] || !log[todayKey(cursor)].studied) {
      cursor.setDate(cursor.getDate() - 1);
    }

    let streak = 0;
    while (log[todayKey(cursor)] && log[todayKey(cursor)].studied > 0) {
      streak++;
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }

  function getStats() {
    const progress = loadProgress();
    const log = getLog();
    const words = getWords();
    const now = new Date();
    const counts = { new: 0, learning: 0, familiar: 0, mastered: 0 };
    let due = 0;

    words.forEach(function (word) {
      const status = getStatus(word);
      counts[status]++;
      const item = progress[word.key];
      if (item && item.nextReview && new Date(item.nextReview) <= now) due++;
    });

    const days = [];
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date();
      d.setDate(d.getDate() - offset);
      const key = todayKey(d);
      days.push({
        key: key,
        label: String(d.getMonth() + 1) + "/" + String(d.getDate()),
        studied: (log[key] && log[key].studied) || 0
      });
    }

    return {
      today: log[todayKey()] || { studied: 0, familiar: 0, fuzzy: 0, forgot: 0 },
      due: due,
      counts: counts,
      total: words.length,
      learned: counts.learning + counts.familiar + counts.mastered,
      streak: computeStreak(log),
      days: days,
      log: log
    };
  }

  function resetProgress() {
    write(PROGRESS_KEY, {});
    write(LOG_KEY, {});
    write(QUEUE_KEY, {});
    try {
      localStorage.removeItem("cizhuhui_detect_last");
      localStorage.removeItem("cizhuhui_confuse_log_v1");
    } catch (err) {
      /* 忽略存储失败 */
    }
  }

  window.Store = {
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    todayKey: todayKey,
    loadSettings: loadSettings,
    saveSettings: saveSettings,
    updateSettings: updateSettings,
    loadProgress: loadProgress,
    saveProgress: saveProgress,
    wordKey: wordKey,
    getWordProgress: getWordProgress,
    getLog: getLog,
    rateWord: rateWord,
    getWords: getWords,
    getWord: getWord,
    getStatus: getStatus,
    getStatusLabel: getStatusLabel,
    getDueWords: getDueWords,
    getNewWords: getNewWords,
    getLearnedWords: getLearnedWords,
    getStats: getStats,
    resetProgress: resetProgress,
    chunkKey: chunkKey,
    getChunkMarks: getChunkMarks,
    getChunkMark: getChunkMark,
    setChunkMark: setChunkMark,
    getMarkCounts: getMarkCounts,
    exportMarks: exportMarks,
    getQueue: getQueue,
    isQueued: isQueued,
    queueWord: queueWord,
    unqueueWord: unqueueWord,
    getQueuedWords: getQueuedWords,
    clearQueue: clearQueue,
    logWriting: logWriting,
    getWritingLog: getWritingLog,
    getWritingSummary: getWritingSummary,
    logConfuse: logConfuse,
    getConfuseSummary: getConfuseSummary
  };
})();
