"use strict";
const fs = require("fs");
const path = require("path");

const SEMANTIC_MAP = {
  "sem-desktop": "desktop",
  "sem-documents": "documents",
  "sem-downloads": "downloads",
  "sem-other": "other",
};

function writeFileAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  fs.writeFileSync(tmpPath, content, "utf8");
  fs.renameSync(tmpPath, filePath);
}

function getAllSemanticShorts() {
  return ["desktop", "documents", "downloads", "other"];
}

function buildChipListFromState(settings, authzDoc) {
  const pausedSemantic = new Set(Array.isArray(settings.pausedSemanticRoots) ? settings.pausedSemanticRoots : []);
  const activeSemantic = new Set(
    authzDoc && authzDoc.authorization && Array.isArray(authzDoc.authorization.semanticRoots)
      ? authzDoc.authorization.semanticRoots
      : []
  );
  const semLabels = {
    desktop: "Desktop",
    documents: "Documents",
    downloads: "Downloads",
    other: "User folder",
  };
  const chips = [];
  for (const short of getAllSemanticShorts()) {
    const enabled = activeSemantic.has(short) && !pausedSemantic.has(short);
    const isPaused = pausedSemantic.has(short);
    if (enabled || isPaused) {
      chips.push({
        id: `sem-${short}`,
        short,
        name: semLabels[short],
        kind: "semantic",
        enabled,
        paused: isPaused,
      });
    }
  }
  const activeCustom = new Map();
  if (authzDoc && authzDoc.authorization && Array.isArray(authzDoc.authorization.customRoots)) {
    for (const cr of authzDoc.authorization.customRoots) {
      if (cr && cr.id) activeCustom.set(cr.id, cr);
    }
  }
  const seenCustom = new Set();
  for (const r of Array.isArray(settings.roots) ? settings.roots : []) {
    if (!r || !r.id) continue;
    seenCustom.add(r.id);
    const paused = Boolean(r.paused);
    const enabled = !paused && activeCustom.has(r.id);
    chips.push({
      id: r.id,
      name: r.name || path.basename(r.path || r.id),
      path: r.path || "",
      kind: "custom",
      enabled,
      paused,
    });
  }
  for (const [id, cr] of activeCustom.entries()) {
    if (seenCustom.has(id)) continue;
    chips.push({
      id,
      name: cr.name || path.basename(cr.path || id),
      path: cr.path || "",
      kind: "custom",
      enabled: true,
      paused: false,
    });
  }
  return chips;
}

function toggleRootState(settings, rootId, authzDoc) {
  const pausedSemantic = new Set(Array.isArray(settings.pausedSemanticRoots) ? settings.pausedSemanticRoots : []);
  if (Object.prototype.hasOwnProperty.call(SEMANTIC_MAP, rootId)) {
    const short = SEMANTIC_MAP[rootId];
    if (pausedSemantic.has(short)) {
      pausedSemantic.delete(short);
      settings.pausedSemanticRoots = Array.from(pausedSemantic);
      return { toggled: true, kind: "semantic", id: rootId, paused: false };
    }
    pausedSemantic.add(short);
    settings.pausedSemanticRoots = Array.from(pausedSemantic);
    return { toggled: true, kind: "semantic", id: rootId, paused: true };
  }

  const roots = Array.isArray(settings.roots) ? settings.roots : [];
  let target = roots.find((r) => r && r.id === rootId);
  if (!target && authzDoc && authzDoc.authorization && Array.isArray(authzDoc.authorization.customRoots)) {
    const fromAuthz = authzDoc.authorization.customRoots.find((r) => r && r.id === rootId);
    if (fromAuthz) {
      target = { id: fromAuthz.id, name: fromAuthz.name, path: fromAuthz.path, paused: false };
      roots.push(target);
      settings.roots = roots;
    }
  }
  if (!target) {
    return { toggled: false, error: "root-not-found" };
  }
  target.paused = !Boolean(target.paused);
  return { toggled: true, kind: "custom", id: rootId, name: target.name, paused: target.paused };
}

function resolveJournalTargetPath(entry, settings, authzDoc, homeDir) {
  if (!entry || typeof entry !== "object") return "";
  const rootId = typeof entry.root === "string" ? entry.root.trim() : "";
  const relPath = typeof entry.path === "string" ? entry.path.trim() : "";
  if (!rootId) return "";

  const semanticPaths = {
    "sem-desktop": path.join(homeDir, "Desktop"),
    "sem-documents": path.join(homeDir, "Documents"),
    "sem-downloads": path.join(homeDir, "Downloads"),
    "sem-other": homeDir,
  };
  let baseDir = semanticPaths[rootId] || "";
  if (!baseDir && Array.isArray(settings && settings.roots)) {
    const found = settings.roots.find((r) => r && r.id === rootId);
    if (found && found.path) baseDir = found.path;
  }
  if (!baseDir && authzDoc && authzDoc.authorization && Array.isArray(authzDoc.authorization.customRoots)) {
    const found = authzDoc.authorization.customRoots.find((r) => r && r.id === rootId);
    if (found && found.path) baseDir = found.path;
  }
  if (!baseDir) return "";
  if (!relPath || relPath === "." || relPath === "/") return baseDir;
  const cleaned = relPath.replace(/^[/\\]+/, "");
  const joined = path.resolve(baseDir, cleaned);
  const resolvedBase = path.resolve(baseDir);
  // Windows paths are case-insensitive, so a journal entry that differs only in drive
  // or folder letter case (e.g. "c:\users\..." vs "C:\Users\...") would otherwise be
  // wrongly rejected as escaping the base directory.
  const norm = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
  if (norm(joined) !== norm(resolvedBase) && !norm(joined).startsWith(norm(resolvedBase) + path.sep)) {
    return "";
  }
  return joined;
}

module.exports = {
  SEMANTIC_MAP,
  writeFileAtomic,
  buildChipListFromState,
  toggleRootState,
  resolveJournalTargetPath,
};
