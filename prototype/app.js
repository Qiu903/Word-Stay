(function () {
  const NAV = [
    {
      key: "home",
      label: "主页",
      href: "index.html",
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"></path><path d="M5 9.5V21h14V9.5"></path></svg>'
    },
    {
      key: "library",
      label: "词库",
      href: "library.html",
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v18H6.5A2.5 2.5 0 0 1 4 18.5z"></path><path d="M4 5.5v13"></path><path d="M8 7h8M8 11h6"></path></svg>'
    },
    {
      key: "detect",
      label: "检测",
      href: "detect.html",
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"></circle><circle cx="12" cy="12" r="3"></circle><path d="M12 2v3M12 19v3M2 12h3M19 12h3"></path></svg>'
    },
    {
      key: "stats",
      label: "我的",
      href: "stats.html",
      icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"></path></svg>'
    }
  ];

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, function (ch) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
    });
  }

  function renderNav(active, theme) {
    const nav = document.getElementById("bottomNav");
    if (!nav) return;

    nav.classList.add("bottom-nav");

    nav.innerHTML = NAV.map(function (item) {
      const href = item.href + "?theme=" + encodeURIComponent(theme);
      return '<a class="nav-item' + (item.key === active ? " active" : "") + '" href="' + href + '">' +
        item.icon +
        '<span>' + item.label + '</span>' +
      '</a>';
    }).join("");
  }

  function settingsMarkup() {
    return '' +
      '<div class="settings-overlay" id="settingsOverlay"></div>' +
      '<aside class="settings-drawer" id="settingsDrawer" aria-hidden="true">' +
        '<div class="settings-head">' +
          '<h2>设置</h2>' +
          '<button class="btn btn-sm" id="settingsClose" type="button">关闭</button>' +
        '</div>' +

        '<div class="settings-row">' +
          '<label class="settings-check"><input type="checkbox" id="setAutoSpeak"> 进入单词页自动朗读</label>' +
          '<p class="settings-hint">关闭后不会自动读；卡片页里点小喇叭仍可手动重读。</p>' +
        '</div>' +

        '<div class="settings-row">' +
          '<label class="settings-label" for="setDifficulty">例句难度</label>' +
          '<select class="settings-select" id="setDifficulty">' +
            '<option value="simple">简单</option>' +
            '<option value="normal">正常</option>' +
            '<option value="advanced">高级</option>' +
          '</select>' +
          '<p class="settings-hint">简单：短句；正常：四六级水平；高级：四六级/考研长句。</p>' +
        '</div>' +

        '<div class="settings-row">' +
          '<label class="settings-label" for="setChunkCount">每张卡显示词组数量</label>' +
          '<select class="settings-select" id="setChunkCount">' +
            '<option value="1">1 个</option>' +
            '<option value="2">2 个</option>' +
            '<option value="3">3 个</option>' +
          '</select>' +
        '</div>' +

        '<div class="settings-row">' +
          '<label class="settings-label" for="setDailyGoal">每日新词目标</label>' +
          '<select class="settings-select" id="setDailyGoal">' +
            '<option value="5">5 个</option>' +
            '<option value="10">10 个</option>' +
            '<option value="15">15 个</option>' +
            '<option value="20">20 个</option>' +
          '</select>' +
        '</div>' +

        '<div class="settings-row">' +
          '<label class="settings-label">发音口音</label>' +
          '<label class="settings-check"><input type="radio" name="setAccent" value="uk"> 英音</label>' +
          '<label class="settings-check"><input type="radio" name="setAccent" value="us"> 美音</label>' +
        '</div>' +

        '<div class="settings-row">' +
          '<label class="settings-label">主题</label>' +
          '<p class="settings-hint">同一会话内主页、词库、检测和卡片页保持一致；关闭页面后再次打开才会换一种。</p>' +
        '</div>' +

        '<div class="settings-danger">' +
          '<button class="btn" id="setReset" type="button">清空学习记录</button>' +
        '</div>' +

        '<p class="settings-footer">词住会 · 词组优先的单词学习工具</p>' +
      '</aside>';
  }

  function syncSettingsUI() {
    const settings = window.Store.loadSettings();
    const autoSpeak = document.getElementById("setAutoSpeak");
    const difficulty = document.getElementById("setDifficulty");
    const chunkCount = document.getElementById("setChunkCount");
    const dailyGoal = document.getElementById("setDailyGoal");
    if (!autoSpeak) return;

    autoSpeak.checked = Boolean(settings.autoSpeak);
    difficulty.value = settings.difficulty;
    chunkCount.value = String(settings.chunkCount);
    dailyGoal.value = String(settings.dailyGoal);
    document.querySelectorAll('input[name="setAccent"]').forEach(function (radio) {
      radio.checked = radio.value === settings.accent;
    });
  }

  function openSettings() {
    const drawer = document.getElementById("settingsDrawer");
    const overlay = document.getElementById("settingsOverlay");
    if (!drawer) return;
    syncSettingsUI();
    drawer.classList.add("open");
    drawer.setAttribute("aria-hidden", "false");
    overlay.classList.add("show");
  }

  function closeSettings() {
    const drawer = document.getElementById("settingsDrawer");
    const overlay = document.getElementById("settingsOverlay");
    if (!drawer) return;
    drawer.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
    overlay.classList.remove("show");
  }

  function bindSettings() {
    const autoSpeak = document.getElementById("setAutoSpeak");
    if (!autoSpeak) return;

    document.getElementById("settingsClose").addEventListener("click", closeSettings);
    document.getElementById("settingsOverlay").addEventListener("click", closeSettings);

    autoSpeak.addEventListener("change", function (event) {
      window.Store.updateSettings({ autoSpeak: event.target.checked });
      if (!event.target.checked && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    });

    document.getElementById("setDifficulty").addEventListener("change", function (event) {
      window.Store.updateSettings({ difficulty: event.target.value });
    });

    document.getElementById("setChunkCount").addEventListener("change", function (event) {
      window.Store.updateSettings({ chunkCount: Number(event.target.value) });
    });

    document.getElementById("setDailyGoal").addEventListener("change", function (event) {
      window.Store.updateSettings({ dailyGoal: Number(event.target.value) });
    });

    document.querySelectorAll('input[name="setAccent"]').forEach(function (radio) {
      radio.addEventListener("change", function (event) {
        if (!event.target.checked) return;
        window.Store.updateSettings({ accent: event.target.value });
      });
    });

    document.getElementById("setReset").addEventListener("click", function () {
      if (!window.confirm("确定清空所有学习记录吗？此操作不可撤销。")) return;
      window.Store.resetProgress();
      window.dispatchEvent(new CustomEvent("cizhuhui:reset"));
      App.toast("学习记录已清空");
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeSettings();
    });
  }

  function bindTriggers() {
    document.querySelectorAll("[data-settings]").forEach(function (button) {
      button.addEventListener("click", openSettings);
    });
  }

  function toast(message) {
    let el = document.getElementById("appToast");
    if (!el) {
      el = document.createElement("div");
      el.id = "appToast";
      el.className = "toast";
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add("show");
    window.clearTimeout(el._timer);
    el._timer = window.setTimeout(function () {
      el.classList.remove("show");
    }, 1800);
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
      meta.content = "#f7f3ec";
      document.head.appendChild(meta);
    }
    if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
      window.addEventListener("load", function () {
        navigator.serviceWorker.register("sw.js").catch(function () {
          /* file:// 或本地服务不可用时静默跳过 */
        });
      });
    }
  }

  function svgBack() {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M15 5 8 12l7 7"></path>' +
      '</svg>';
  }

  // 非首页统一在右上角齿轮左边放一个返回键（小程序里没有浏览器返回条）
  function mountBackButton(active, theme) {
    if (active === "home") return;
    const head = document.querySelector(".page-head");
    if (!head || head.querySelector(".back-button")) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "icon-button back-button";
    btn.setAttribute("aria-label", "返回上一页");
    btn.innerHTML = svgBack();
    btn.addEventListener("click", function () {
      if (window.history.length > 1) window.history.back();
      else window.location.href = "index.html?theme=" + encodeURIComponent(theme);
    });

    const gear = head.querySelector("[data-settings]");
    if (gear) head.insertBefore(btn, gear);
    else head.appendChild(btn);
  }

  function init(options) {
    const opts = options || {};
    const theme = window.resolveTheme ? window.resolveTheme() : "paper";
    renderNav(opts.active || "home", theme);
    mountBackButton(opts.active || "home", theme);

    document.querySelectorAll('a[href="index.html"]').forEach(function (link) {
      link.href = "index.html?theme=" + encodeURIComponent(theme);
    });

    const mount = document.getElementById("settingsMount");
    if (mount) {
      mount.innerHTML = settingsMarkup();
      bindSettings();
    }

    bindTriggers();
    registerPwa();
  }

  window.App = {
    init: init,
    toast: toast,
    openSettings: openSettings,
    closeSettings: closeSettings,
    escapeHtml: escapeHtml
  };
})();
