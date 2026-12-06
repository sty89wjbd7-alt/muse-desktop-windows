"use strict";

function extractShotDiagMeta(shot, currentSettings) {
  const s = shot && typeof shot === "object" ? shot : {};
  const cfg = currentSettings && typeof currentSettings === "object" ? currentSettings : {};
  return {
    source: typeof s.source === "string" && s.source ? s.source : "unknown",
    hideEnabled: typeof s.hideEnabled === "boolean" ? s.hideEnabled : cfg.hideOnCapture !== false,
    compatMode: typeof s.compatMode === "boolean" ? s.compatMode : !!cfg.hideCompatMode,
  };
}

function formatCaptureDiagError(shot, currentSettings, err) {
  const meta = extractShotDiagMeta(shot, currentSettings);
  return {
    ok: false,
    source: meta.source,
    hideEnabled: meta.hideEnabled,
    compatMode: meta.compatMode,
    error: err && err.message ? err.message : String(err || "unknown error"),
  };
}

const L = require("./locales");
const DEFAULT_CLIPBOARD_TEMPLATE = L.DICT.zh["clip.template"];
const DEFAULT_CLIPBOARD_MAX_CHARS = 8000;
const CLIPBOARD_TOKENS = ["<剪贴板>", "<clipboard>", "<クリップボード>"];

function formatClipboardPrompt(rawText, opts = {}) {
  const str = typeof rawText === "string" ? rawText : String(rawText || "");
  const trimmed = str.trim();
  if (!trimmed) {
    return { empty: true, text: "", truncated: false, originalLength: 0 };
  }
  const maxChars = Number.isFinite(Number(opts.maxChars)) && Number(opts.maxChars) > 0
    ? Math.floor(Number(opts.maxChars))
    : DEFAULT_CLIPBOARD_MAX_CHARS;
  let body = str.replace(/\r\n/g, "\n").trim();
  const originalLength = body.length;
  let truncated = false;
  if (body.length > maxChars) {
    body = body.slice(0, maxChars) + "\n" + (typeof opts.truncMark === "string" && opts.truncMark ? opts.truncMark : L.DICT.zh["clip.truncMark"]);
    truncated = true;
  }
  if (!opts.useTemplate) {
    return { empty: false, text: body, truncated, originalLength };
  }
  const tplRaw = typeof opts.template === "string" && opts.template.trim()
    ? opts.template
    : DEFAULT_CLIPBOARD_TEMPLATE;
  const token = CLIPBOARD_TOKENS.find((tk) => tplRaw.includes(tk));
  const text = token
    ? tplRaw.split(token).join(body)
    : `${tplRaw.replace(/\s+$/, "")}\n${body}`;
  return { empty: false, text, truncated, originalLength };
}

module.exports = {
  DEFAULT_CLIPBOARD_TEMPLATE,
  DEFAULT_CLIPBOARD_MAX_CHARS,
  CLIPBOARD_TOKENS,
  extractShotDiagMeta,
  formatCaptureDiagError,
  formatClipboardPrompt,
};
