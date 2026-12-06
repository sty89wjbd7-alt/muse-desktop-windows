"use strict";

const fs = require("fs");
const path = require("path");

// Empty in source/public builds so unconfigured release builds hide the GitHub link
// instead of pointing to a private repository. Personal/release builds can supply
// src/build-config.json (gitignored), MUSE_REPO_URL env var, or settings.repoUrl.
const DEFAULT_REPO_URL = "";

function isSafeHttpUrl(url) {
  if (typeof url !== "string" || !url.trim()) return false;
  try {
    const u = new URL(url.trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch (_) {
    return false;
  }
}

function loadBuildConfig(filePath = path.join(__dirname, "build-config.json")) {
  try {
    const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

function resolveRepoUrl({ settings, buildConfig, env } = {}) {
  const envObj = env !== undefined ? env : process.env;
  const cfgObj = buildConfig !== undefined ? buildConfig : loadBuildConfig();
  const candidates = [
    settings && settings.repoUrl,
    envObj && envObj.MUSE_REPO_URL,
    cfgObj && cfgObj.repoUrl,
    DEFAULT_REPO_URL,
  ];
  for (const cand of candidates) {
    if (isSafeHttpUrl(cand)) {
      return String(cand).trim();
    }
  }
  return "";
}

module.exports = {
  DEFAULT_REPO_URL,
  isSafeHttpUrl,
  loadBuildConfig,
  resolveRepoUrl,
};
