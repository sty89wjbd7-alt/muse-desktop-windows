"use strict";
const fs = require("fs");
const { classifyStatus } = require("./panel-list");

function isUpdatedAtStale(updatedAt, nowDate = new Date()) {
  if (typeof updatedAt !== "string") return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(updatedAt.trim());
  if (!m) return false;
  const y = Number(m[1]);
  const mon = Number(m[2]);
  const d = Number(m[3]);
  const updatedMs = Date.UTC(y, mon - 1, d);
  const check = new Date(updatedMs);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== mon - 1 ||
    check.getUTCDate() !== d
  ) {
    return false;
  }
  const todayMs = Date.UTC(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate()
  );
  const diffDays = Math.floor((todayMs - updatedMs) / 86400000);
  return diffDays > 3;
}

function percentTone(remainingPercent) {
  if (remainingPercent === null || remainingPercent === undefined) return "";
  if (remainingPercent >= 50) return "accent";
  if (remainingPercent >= 20) return "orange";
  return "red";
}

function normalizeRadarItem(raw, nowDate = new Date()) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const name = typeof src.name === "string" ? src.name : String(src.name || "");
  const badge = typeof src.badge === "string" ? src.badge : String(src.badge || "");
  const detail = typeof src.detail === "string" ? src.detail : String(src.detail || "");
  let remainingPercent = null;
  if (
    src.remainingPercent !== null &&
    src.remainingPercent !== undefined &&
    typeof src.remainingPercent === "number" &&
    Number.isFinite(src.remainingPercent)
  ) {
    remainingPercent = Math.min(100, Math.max(0, src.remainingPercent));
  }
  const updatedAt = typeof src.updatedAt === "string" ? src.updatedAt.trim() : "";
  const resetsAt = typeof src.resetsAt === "string" && src.resetsAt.trim() ? src.resetsAt.trim() : null;
  const status = src.status === "failed" ? "failed" : "ok";
  return {
    name,
    badge,
    badgeTone: classifyStatus(badge),
    detail,
    remainingPercent,
    percentTone: percentTone(remainingPercent),
    updatedAt,
    resetsAt,
    status,
    stale: isUpdatedAtStale(updatedAt, nowDate),
  };
}

function parseRadarJson(raw, nowDate = new Date()) {
  if (typeof raw !== "string") {
    return { kind: "invalid", error: "not-string" };
  }
  const cleaned = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  if (!cleaned.trim()) {
    return { kind: "invalid", error: "empty" };
  }
  let obj;
  try {
    obj = JSON.parse(cleaned);
  } catch (err) {
    return { kind: "invalid", error: err && err.message ? err.message : "parse-error" };
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj) || !Array.isArray(obj.items)) {
    return { kind: "invalid", error: "invalid-shape" };
  }
  return {
    kind: "ok",
    data: {
      version: typeof obj.version === "number" ? obj.version : 1,
      items: obj.items.map((it) => normalizeRadarItem(it, nowDate)),
    },
  };
}

function createRadarStore(filePath) {
  let lastValid = null;

  return {
    readState(nowDate = new Date()) {
      if (!filePath || !fs.existsSync(filePath)) {
        lastValid = null;
        return { status: "missing", filePath, warning: "", mtimeMs: null, data: null };
      }
      let mtimeMs = null;
      try { mtimeMs = fs.statSync(filePath).mtimeMs; } catch (_) {}
      let raw = "";
      try {
        raw = fs.readFileSync(filePath, "utf8");
      } catch (err) {
        if (lastValid) {
          return {
            status: "error",
            filePath,
            warning: "格式异常，保留上一版",
            warningKey: "warn.formatKeep",
            mtimeMs,
            data: lastValid,
          };
        }
        return {
          status: "error",
          filePath,
          warning: "读取失败",
          warningKey: "warn.readFail",
          mtimeMs,
          data: { version: 1, items: [] },
        };
      }

      const parsed = parseRadarJson(raw, nowDate);
      if (parsed.kind !== "ok") {
        if (lastValid) {
          return {
            status: "error",
            filePath,
            warning: "格式异常，保留上一版",
            warningKey: "warn.formatKeep",
            mtimeMs,
            data: lastValid,
          };
        }
        return {
          status: "error",
          filePath,
          warning: "格式异常",
          warningKey: "warn.format",
          mtimeMs,
          data: { version: 1, items: [] },
        };
      }
      lastValid = parsed.data;
      return {
        status: "ok",
        filePath,
        warning: "",
        mtimeMs,
        data: parsed.data,
      };
    },
  };
}

