/* 词住会 v3 · 共享界面层
 * 顶栏、底部导航、设置抽屉、Toast、发音、主题。
 * 每个页面只保留自己的内容与交互。
 */
(function () {
  "use strict";

  const NAV = [
    { key: "today", label: "今日", href: "index.html?build=20", icon: "home" },
    { key: "chunks", label: "词块", href: "library.html", icon: "layers" },
    { key: "train", label: "训练", href: "train.html", icon: "compass" },
    { key: "me", label: "我的", href: "stats.html", icon: "chart" }
  ];

  const DAILY_PRESETS = [8, 20, 50, 100, 200];
  const REVIEW_PRESETS = [10, 20, 50, 100, 200];
  const SESSION_PRESETS = [5, 10, 20, 50];
  let defaultSettingsScope = "system";
  let lastSettingsFocus = null;

  const ICONS = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/></svg>',
    layers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 16 9 5 9-5"/></svg>',
    compass: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5 5-2Z"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5 8 12l7 7"/></svg>',
    speaker: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4V5Z"/><path d="M15 9a4 4 0 0 1 0 6"/><path d="M18 6a8 8 0 0 1 0 12"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4 4L19 6"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>',
    upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21V9"/><path d="m7 14 5-5 5 5"/><path d="M5 3h14"/></svg>'
  };

  function icon(name) { return ICONS[name] || ""; }

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function navMarkup(active, mobile) {
    return NAV.map(function (item) {
      const current = item.key === active ? " active" : "";
      return '<a class="' + (mobile ? "tab-item" : "top-link") + current + '" href="' + item.href + '"' +
        (item.key === active ? ' aria-current="page"' : "") + '>' +
        (mobile ? icon(item.icon) : "") +
        '<span>' + item.label + '</span>' +
      '</a>';
    }).join("");
  }

  function mountShell(options) {
    const opts = options || {};
    const active = opts.active || "today";
    const back = opts.back || "";

    const topbar = document.getElementById("topbar");
    if (topbar) {
      topbar.innerHTML =
        '<a class="brand" href="index.html?build=20" aria-label="词住会首页">' +
          '<span class="brand-mark">词</span>' +
          '<span class="brand-text"><b>词住会</b><span>chunk-first English</span></span>' +
        '</a>' +
        '<nav class="top-nav" aria-label="主导航">' + navMarkup(active, false) + '</nav>' +
        '<div class="top-actions">' +
          (back ? '<button class="icon-btn" type="button" id="backBtn" aria-label="返回">' + icon("back") + '</button>' : "") +
          '<button class="icon-btn" type="button" data-settings aria-label="设置">' + icon("gear") + '</button>' +
        '</div>';

      const backBtn = document.getElementById("backBtn");
      if (backBtn) {
        backBtn.addEventListener("click", function () {
          if (window.history.length > 1) window.history.back();
          else window.location.href = back;
        });
      }

      // 吸顶栏滚动后加深分隔线，避免正文与标题视觉粘连
      const syncTopbar = function () {
        topbar.classList.toggle("is-scrolled", window.scrollY > 8);
      };
      window.addEventListener("scroll", syncTopbar, { passive: true });
      syncTopbar();
    }

    const tabbar = document.getElementById("tabbar");
    if (tabbar) {
      tabbar.innerHTML = navMarkup(active, true);
    }

    const settingsRoot = document.getElementById("settingsRoot");
    if (settingsRoot && !settingsRoot.dataset.ready) {
      settingsRoot.innerHTML = settingsMarkup();
      settingsRoot.dataset.ready = "1";
      bindSettings();
    }

    document.querySelectorAll("[data-settings]").forEach(function (button) {
      button.setAttribute("aria-expanded", "false");
      button.addEventListener("click", function () { openSettings(); });
    });
  }

  function applyTheme(theme) {
    const allowed = ["paper", "mint", "sky", "lavender", "peach", "night"];
    const next = allowed.indexOf(theme) >= 0 ? theme : "paper";
    document.body.dataset.theme = next;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", themeColor(next));
    // 同步原生控件配色，避免浅色主题在深色系统下出现黑色下拉框
    const scheme = document.querySelector('meta[name="color-scheme"]');
    if (scheme) scheme.setAttribute("content", next === "night" ? "dark" : "light");
    return next;
  }

  function themeColor(theme) {
    return {
      paper: "#f7f3ec",
      mint: "#f2f7f1",
      sky: "#f2f6f8",
      lavender: "#f6f3f8",
      peach: "#f9f3ef",
      night: "#171614"
    }[theme] || "#f7f3ec";
  }

  function init(options) {
    const opts = options || {};
    defaultSettingsScope = opts.settings === "study" ? "study" : "system";
    const queryTheme = new URLSearchParams(location.search).get("theme");
    const settings = window.Core.getSettings();
    const theme = queryTheme && ["paper", "mint", "sky", "lavender", "peach", "night"].indexOf(queryTheme) >= 0
      ? queryTheme
      : settings.theme || "paper";
    applyTheme(theme);
    mountShell(opts);
    registerPwa();
    window.dispatchEvent(new CustomEvent("cizhuhui:ready"));
  }

  function toast(message) {
    let el = document.getElementById("appToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "appToast";
      el.className = "toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(el._timer);
    el._timer = setTimeout(function () { el.classList.remove("show"); }, 1800);
  }

  function speak(text) {
    if (!("speechSynthesis" in window) || !text) return;
    // 词块里的 sb / sth 是 somebody / something 的缩写，直接读会被念成字母
    const spoken = String(text)
      .replace(/\bsb\b/gi, "somebody")
      .replace(/\bsth\b/gi, "something");
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(spoken);
    utterance.lang = "en-US";
    utterance.rate = 0.92;
    window.speechSynthesis.speak(utterance);
  }

  function highlight(sentence, surface) {
    const safe = escapeHtml(sentence || "");
    if (!surface) return safe;
    const index = String(sentence).toLowerCase().indexOf(String(surface).toLowerCase());
    if (index < 0) return safe;
    const before = escapeHtml(String(sentence).slice(0, index));
    const hit = escapeHtml(String(sentence).slice(index, index + String(surface).length));
    const after = escapeHtml(String(sentence).slice(index + String(surface).length));
    return before + '<mark class="hl">' + hit + '</mark>' + after;
  }

  function statusBadge(statusOrChunk) {
    const status = typeof statusOrChunk === "string" ? statusOrChunk : window.Core.getStatus(statusOrChunk);
    return '<span class="' + window.Core.getStatusClass(status) + '">' +
      escapeHtml(window.Core.getStatusLabel(status)) + '</span>';
  }

  function tagPills(tags, max) {
    const list = (tags || []).slice(0, max || 2);
    return list.map(function (tag) {
      return '<span class="tag">' + escapeHtml(tag) + '</span>';
    }).join("");
  }

  /* ---------------------------------------------------------------- 设置 */

  function numberOptions(presets) {
    return presets.map(function (n) {
      return '<option value="' + n + '">' + n + ' 个</option>';
    }).join("") + '<option value="custom">自定义</option>';
  }

  function sessionSizeOptions() {
    return '<option value="0">跟随每日计划</option>' +
      SESSION_PRESETS.map(function (n) {
        return '<option value="' + n + '">' + n + ' 个</option>';
      }).join("") +
      '<option value="custom">自定义</option>';
  }

  function settingsMarkup() {
    const themes = [
      { key: "paper", label: "暖纸" },
      { key: "mint", label: "薄荷" },
      { key: "sky", label: "天空" },
      { key: "lavender", label: "薰衣草" },
      { key: "peach", label: "蜜桃" },
      { key: "night", label: "夜间" }
    ];
    return '' +
      '<div class="overlay" id="settingsOverlay"></div>' +
      '<aside class="sheet" id="settingsSheet" aria-hidden="true" aria-label="设置" inert tabindex="-1">' +
        '<div class="sheet-head">' +
          '<div><p class="eyebrow" id="settingsEyebrow">SETTINGS</p><h2 id="settingsTitle">设置</h2></div>' +
          '<button class="icon-btn" type="button" id="settingsClose" aria-label="关闭设置">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>' +
          '</button>' +
        '</div>' +

        '<section class="setting-group" data-scope="system">' +
          '<h3>每日计划</h3>' +
          '<label class="setting-row"><span class="setting-label">每日新学词块</span>' +
            '<span class="setting-number">' +
              '<select class="select" id="setDailyNew">' + numberOptions(DAILY_PRESETS) + '</select>' +
              '<input class="setting-input" type="number" id="setDailyNewCustom" min="1" max="999" inputmode="numeric" aria-label="自定义每日新学数量" hidden>' +
            '</span>' +
          '</label>' +
          '<label class="setting-row"><span class="setting-label">每日复习上限</span>' +
            '<span class="setting-number">' +
              '<select class="select" id="setReviewCap">' + numberOptions(REVIEW_PRESETS) + '</select>' +
              '<input class="setting-input" type="number" id="setReviewCapCustom" min="1" max="999" inputmode="numeric" aria-label="自定义每日复习数量" hidden>' +
            '</span>' +
          '</label>' +
          '<p class="setting-hint">一个词块一张卡，数量按真实到期的词块计算。设得太大，一组可能要学很久。</p>' +
        '</section>' +

        '<section class="setting-group" data-scope="study">' +
          '<h3>学习与复习</h3>' +
          '<label class="setting-row"><span class="setting-label">本次词块数量</span>' +
            '<span class="setting-number">' +
              '<select class="select" id="setSessionSize">' + sessionSizeOptions() + '</select>' +
              '<input class="setting-input" type="number" id="setSessionSizeCustom" min="1" max="999" inputmode="numeric" aria-label="自定义本次词块数量" hidden>' +
            '</span>' +
          '</label>' +
          '<label class="setting-row"><span class="setting-label">例句数量</span>' +
            '<select class="select" id="setExampleCount">' +
              '<option value="1">1 条</option>' +
              '<option value="2">2 条</option>' +
              '<option value="3">3 条</option>' +
            '</select>' +
          '</label>' +
          '<label class="setting-check"><input type="checkbox" id="setAutoSpeak"> 进入卡片自动朗读词块</label>' +
          '<p class="setting-hint">例句固定按简单 → 正常 → 高级的顺序由上到下显示。数量控制每次进入学习或复习时的词块数；还没开始评分的一组会立即按新数量出题，已开始的一组不会中断。这些选项不会改动「我的」页面里的系统设置。</p>' +
        '</section>' +

        '<section class="setting-group" data-scope="system">' +
          '<h3>外观</h3>' +
          '<div class="swatches">' +
            themes.map(function (theme) {
              return '<button type="button" class="swatch swatch--' + theme.key + '" data-theme="' + theme.key + '" aria-label="' + theme.label + '">' +
                '<span></span><small>' + theme.label + '</small>' +
              '</button>';
            }).join("") +
          '</div>' +
        '</section>' +

        '<section class="setting-group" data-scope="system">' +
          '<h3>数据</h3>' +
          '<p class="setting-hint">学习记录只存在这台设备的浏览器里。换设备或清缓存前，先导出备份。</p>' +
          '<div class="setting-actions">' +
            '<button class="btn btn-soft" type="button" id="exportBtn">' + icon("download") + ' 导出备份</button>' +
            '<button class="btn btn-soft" type="button" id="importBtn">' + icon("upload") + ' 导入备份</button>' +
            '<input type="file" id="importFile" accept="application/json,.json" hidden>' +
          '</div>' +
          '<div class="danger-zone">' +
            '<button class="btn btn-danger" type="button" id="resetExamBtn">清空学习记录</button>' +
            '<button class="btn btn-danger" type="button" id="resetAllBtn">清空全部学习记录</button>' +
            '<p class="setting-hint" id="resetHint"></p>' +
          '</div>' +
        '</section>' +

        '<p class="sheet-footer">词住会 v3 · 以词块为单位，学了就能用。</p>' +
      '</aside>';
  }

  function syncNumberControl(selectId, inputId, value, presets) {
    const select = document.getElementById(selectId);
    const input = document.getElementById(inputId);
    if (!select || !input) return;
    const numeric = Number(value) || presets[0];
    if (presets.indexOf(numeric) >= 0) {
      select.value = String(numeric);
      input.value = String(numeric);
      input.hidden = true;
    } else {
      select.value = "custom";
      input.value = String(numeric);
      input.hidden = false;
    }
  }

  function makePatch(key, value) {
    const patch = {};
    patch[key] = value;
    return patch;
  }

  function syncSessionSizeControl(value) {
    const select = document.getElementById("setSessionSize");
    const input = document.getElementById("setSessionSizeCustom");
    if (!select || !input) return;
    const size = Number(value) || 0;
    if (!size) {
      select.value = "0";
      input.value = "";
      input.hidden = true;
      return;
    }
    if (SESSION_PRESETS.indexOf(size) >= 0) {
      select.value = String(size);
      input.value = String(size);
      input.hidden = true;
    } else {
      select.value = "custom";
      input.value = String(size);
      input.hidden = false;
    }
  }

  function bindSessionSizeControl() {
    const select = document.getElementById("setSessionSize");
    const input = document.getElementById("setSessionSizeCustom");
    if (!select || !input) return;
    select.addEventListener("change", function () {
      if (select.value === "custom") {
        input.hidden = false;
        input.focus();
        if (input.select) input.select();
        return;
      }
      input.hidden = true;
      const size = Number(select.value) || 0;
      input.value = size ? String(size) : "";
      updateSetting(makePatch("sessionSize", size));
      toast(size ? "本次词块数量已改为 " + size + " 个" : "本次词块数量已跟随每日计划");
    });
    input.addEventListener("change", function () {
      const value = Math.max(1, Math.min(999, Math.round(Number(input.value) || 1)));
      input.value = String(value);
      updateSetting(makePatch("sessionSize", value));
      toast("本次词块数量已改为 " + value + " 个");
    });
  }

  function bindNumberControl(selectId, inputId, key, label) {
    const select = document.getElementById(selectId);
    const input = document.getElementById(inputId);
    if (!select || !input) return;
    select.addEventListener("change", function () {
      if (select.value === "custom") {
        input.hidden = false;
        input.focus();
        if (input.select) input.select();
        return;
      }
      input.hidden = true;
      input.value = select.value;
      updateSetting(makePatch(key, Number(select.value)));
      toast(label + "已改为 " + select.value + " 个");
    });
    input.addEventListener("change", function () {
      const value = Math.max(1, Math.min(999, Math.round(Number(input.value) || 1)));
      input.value = String(value);
      updateSetting(makePatch(key, value));
      toast(label + "已改为 " + value + " 个");
    });
  }

  function syncSettingsUI() {
    const settings = window.Core.getSettings();
    const daily = document.getElementById("setDailyNew");
    if (!daily) return;
    syncNumberControl("setDailyNew", "setDailyNewCustom", settings.dailyNewChunks, DAILY_PRESETS);
    syncNumberControl("setReviewCap", "setReviewCapCustom", settings.reviewCap, REVIEW_PRESETS);
    syncSessionSizeControl(settings.sessionSize);
    document.getElementById("setExampleCount").value = String(settings.exampleCount);
    document.getElementById("setAutoSpeak").checked = Boolean(settings.autoSpeak);
    document.querySelectorAll(".swatch[data-theme]").forEach(function (button) {
      button.classList.toggle("active", button.dataset.theme === settings.theme);
    });
    const resetHint = document.getElementById("resetHint");
    if (resetHint) {
      resetHint.textContent = "当前词库：" + window.Core.examLabel(settings.exam) +
        "。清空后不可撤销，建议先导出备份。";
    }
  }

  function isSettingsOpen() {
    return document.body.classList.contains("sheet-open");
  }

  function openSettings(scope) {
    const sheet = document.getElementById("settingsSheet");
    const overlay = document.getElementById("settingsOverlay");
    if (!sheet) return;
    lastSettingsFocus = document.activeElement;
    const mode = scope === "study" || scope === "system" ? scope : defaultSettingsScope;
    document.getElementById("settingsTitle").textContent = mode === "study" ? "学习设置" : "设置";
    document.getElementById("settingsEyebrow").textContent = mode === "study" ? "STUDY SETTINGS" : "SETTINGS";
    sheet.querySelectorAll(".setting-group[data-scope]").forEach(function (group) {
      group.hidden = group.dataset.scope !== mode;
    });
    syncSettingsUI();
    sheet.inert = false;
    const appRoot = document.querySelector(".app");
    if (appRoot) appRoot.inert = true;
    sheet.classList.add("open");
    sheet.setAttribute("aria-hidden", "false");
    overlay.classList.add("show");
    document.body.classList.add("sheet-open");
    document.querySelectorAll("[data-settings]").forEach(function (button) {
      button.setAttribute("aria-expanded", "true");
    });
    // 等抽屉完成可见性切换后再移入焦点，否则 focus 会被忽略
    setTimeout(function () {
      if (!sheet.classList.contains("open")) return;
      const close = document.getElementById("settingsClose");
      if (close) close.focus({ preventScroll: true });
    }, 60);
  }

  function closeSettings() {
    const sheet = document.getElementById("settingsSheet");
    const overlay = document.getElementById("settingsOverlay");
    if (!sheet || !sheet.classList.contains("open")) return;
    sheet.classList.remove("open");
    sheet.setAttribute("aria-hidden", "true");
    overlay.classList.remove("show");
    sheet.inert = true;
    const appRoot = document.querySelector(".app");
    if (appRoot) appRoot.inert = false;
    document.body.classList.remove("sheet-open");
    document.querySelectorAll("[data-settings]").forEach(function (button) {
      button.setAttribute("aria-expanded", "false");
    });
    if (lastSettingsFocus && typeof lastSettingsFocus.focus === "function") {
      try { lastSettingsFocus.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
    }
    lastSettingsFocus = null;
  }

  function updateSetting(patch) {
    const settings = window.Core.saveSettings(patch);
    window.dispatchEvent(new CustomEvent("cizhuhui:settings", { detail: settings }));
    return settings;
  }

  function bindSettings() {
    document.getElementById("settingsClose").addEventListener("click", closeSettings);
    document.getElementById("settingsOverlay").addEventListener("click", closeSettings);
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeSettings();
    });

    bindNumberControl("setDailyNew", "setDailyNewCustom", "dailyNewChunks", "每日新学");
    bindNumberControl("setReviewCap", "setReviewCapCustom", "reviewCap", "每日复习上限");
    bindSessionSizeControl();
    document.getElementById("setExampleCount").addEventListener("change", function (event) {
      const count = Number(event.target.value) || 1;
      updateSetting({ exampleCount: count });
      toast("每张卡例句数量已改为 " + count + " 条");
    });
    document.getElementById("setAutoSpeak").addEventListener("change", function (event) {
      updateSetting({ autoSpeak: event.target.checked });
      if (!event.target.checked && "speechSynthesis" in window) window.speechSynthesis.cancel();
    });
    document.querySelectorAll(".swatch[data-theme]").forEach(function (button) {
      button.addEventListener("click", function () {
        const theme = button.dataset.theme;
        applyTheme(theme);
        updateSetting({ theme: theme });
        document.querySelectorAll(".swatch[data-theme]").forEach(function (item) {
          item.classList.toggle("active", item === button);
        });
      });
    });

    document.getElementById("exportBtn").addEventListener("click", function () {
      const data = window.Core.exportData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "词住会-备份-" + window.Core.todayKey() + ".json";
      link.click();
      URL.revokeObjectURL(url);
      toast("备份已导出");
    });

    document.getElementById("importBtn").addEventListener("click", function () {
      document.getElementById("importFile").click();
    });
    document.getElementById("importFile").addEventListener("change", function (event) {
      const file = event.target.files && event.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function () {
        try {
          const data = JSON.parse(reader.result);
          if (!window.confirm("导入会覆盖当前学习记录，确定继续吗？")) return;
          window.Core.importData(data);
          closeSettings();
          toast("备份已导入");
          setTimeout(function () { location.reload(); }, 500);
        } catch (err) {
          toast(err.message || "导入失败，请检查文件");
        }
      };
      reader.readAsText(file);
      event.target.value = "";
    });

    document.getElementById("resetExamBtn").addEventListener("click", function () {
      const settings = window.Core.getSettings();
      if (!window.confirm("确定清空「" + window.Core.examLabel(settings.exam) + "」的学习记录吗？此操作不可撤销。")) return;
      window.Core.reset("exam");
      closeSettings();
      toast("当前考试记录已清空");
      setTimeout(function () { location.reload(); }, 500);
    });
    document.getElementById("resetAllBtn").addEventListener("click", function () {
      if (!window.confirm("确定清空全部学习记录吗？包括写作和辨析记录。此操作不可撤销。")) return;
      window.Core.reset("all");
      closeSettings();
      toast("全部学习记录已清空");
      setTimeout(function () { location.reload(); }, 500);
    });
  }

  function registerPwa() {
    if (!document.querySelector('link[rel="manifest"]')) {
      const manifest = document.createElement("link");
      manifest.rel = "manifest";
      manifest.href = "manifest.webmanifest";
      document.head.appendChild(manifest);
    }
    if (!document.querySelector('meta[name="theme-color"]')) {
      const meta = document.createElement("meta");
      meta.name = "theme-color";
      meta.content = themeColor(document.body.dataset.theme || "paper");
      document.head.appendChild(meta);
    }
    // 开发阶段先停用 Service Worker：避免旧缓存把已经删掉的页面模块又顶回来
    if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
      if (navigator.serviceWorker.getRegistrations) {
        navigator.serviceWorker.getRegistrations().then(function (list) {
          list.forEach(function (registration) { registration.unregister(); });
        }).catch(function () { /* ignore */ });
      }
      if (window.caches) {
        caches.keys().then(function (keys) {
          keys.forEach(function (key) { caches.delete(key); });
        }).catch(function () { /* ignore */ });
      }
    }
  }

  window.UI = {
    init: init,
    applyTheme: applyTheme,
    toast: toast,
    speak: speak,
    escape: escapeHtml,
    highlight: highlight,
    statusBadge: statusBadge,
    tagPills: tagPills,
    icon: icon,
    isSettingsOpen: isSettingsOpen,
    openSettings: openSettings,
    closeSettings: closeSettings
  };
})();
