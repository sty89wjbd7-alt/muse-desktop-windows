"use strict";

const TAB_ALIASES = {
  home: "home",
  files: "files",
  log: "journal",
  journal: "journal",
  settings: "settings",
  radar: "radar",
  repos: "repos",
  skills: "skills",
  credentials: "credentials",
};

function parseDeepLink(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { ok: false, reason: "empty", raw: String(rawUrl || "") };
  }
  const raw = rawUrl.trim();
  let u;
  try {
    u = new URL(raw);
  } catch (_) {
    return { ok: false, reason: "invalid-url", raw };
  }
  if (u.protocol.toLowerCase() !== "muse-desktop:") {
    return { ok: false, reason: "wrong-protocol", raw };
  }

  const route = (u.hostname || "").toLowerCase();
  const segments = (u.pathname || "")
    .split("/")
    .map((s) => {
      try { return decodeURIComponent(s); } catch (_) { return s; }
    })
    .filter(Boolean);

  if (route === "capture") {
    return { ok: true, action: "capture", raw };
  }

  if (route === "send") {
    const modeRaw = (u.searchParams.get("mode") || "main").trim().toLowerCase();
    if (modeRaw !== "main" && modeRaw !== "new") {
      return { ok: false, reason: "invalid-mode", raw };
    }
    const text = (u.searchParams.get("text") || "").trim();
    if (!text) {
      return { ok: false, reason: "empty-text", raw };
    }
    return { ok: true, action: "send", mode: modeRaw, text, raw };
  }

  if (route === "tab") {
    const rawTab = (segments[0] || "").trim().toLowerCase();
    const mapped = TAB_ALIASES[rawTab];
    if (!mapped) {
      return { ok: false, reason: "unknown-tab", raw };
    }
    return { ok: true, action: "tab", tab: mapped, raw };
  }

  return { ok: false, reason: "unknown-route", raw };
}

function extractDeepLinkFromArgv(argv) {
  if (!Array.isArray(argv)) return "";
  for (const arg of argv) {
    if (typeof arg === "string" && arg.trim().toLowerCase().startsWith("muse-desktop://")) {
      return arg.trim();
    }
  }
  return "";
}

module.exports = {
  TAB_ALIASES,
  parseDeepLink,
  extractDeepLinkFromArgv,
};
