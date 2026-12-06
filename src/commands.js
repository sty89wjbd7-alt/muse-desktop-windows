"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./locales");

const DEFAULT_COMMANDS = defaultCommandsFor("zh");

function defaultCommandsFor(lang) {
  const t = L.makeT(lang || "en");
  return [
    { label: t("cmd.sync"), text: t("cmd.sync") },
    { label: t("cmd.radarLabel"), text: t("prompt.radarRefresh") },
    { label: t("cmd.logProgress"), text: t("cmd.logProgressText") },
    { label: t("cmd.audit"), text: t("cmd.auditText") },
  ];
}

function writeFileAtomicUtf8(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, "utf8");
  fs.renameSync(tmpPath, filePath);
}

function normalizeCommandEntry(raw) {
  if (typeof raw === "string") {
    const text = raw.trim();
    if (!text) return null;
    return { label: text, text };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const text = typeof raw.text === "string"
    ? raw.text.trim()
    : (typeof raw.prompt === "string" ? raw.prompt.trim() : "");
  if (!text) return null;
  const label = typeof raw.label === "string" && raw.label.trim()
    ? raw.label.trim()
    : (typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : text);
  return { label, text };
}

function isDefaultCommandSet(commands) {
  if (!Array.isArray(commands) || !commands.length) return false;
  return L.LANGS.some((lang) => {
    const defaults = defaultCommandsFor(lang);
    if (commands.length !== defaults.length) return false;
    return commands.every((c, i) => c && c.label === defaults[i].label && c.text === defaults[i].text);
  });
}

function loadOrInitCommands(filePath, lang) {
  const defaults = defaultCommandsFor(lang || "zh");
  const tr = L.makeT(lang || "zh");
  if (!filePath) {
    return { filePath: "", commands: defaults, warning: "" };
  }
  if (!fs.existsSync(filePath)) {
    try {
      writeFileAtomicUtf8(filePath, JSON.stringify(defaults, null, 2) + "\n");
    } catch (_) {}
    return { filePath, commands: defaults, warning: "" };
  }
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const cleaned = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
    const parsed = JSON.parse(cleaned);
    const arr = Array.isArray(parsed)
      ? parsed
      : (parsed && typeof parsed === "object" && Array.isArray(parsed.commands) ? parsed.commands : null);
    if (!arr) {
      return { filePath, commands: defaults, warning: tr("cmd.warnFormat") };
    }
    const commands = arr.map(normalizeCommandEntry).filter(Boolean);
    const usingDefaults = commands.length === 0 || isDefaultCommandSet(commands);
    return {
      filePath,
      commands: usingDefaults ? defaults : commands,
      warning: commands.length ? "" : tr("cmd.warnEmpty"),
    };
  } catch (_) {
    return { filePath, commands: defaults, warning: tr("cmd.warnParse") };
  }
}

module.exports = {
  DEFAULT_COMMANDS,
  defaultCommandsFor,
  isDefaultCommandSet,
  normalizeCommandEntry,
  loadOrInitCommands,
};
