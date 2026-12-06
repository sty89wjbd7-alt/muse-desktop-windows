"use strict";
const fs = require("fs");

function isSafeHttpUrl(url) {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch (_) {
    return false;
  }
}

function normalizeRepoItem(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const name = typeof src.name === "string" ? src.name.trim() : String(src.name || "").trim();
  const repoPath = typeof src.path === "string" ? src.path.trim() : String(src.path || "").trim();
  const url = isSafeHttpUrl(src.url) ? src.url.trim() : "";
  const rawSize = typeof src.sizeMB === "number" ? src.sizeMB : Number(src.sizeMB);
  const sizeMB = Number.isFinite(rawSize) && rawSize >= 0 ? rawSize : 0;
  const rawGroup = typeof src.group === "string" ? src.group.trim() : "";
  const group = rawGroup || "未分组";
  const ungrouped = !rawGroup;
  const note = typeof src.note === "string" ? src.note.trim() : String(src.note || "").trim();
  const updatedAt = typeof src.updatedAt === "string" ? src.updatedAt.trim() : "";
  return {
    name,
    path: repoPath,
    url,
    sizeMB,
    group,
    ungrouped,
    note,
    updatedAt,
  };
}

function formatTotalGB(totalSizeMB) {
  const mb = Number.isFinite(Number(totalSizeMB)) && Number(totalSizeMB) > 0 ? Number(totalSizeMB) : 0;
  return (mb / 1024).toFixed(1) + " GB";
}

function formatRepoSizeMB(sizeMB) {
  const mb = Number.isFinite(Number(sizeMB)) && Number(sizeMB) > 0 ? Number(sizeMB) : 0;
  if (mb >= 1024) {
    return (mb / 1024).toFixed(2).replace(/\.?0+$/, "") + " GB";
  }
  if (mb >= 10) {
    return Math.round(mb) + " MB";
  }
  return Number(mb.toFixed(1)) + " MB";
}

function parseReposJson(raw) {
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

  const items = obj.items.map(normalizeRepoItem).filter((it) => it.name || it.path);
  const groupMap = new Map();
  const groups = [];
  let totalSizeMB = 0;

  for (const it of items) {
    totalSizeMB += it.sizeMB;
    let grp = groupMap.get(it.group);
    if (!grp) {
      grp = { name: it.group, isUngrouped: !!it.ungrouped, items: [], count: 0, sizeMB: 0 };
      groupMap.set(it.group, grp);
      groups.push(grp);
    }
    grp.items.push(it);
    grp.count++;
    grp.sizeMB += it.sizeMB;
  }

  return {
    kind: "ok",
    data: {
      version: typeof obj.version === "number" ? obj.version : 1,
      items,
      groups,
      totalCount: items.length,
      totalSizeMB,
    },
  };
}

function createReposStore(filePath) {
  let lastValid = null;

  return {
    readState() {
      if (!filePath || !fs.existsSync(filePath)) {
        lastValid = null;
        return { status: "missing", filePath, warning: "", mtimeMs: null, data: null };
      }
      let mtimeMs = null;
      try { mtimeMs = fs.statSync(filePath).mtimeMs; } catch (_) {}
      let raw = "";
      try {
        raw = fs.readFileSync(filePath, "utf8");
      } catch (_) {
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
          data: { version: 1, items: [], groups: [], totalCount: 0, totalSizeMB: 0 },
        };
      }

      const parsed = parseReposJson(raw);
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
          data: { version: 1, items: [], groups: [], totalCount: 0, totalSizeMB: 0 },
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

module.exports = {
  isSafeHttpUrl,
  normalizeRepoItem,
  formatTotalGB,
  formatRepoSizeMB,
  parseReposJson,
  createReposStore,
};
