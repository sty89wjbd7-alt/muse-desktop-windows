"use strict";
const fs = require("fs");

const CREDENTIALS_REFRESH_PROMPT =
  "凭证体检：核对保险库登录、API 连接器和本地令牌的最新状态，更新 credentials.json，只记服务名和状态，不要记录账号、路径、备注或任何明文凭证。";

const STATUS_MAP = {
  "在用": { statusKey: "cred.status.active", tone: "green" },
  "已连接": { statusKey: "cred.status.connected", tone: "green" },
  "已保存": { statusKey: "cred.status.saved", tone: "green" },
  "已登录": { statusKey: "cred.status.loggedIn", tone: "green" },
  "已授权": { statusKey: "cred.status.authorized", tone: "green" },
  "即将到期": { statusKey: "cred.status.expiring", tone: "orange" },
  "已弃用": { statusKey: "cred.status.deprecated", tone: "gray" },
};

function classifyCredentialStatus(status) {
  const s = typeof status === "string" ? status.trim() : String(status || "").trim();
  const hit = Object.prototype.hasOwnProperty.call(STATUS_MAP, s) ? STATUS_MAP[s] : null;
  if (hit) return { statusKey: hit.statusKey, tone: hit.tone };
  return { statusKey: "", tone: "neutral" };
}

// Security boundary: extract ONLY service name, status, and group; drop every other field.
function normalizeCredentialItem(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const name = typeof src.name === "string" ? src.name.trim() : String(src.name || "").trim();
  const status = typeof src.status === "string" ? src.status.trim() : String(src.status || "").trim();
  const rawGroup = typeof src.group === "string" ? src.group.trim() : "";
  const group = rawGroup || "未分组";
  const ungrouped = !rawGroup;
  const cls = classifyCredentialStatus(status);
  return {
    name,
    status,
    statusKey: cls.statusKey,
    tone: cls.tone,
    group,
    ungrouped,
  };
}

function parseCredentialsJson(raw) {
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

  const items = obj.items.map(normalizeCredentialItem).filter((it) => it.name);
  const groupMap = new Map();
  const groups = [];

  for (const it of items) {
    let grp = groupMap.get(it.group);
    if (!grp) {
      grp = {
        name: it.group,
        isUngrouped: !!it.ungrouped,
        items: [],
        count: 0,
      };
      groupMap.set(it.group, grp);
      groups.push(grp);
    }
    grp.items.push(it);
    grp.count++;
  }

  return {
    kind: "ok",
    data: {
      version: typeof obj.version === "number" ? obj.version : 2,
      items,
      groups,
      totalCount: items.length,
    },
  };
}

function createCredentialsStore(filePath) {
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
          data: { version: 2, items: [], groups: [], totalCount: 0 },
        };
      }

      const parsed = parseCredentialsJson(raw);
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
          data: { version: 2, items: [], groups: [], totalCount: 0 },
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
  CREDENTIALS_REFRESH_PROMPT,
  classifyCredentialStatus,
  normalizeCredentialItem,
  parseCredentialsJson,
  createCredentialsStore,
};
