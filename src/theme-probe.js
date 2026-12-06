"use strict";

// Lightweight probe used when barColorMode === "custom" so we only track page light/dark surface colors
// without scanning the entire DOM, Shadow DOM, stylesheets, or capturePage pixels.
const THEME_PROBE_LIGHT = `(() => {
  const bgOf = (el) => { try { return el ? getComputedStyle(el).backgroundColor : ''; } catch (e) { return ''; } };
  return {
    bodyBg: bgOf(document.body),
    childBg: document.body && document.body.firstElementChild ? bgOf(document.body.firstElementChild) : '',
    rootBg: bgOf(document.getElementById('root') || document.getElementById('app')),
    bodyColor: document.body ? getComputedStyle(document.body).color : '',
  };
})()`;

function shouldSkipThemeSample(win) {
  if (!win) return true;
  if (typeof win.isDestroyed === "function" && win.isDestroyed()) return true;
  if (typeof win.isMinimized === "function" && win.isMinimized()) return true;
  if (typeof win.isVisible === "function" && !win.isVisible()) return true;
  return false;
}

function isCustomThemeMode(settings) {
  return Boolean(settings && settings.barColorMode === "custom");
}

function filterJournalRows(rows, filter = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const root = typeof filter.root === "string" ? filter.root.trim() : "";
  const status = typeof filter.status === "string" ? filter.status.trim() : "all";
  const kw = typeof filter.keyword === "string" ? filter.keyword.trim().toLowerCase() : "";

  return list.filter((j) => {
    if (!j || typeof j !== "object") return false;
    const isErr = !j.ok || !!(j.err && String(j.err).trim());
    if (status === "err" && !isErr) return false;
    if (status === "ok" && isErr) return false;
    if (root && String(j.root || "") !== root) return false;
    if (kw) {
      const hay = `${j.tool || ""} ${j.root || ""} ${j.path || ""} ${j.err || ""}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
}

module.exports = {
  THEME_PROBE_LIGHT,
  shouldSkipThemeSample,
  isCustomThemeMode,
  filterJournalRows,
};
