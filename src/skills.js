"use strict";
const fs = require("fs");

const SKILLS_REFRESH_PROMPT =
  "技能体检：重新扫描系统技能与自定义技能目录，按最新结果更新 skills.json（新增的补一句话说明，消失的移除）；同时排查自定义技能里的功能重复、互相抢活和体积异常，先列优化清单等我点头，不要自动删除或合并任何技能。";

function buildSkillArchivePrompt(name) {
  const safeName = String(name || "").trim();
  return `归档自定义技能 ${safeName}：先向我确认，确认后把该技能目录移入 ~/workspace/skill-archive/ 备份并从 skills.json 移除该条，不要直接删除。`;
}

function normalizeSkillItem(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const name = typeof src.name === "string" ? src.name.trim() : String(src.name || "").trim();
  const note = typeof src.note === "string" ? src.note.trim() : String(src.note || "").trim();
  const rawGroup = typeof src.group === "string" ? src.group.trim() : "";
  const group = rawGroup || "未分组";
  const ungrouped = !rawGroup;
  const rawKind = typeof src.kind === "string" ? src.kind.trim().toLowerCase() : "";
  const kind = rawKind === "custom" ? "custom" : "system";
  const updatedAt = typeof src.updatedAt === "string" ? src.updatedAt.trim() : "";
  return {
    name,
    note,
    group,
    ungrouped,
    kind,
    updatedAt,
  };
}

function parseSkillsJson(raw) {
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

  const items = obj.items.map(normalizeSkillItem).filter((it) => it.name);
  const groupMap = new Map();
  const groups = [];
  let systemCount = 0;
  let customCount = 0;

  for (const it of items) {
    if (it.kind === "custom") customCount++;
    else systemCount++;

    let grp = groupMap.get(it.group);
    if (!grp) {
      grp = {
        name: it.group,
        isUngrouped: !!it.ungrouped,
        items: [],
        count: 0,
        systemCount: 0,
        customCount: 0,
      };
      groupMap.set(it.group, grp);
      groups.push(grp);
    }
    grp.items.push(it);
    grp.count++;
    if (it.kind === "custom") grp.customCount++;
    else grp.systemCount++;
  }

  return {
    kind: "ok",
    data: {
      version: typeof obj.version === "number" ? obj.version : 1,
      items,
      groups,
      totalCount: items.length,
      systemCount,
      customCount,
    },
  };
}

function createSkillsStore(filePath) {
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
          data: { version: 1, items: [], groups: [], totalCount: 0, systemCount: 0, customCount: 0 },
        };
      }

      const parsed = parseSkillsJson(raw);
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
          data: { version: 1, items: [], groups: [], totalCount: 0, systemCount: 0, customCount: 0 },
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
  SKILLS_REFRESH_PROMPT,
  buildSkillArchivePrompt,
  normalizeSkillItem,
  parseSkillsJson,
  createSkillsStore,
};
