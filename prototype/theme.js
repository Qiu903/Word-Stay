(function () {
  "use strict";
  const THEMES = ["paper", "mint", "sky", "lavender", "peach", "night"];
  const SETTINGS_KEY = "cizhuhui_settings_v3";

  function readTheme() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return null;
      const settings = JSON.parse(raw);
      return settings && settings.theme;
    } catch (err) {
      return null;
    }
  }

  function resolveTheme() {
    let queryTheme = null;
    try {
      queryTheme = new URLSearchParams(window.location.search).get("theme");
    } catch (err) {
      queryTheme = null;
    }
    const saved = readTheme();
    const theme = THEMES.indexOf(queryTheme) >= 0
      ? queryTheme
      : THEMES.indexOf(saved) >= 0 ? saved : "paper";
    document.body.dataset.theme = theme;
    window.__themeFromQuery = Boolean(queryTheme && THEMES.indexOf(queryTheme) >= 0);
    return theme;
  }

  window.resolveTheme = resolveTheme;
  resolveTheme();
})();