function formatTimeAgo(updatedAt, mtimeMs = null, nowMs = Date.now()) {
  let updatedMs = NaN;
  if (typeof updatedAt === "string" && updatedAt.trim()) {
    const trimmed = updatedAt.trim();
    if (/[T ]\d{2}:\d{2}/.test(trimmed)) {
      updatedMs = Date.parse(trimmed);
    }
  }
  if (!Number.isFinite(updatedMs) && typeof mtimeMs === "number" && Number.isFinite(mtimeMs)) {
    updatedMs = mtimeMs;
  }
  if (!Number.isFinite(updatedMs) && typeof updatedAt === "string" && updatedAt.trim()) {
    updatedMs = Date.parse(updatedAt.trim());
  }
  if (!Number.isFinite(updatedMs)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - updatedMs) / 1000));
  if (diffSec < 60) return "刚刚更新";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前更新`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} 小时前更新`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays} 天前更新`;
}

function formatResetCountdown(resetsAt, nowMs = Date.now()) {
  if (typeof resetsAt !== "string" || !resetsAt.trim()) return "";
  const targetMs = Date.parse(resetsAt.trim());
  if (!Number.isFinite(targetMs)) return "";
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return "已重置，待刷新";
  const totalMins = Math.floor(diffMs / 60000);
  if (totalMins < 60) {
    return `距重置还剩 ${Math.max(1, totalMins)} 分`;
  }
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return `距重置还剩 ${hours} 小时 ${mins} 分`;
}

function formatRadarTooltip(item, mtimeMs = null, nowMs = Date.now()) {
  if (!item || typeof item !== "object") return "";
  const parts = [];
  const ago = formatTimeAgo(item.updatedAt, mtimeMs, nowMs);
  if (ago) parts.push(ago);
  const reset = formatResetCountdown(item.resetsAt, nowMs);
  if (reset) parts.push(reset);
  return parts.join(" · ");
}

function evaluateRadarNotifications(items, opts = {}) {
  const rawThreshold = Number(opts.threshold);
  const threshold = Number.isFinite(rawThreshold) ? Math.min(100, Math.max(0, rawThreshold)) : 20;
  const lowEnabled = opts.lowEnabled !== false;
  const fullEnabled = opts.fullEnabled !== false;
  const prevState = opts.prevState && typeof opts.prevState === "object" ? opts.prevState : {};
  const prevItems = prevState.items && typeof prevState.items === "object" ? prevState.items : {};

  const nextItems = {};
  for (const [k, v] of Object.entries(prevItems)) {
    if (v && typeof v === "object") nextItems[k] = { ...v };
  }

  const events = [];
  let stateChanged = false;
  const tr = typeof opts.t === "function" ? opts.t : null;

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || !item.name) continue;
    const key = item.name;
    const prev = prevItems[key] && typeof prevItems[key] === "object" ? prevItems[key] : {};
    const prevLowAlerted = Boolean(prev.lowAlerted);
    const prevFullAlerted = Boolean(prev.fullAlerted);
    const prevLastPercent = typeof prev.lastPercent === "number" && Number.isFinite(prev.lastPercent)
      ? prev.lastPercent
      : null;

    if (typeof item.remainingPercent !== "number" || !Number.isFinite(item.remainingPercent)) {
      if (!nextItems[key]) {
        nextItems[key] = { lowAlerted: prevLowAlerted, fullAlerted: prevFullAlerted, lastPercent: prevLastPercent };
      }
      continue;
    }

    const pct = Math.min(100, Math.max(0, item.remainingPercent));
    let nextLowAlerted = prevLowAlerted;
    let nextFullAlerted = prevFullAlerted;

    if (pct < threshold) {
      if (!prevLowAlerted) {
        if (lowEnabled) {
          events.push({
            type: "low",
            name: key,
            remainingPercent: pct,
            threshold,
            title: tr ? tr("radar.notifyLowTitle", { name: key }) : `Muse 额度预警：${key}`,
            body: tr ? tr("radar.notifyLowBody", { pct, threshold }) : `剩余额度已降至 ${pct}%（低于阈值 ${threshold}%）`,
          });
        }
        nextLowAlerted = true;
      }
    } else {
      nextLowAlerted = false;
    }

    if (pct === 100) {
      if (prevLastPercent !== null && prevLastPercent < 100 && !prevFullAlerted) {
        if (fullEnabled) {
          events.push({
            type: "full",
            name: key,
            remainingPercent: 100,
            threshold,
            title: tr ? tr("radar.notifyFullTitle", { name: key }) : `Muse 额度已回满：${key}`,
            body: tr ? tr("radar.notifyFullBody") : `剩余额度已恢复至 100%`,
          });
        }
        nextFullAlerted = true;
      }
    } else {
      nextFullAlerted = false;
    }

    if (
      !prevItems[key] ||
      nextLowAlerted !== prevLowAlerted ||
      nextFullAlerted !== prevFullAlerted ||
      pct !== prevLastPercent
    ) {
      stateChanged = true;
    }
    nextItems[key] = {
      lowAlerted: nextLowAlerted,
      fullAlerted: nextFullAlerted,
      lastPercent: pct,
    };
  }

  return {
    events,
    stateChanged,
    nextState: { items: nextItems },
  };
}

module.exports = {
  isUpdatedAtStale,
  percentTone,
  normalizeRadarItem,
  parseRadarJson,
  createRadarStore,
  formatTimeAgo,
  formatResetCountdown,
  formatRadarTooltip,
  evaluateRadarNotifications,
};
