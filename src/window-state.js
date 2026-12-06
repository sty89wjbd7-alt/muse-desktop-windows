"use strict";

const DEFAULT_WINDOW_STATE = { width: 1320, height: 840, maximized: false };
const DEFAULT_PANEL_WIDTH = 408;
const MIN_WIN_WIDTH = 900;
const MIN_WIN_HEIGHT = 560;
const MIN_PANEL_WIDTH = 300;
const MAX_PANEL_WIDTH = 680;

function isFiniteNum(v) {
  return typeof v === "number" && Number.isFinite(v);
}

function workAreaOf(display) {
  if (!display || typeof display !== "object") return null;
  const wa = display.workArea || display.bounds;
  if (!wa || !isFiniteNum(wa.x) || !isFiniteNum(wa.y) || !isFiniteNum(wa.width) || !isFiniteNum(wa.height)) {
    return null;
  }
  return wa;
}

function hasVisibleIntersection(rect, area) {
  const ix1 = Math.max(rect.x, area.x);
  const iy1 = Math.max(rect.y, area.y);
  const ix2 = Math.min(rect.x + rect.width, area.x + area.width);
  const iy2 = Math.min(rect.y + rect.height, area.y + area.height);
  const iw = ix2 - ix1;
  const ih = iy2 - iy1;
  const topVisible = rect.y >= area.y - 20 && rect.y <= area.y + area.height - 40;
  return iw >= 100 && ih >= 60 && topVisible;
}

function sanitizeWindowBounds(saved, displays, primaryDisplay) {
  const primary = workAreaOf(primaryDisplay) || { x: 0, y: 0, width: 1440, height: 900 };
  const areaList = (Array.isArray(displays) ? displays : [])
    .map(workAreaOf)
    .filter(Boolean);
  if (!areaList.length) areaList.push(primary);

  const raw = saved && typeof saved === "object" ? saved : {};
  const maximized = !!raw.maximized;

  const targetW = isFiniteNum(raw.width) ? Math.round(raw.width) : DEFAULT_WINDOW_STATE.width;
  const targetH = isFiniteNum(raw.height) ? Math.round(raw.height) : DEFAULT_WINDOW_STATE.height;

  const clampToArea = (w, h, area) => ({
    width: Math.min(Math.max(Math.min(MIN_WIN_WIDTH, area.width), w), area.width),
    height: Math.min(Math.max(Math.min(MIN_WIN_HEIGHT, area.height), h), area.height),
  });

  if (isFiniteNum(raw.x) && isFiniteNum(raw.y)) {
    const candidate = {
      x: Math.round(raw.x),
      y: Math.round(raw.y),
      width: Math.max(MIN_WIN_WIDTH, targetW),
      height: Math.max(MIN_WIN_HEIGHT, targetH),
    };
    const matched = areaList.find((a) => hasVisibleIntersection(candidate, a));
    if (matched) {
      const sz = clampToArea(candidate.width, candidate.height, matched);
      const x = Math.min(Math.max(candidate.x, matched.x), matched.x + matched.width - Math.min(sz.width, 160));
      const y = Math.min(Math.max(candidate.y, matched.y), matched.y + matched.height - 60);
      return { x: Math.round(x), y: Math.round(y), width: sz.width, height: sz.height, maximized, fallback: false };
    }
  }

  const sz = clampToArea(targetW, targetH, primary);
  const cx = primary.x + Math.max(0, Math.round((primary.width - sz.width) / 2));
  const cy = primary.y + Math.max(0, Math.round((primary.height - sz.height) / 2));
  return { x: cx, y: cy, width: sz.width, height: sz.height, maximized, fallback: true };
}

function clampPanelWidth(w) {
  const n = Number(w);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_PANEL_WIDTH;
  return Math.min(MAX_PANEL_WIDTH, Math.max(MIN_PANEL_WIDTH, Math.round(n)));
}

const { isSafeHttpUrl } = require("./app-config");

function normalizeQuickLinks(raw, desktopPath, desktopLabel, repoUrl = "") {
  const defaults = [
    { label: desktopLabel || "桌面", type: "folder", target: desktopPath || "" },
  ];
  if (isSafeHttpUrl(repoUrl)) {
    defaults.push({ label: "GitHub", type: "url", target: String(repoUrl).trim() });
  }
  if (!Array.isArray(raw) || !raw.length) return defaults;
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const label = typeof item.label === "string" ? item.label.trim() : "";
    const type = item.type === "folder" || item.type === "url" ? item.type : "";
    const target = typeof item.target === "string" ? item.target.trim() : "";
    if (!label || !type || !target) continue;
    if (type === "url" && !isSafeHttpUrl(target)) continue;
    out.push({ label, type, target });
  }
  return out.length ? out : defaults;
}

module.exports = {
  DEFAULT_WINDOW_STATE,
  DEFAULT_PANEL_WIDTH,
  sanitizeWindowBounds,
  clampPanelWidth,
  normalizeQuickLinks,
};
