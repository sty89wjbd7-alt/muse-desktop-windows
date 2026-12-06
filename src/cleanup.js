"use strict";
const fs = require("fs");
const path = require("path");

const IMAGE_RE = /\.(png|jpe?g|webp)$/i;
const DAY_MS = 86400000;

function cleanupScreenshots(dir, opts = {}) {
  const enabled = opts.enabled !== false;
  if (!enabled) {
    return { skipped: true, reason: "disabled", deleted: [], kept: 0, errors: [] };
  }
  if (!dir || typeof dir !== "string" || !fs.existsSync(dir)) {
    return { skipped: true, reason: "missing-dir", deleted: [], kept: 0, errors: [] };
  }

  let realDir;
  try {
    realDir = fs.realpathSync(dir);
    const dirStat = fs.lstatSync(realDir);
    if (!dirStat.isDirectory()) {
      return { skipped: true, reason: "not-directory", deleted: [], kept: 0, errors: [] };
    }
  } catch (err) {
    return { skipped: true, reason: "stat-failed", deleted: [], kept: 0, errors: [err.message] };
  }

  const maxDays = Number.isFinite(Number(opts.maxDays)) ? Math.max(0, Math.floor(Number(opts.maxDays))) : 30;
  const maxCount = Number.isFinite(Number(opts.maxCount)) ? Math.max(0, Math.floor(Number(opts.maxCount))) : 200;
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();

  let entries;
  try {
    entries = fs.readdirSync(realDir);
  } catch (err) {
    return { skipped: true, reason: "readdir-failed", deleted: [], kept: 0, errors: [err.message] };
  }

  const files = [];
  const errors = [];
  for (const name of entries) {
    if (!IMAGE_RE.test(name)) continue;
    const full = path.join(realDir, name);
    if (path.dirname(path.resolve(full)) !== realDir) continue;
    try {
      const lst = fs.lstatSync(full);
      if (lst.isSymbolicLink() || !lst.isFile()) continue;
      files.push({ name, full, mtimeMs: lst.mtimeMs });
    } catch (err) {
      errors.push(`${name}: ${err.message}`);
    }
  }

  files.sort((a, b) => {
    if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
    return b.name.localeCompare(a.name);
  });

  const deleted = [];
  let kept = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const tooOld = maxDays > 0 && (nowMs - f.mtimeMs) > maxDays * DAY_MS;
    const overLimit = maxCount > 0 && i >= maxCount;
    if (tooOld || overLimit) {
      try {
        if (path.dirname(path.resolve(f.full)) !== realDir) {
          errors.push(`${f.name}: escaped directory`);
          continue;
        }
        const lst = fs.lstatSync(f.full);
        if (lst.isSymbolicLink() || !lst.isFile()) continue;
        fs.unlinkSync(f.full);
        deleted.push(f.name);
      } catch (err) {
        errors.push(`${f.name}: ${err.message}`);
      }
    } else {
      kept++;
    }
  }

  return { skipped: false, deleted, kept, errors };
}

module.exports = {
  cleanupScreenshots,
};
