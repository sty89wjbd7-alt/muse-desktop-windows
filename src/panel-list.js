"use strict";
const fs = require("fs");
const path = require("path");

function classifyStatus(status) {
  const s = String(status || "");
  if (!s) return "";
  if (/完成|已交付|\b(done|complete[d]?|delivered|shipped)\b|完了|完成済|納品済/i.test(s)) return "green";
  if (/急|到期|逾期|\b(urgent|overdue|due)\b|締切|期限切れ|緊急/i.test(s)) return "red";
  if (/推进|进行|在跑|\b(in progress|doing|running|wip)\b|進行中|対応中/i.test(s)) return "blue";
  if (/等|待|暂停|\b(waiting|pending|paused|on hold|blocked)\b|保留|待機|一時停止/i.test(s)) return "gray";
  return "neutral";
}

function splitLinesWithOffsets(raw) {
  const lines = [];
  let pos = raw.startsWith("\uFEFF") ? 1 : 0;
  const len = raw.length;
  while (pos < len) {
    const start = pos;
    let end = pos;
    while (end < len && raw[end] !== "\n" && raw[end] !== "\r") end++;
    const text = raw.slice(start, end);
    let eol = "";
    if (end < len) {
      if (raw[end] === "\r" && raw[end + 1] === "\n") eol = "\r\n";
      else eol = raw[end];
    }
    lines.push({ text, eol, start, end });
    pos = end + eol.length;
  }
  return lines;
}

function parsePanelMarkdown(raw) {
  if (typeof raw !== "string") return { kind: "empty" };
  const stripped = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  if (!stripped.trim()) return { kind: "empty" };

  const lines = splitLinesWithOffsets(raw);
  let title = "";
  const briefLines = [];
  const sections = [];
  let curSection = null;
  let curItem = null;

  for (const line of lines) {
    const t = line.text;

    // Top-level heading: # Title (first only, before or outside sections)
    if (!curSection) {
      const hm = /^#\s+(.+)$/.exec(t);
      if (hm && !t.startsWith("##")) {
        if (!title) {
          title = hm[1].trim();
          continue;
        }
      }
    }

    // Section heading: ## Section
    const sm = /^##\s+(.+)$/.exec(t);
    if (sm && !t.startsWith("###")) {
      curItem = null;
      curSection = {
        index: sections.length,
        title: sm[1].trim(),
        items: [],
      };
      sections.push(curSection);
      continue;
    }

    // Before first section: brief paragraph
    if (!curSection) {
      if (t.trim()) briefLines.push(t.trim());
      continue;
    }

    // Indented continuation under an item
    if (curItem && /^[ \t]+/.test(t)) {
      const dm = /^[ \t]+>\s*(?:指令|directive|指示)[：:]\s*(.+)$/i.exec(t);
      if (dm) {
        curItem.directive = dm[1].trim();
        continue;
      }
      const pm = /^[ \t]+(?!>)(.+)$/.exec(t);
      if (pm) {
        const body = pm[1].trim();
        if (body && !curItem.hasInlineDesc) {
          curItem.desc = curItem.desc ? curItem.desc + "\n" + body : body;
        }
        continue;
      }
      if (!t.trim()) {
        curItem = null;
      }
      continue;
    }

    // Top-level list item inside section: - ...
    const lm = /^(-\s+)(.*)$/.exec(t);
    if (lm) {
      const dashPrefix = lm[1];
      let rest = lm[2];
      let isTodo = false;
      let checked = false;
      let boxAbsStart = -1;
      let boxAbsEnd = -1;

      const cm = /^\[([ xX]?)\](?:\s+(.*)|$)/.exec(rest);
      if (cm) {
        isTodo = true;
        checked = cm[1].toLowerCase() === "x";
        boxAbsStart = line.start + dashPrefix.length;
        boxAbsEnd = boxAbsStart + cm[1].length + 2;
        rest = (cm[2] || "").trim();
      } else {
        rest = rest.trim();
      }

      let left = rest;
      let inlineDesc = "";
      const em = /^(.*?)\s+—\s+(.+)$/.exec(rest);
      if (em) {
        left = em[1];
        inlineDesc = em[2].trim();
      }

      let itemTitle = left.trim();
      let status = "";
      let tone = "";
      const st = /^(.*?)\s*【([^】]+)】\s*$/.exec(left);
      if (st) {
        itemTitle = st[1].trim();
        status = st[2].trim();
        tone = classifyStatus(status);
      }

      if (!itemTitle && !status && !inlineDesc) {
        curItem = null;
        continue;
      }

      curItem = {
        sectionIndex: curSection.index,
        itemIndex: curSection.items.length,
        isTodo,
        checked,
        title: itemTitle,
        status,
        tone,
        desc: inlineDesc,
        hasInlineDesc: !!inlineDesc,
        directive: "",
        prompt: "",
        rawLine: t,
        boxAbsStart,
        boxAbsEnd,
      };
      curSection.items.push(curItem);
      continue;
    }

    // Blank line or unrecognized text closes item continuation
    if (!t.trim()) {
      curItem = null;
    }
  }

  let totalItems = 0;
  for (const sec of sections) {
    for (const item of sec.items) {
      totalItems++;
      item.prompt = item.directive || (item.desc ? `${item.title} — ${item.desc}` : item.title);
    }
  }

  if (sections.length === 0 || totalItems === 0) {
    return { kind: "invalid" };
  }

  return {
    kind: "ok",
    title,
    brief: briefLines.join("\n"),
    sections,
  };
}

function toggleCheckboxInFile(filePath, target) {
  const { sectionIndex, itemIndex, rawLine, checked } = target || {};
  let raw;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    return { ok: false, reason: "read-failed", error: err.message };
  }
  const parsed = parsePanelMarkdown(raw);
  if (parsed.kind !== "ok") {
    return { ok: false, reason: "invalid" };
  }
  const sec = parsed.sections[sectionIndex];
  const item = sec && sec.items[itemIndex];
  if (!item || !item.isTodo || item.rawLine !== rawLine || item.boxAbsStart < 0) {
    return { ok: false, reason: "changed" };
  }

  const replacement = checked ? "[x]" : "[ ]";
  const nextRaw = raw.slice(0, item.boxAbsStart) + replacement + raw.slice(item.boxAbsEnd);
  const dir = path.dirname(filePath);
  const tmp = path.join(dir, `.panel.md.tmp.${process.pid}.${Date.now()}`);
  try {
    fs.writeFileSync(tmp, nextRaw, "utf8");
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (_) {}
    return { ok: false, reason: "write-failed", error: err.message };
  }
  return { ok: true };
}

module.exports = {
  classifyStatus,
  parsePanelMarkdown,
  toggleCheckboxInFile,
};
