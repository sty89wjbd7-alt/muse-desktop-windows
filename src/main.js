"use strict";
const { app, BrowserWindow, WebContentsView, Tray, Menu, globalShortcut, shell, ipcMain, dialog, nativeImage, clipboard, screen, Notification } = require("electron");
const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const { spawn } = require("child_process");
const { pathToFileURL } = require("url");
const { parsePanelMarkdown, toggleCheckboxInFile } = require("./panel-list");
const { createRadarStore, evaluateRadarNotifications } = require("./radar");
const { createReposStore, isSafeHttpUrl } = require("./repos");
const { createSkillsStore } = require("./skills");
const { createCredentialsStore } = require("./credentials");
const { loadOrInitCommands } = require("./commands");
const { writeFileAtomic, buildChipListFromState, toggleRootState, resolveJournalTargetPath } = require("./authz-ops");
const L = require("./locales");
const { extractShotDiagMeta, formatCaptureDiagError, formatClipboardPrompt } = require("./capture-ops");
const { cleanupScreenshots } = require("./cleanup");
const { parseDeepLink, extractDeepLinkFromArgv } = require("./deeplink");
const { DEFAULT_PANEL_WIDTH, sanitizeWindowBounds, clampPanelWidth, normalizeQuickLinks } = require("./window-state");
const { resolveRepoUrl } = require("./app-config");
const { computeSemanticCheckboxStates } = require("./toolbar-chips");
const { THEME_PROBE_LIGHT, shouldSkipThemeSample, isCustomThemeMode } = require("./theme-probe");
const {
  validateSshPublicKey,
  applyExternalBridgePause,
  probeConnectStatus,
  getTailscaleQuickStatus,
  runOneClickConnectFlow,
  runDisconnectFlow,
} = require("./oneclick-connect");

const MUSE_URL = "https://muse.ai";
const HOST_PORT = 47653;
const DEFAULT_HOTKEY = "Control+Alt+M";
const DEFAULT_SHOT_HOTKEY = "Control+Alt+S";
const DEFAULT_CLIPBOARD_HOTKEY = "Control+Alt+Q";
// default screenshot prompt / clipboard template come from locales (settings store "" = use the localized default)
const KNOWN_CONNECTORS = ["files_desktop", "files_documents", "files_downloads", "files_other", "files_custom"];
const SEMANTIC = [
  { id: "desktop", connector: "files_desktop" },
  { id: "documents", connector: "files_documents" },
  { id: "downloads", connector: "files_downloads" },
  { id: "other", connector: "files_other" },
];

let settings = null;
let authz = null;
let mainWindow = null;
let chatView = null;
let quickWindow = null;
let tray = null;
let hostStatus = "unknown";

// ---------- settings (app prefs) ----------
function settingsPath() { return path.join(app.getPath("userData"), "settings.json"); }
function loadSettings() {
  const defaults = {
    hotkey: DEFAULT_HOTKEY,
    screenshotHotkey: DEFAULT_SHOT_HOTKEY,
    clipboardHotkey: DEFAULT_CLIPBOARD_HOTKEY,
    clipboardPromptTemplate: "",
    captureSendPrompt: "",
    language: "auto",
    shotRetentionEnabled: true,
    shotRetentionDays: 30,
    shotRetentionMaxCount: 200,
    hideOnCapture: true,
    hideCompatMode: false,
    panelAutoCollapse: true,
    panelOnlyUndone: false,
    panelExpandedSections: [],
    reposExpandedGroups: [],
    skillsExpandedGroups: [],
    credentialsExpandedGroups: [],
    radarCollapsed: false,
    radarLowNotifyEnabled: true,
    radarFullNotifyEnabled: true,
    radarLowThreshold: 20,
    radarNotifyState: { items: {} },
    windowState: null,
    panelWidth: DEFAULT_PANEL_WIDTH,
    quickLinks: null,
    repoUrl: "",
    bridgePaused: false,
    bridgePausedPrevHead: "",
    accessMode: "host",
    sshPublicKey: "",
    sshManagedKey: "",
    pausedSemanticRoots: [],
    autostart: false,
    roots: [],
  };
  try {
    const raw = fs.readFileSync(settingsPath(), "utf8").replace(/^﻿/, "");
    settings = Object.assign({}, defaults, JSON.parse(raw));
  } catch (_) {
    settings = defaults;
    saveSettings();
  }
  if (!Array.isArray(settings.pausedSemanticRoots)) settings.pausedSemanticRoots = [];
  if (!Array.isArray(settings.roots)) {
    settings.roots = [];
  } else {
    settings.roots = settings.roots
      .map((r) => {
        if (typeof r === "string") {
          return { id: rootIdFor(r), name: path.basename(r) || r, path: r, paused: false };
        }
        if (r && typeof r === "object" && r.path) {
          return { id: r.id || rootIdFor(r.path), name: r.name || path.basename(r.path) || r.path, path: r.path, paused: !!r.paused };
        }
        return null;
      })
      .filter(Boolean);
  }
  if (!settings.radarNotifyState || typeof settings.radarNotifyState !== "object") {
    settings.radarNotifyState = { items: {} };
  }
  settings.panelWidth = clampPanelWidth(settings.panelWidth);
  settings.accessMode = settings.accessMode === "ssh" ? "ssh" : "host";
  if (typeof settings.sshPublicKey !== "string") settings.sshPublicKey = "";
  if (typeof settings.sshManagedKey !== "string") settings.sshManagedKey = "";
  if (!L.normalizeLang(settings.language) && settings.language !== "auto") settings.language = "auto";
  if (L.allValues("cap.defaultPrompt").includes(settings.captureSendPrompt)) settings.captureSendPrompt = "";
  if (L.allValues("clip.template").includes(settings.clipboardPromptTemplate)) settings.clipboardPromptTemplate = "";
}
function currentLang() {
  let sys = "en";
  try { sys = app.getLocale() || "en"; } catch (_) {}
  return L.resolveLang(settings && settings.language, sys);
}
function tt(key, params) { return L.t(currentLang(), key, params); }
function effectiveCapturePrompt() {
  const custom = settings && typeof settings.captureSendPrompt === "string" ? settings.captureSendPrompt.trim() : "";
  if (custom && L.allValues("cap.defaultPrompt").includes(custom)) return tt("cap.defaultPrompt");
  return custom || tt("cap.defaultPrompt");
}
function effectiveClipboardTemplate() {
  const custom = settings && typeof settings.clipboardPromptTemplate === "string" ? settings.clipboardPromptTemplate : "";
  if (custom.trim() && L.allValues("clip.template").includes(custom)) return tt("clip.template");
  return custom.trim() ? custom : tt("clip.template");
}
function saveSettings() {
  writeFileAtomic(settingsPath(), JSON.stringify(settings, null, 2));
}

// ---------- authorization (shared with MuseHost) ----------
function authzPath() { return path.join(app.getPath("userData"), "authz.json"); }
function rootIdFor(p) { return crypto.createHash("sha1").update(p.toLowerCase()).digest("hex").slice(0, 10); }
function buildAuthz(semanticRoots, customRoots) {
  const pausedSem = new Set(Array.isArray(settings && settings.pausedSemanticRoots) ? settings.pausedSemanticRoots : []);
  const effectiveSemantic = (semanticRoots || []).filter((id) => !pausedSem.has(id));
  const effectiveCustom = (customRoots || []).filter((r) => r && !r.paused);
  const connectors = new Set();
  for (const s of SEMANTIC) if (effectiveSemantic.includes(s.id)) connectors.add(s.connector);
  if (effectiveCustom.length) connectors.add("files_custom");
  const body = {
    connectorIds: [...connectors],
    semanticRoots: effectiveSemantic,
    customRoots: effectiveCustom.map((r) => ({ id: r.id, name: r.name, path: r.path })),
    excludedToolIds: (authz && authz.authorization && authz.authorization.excludedToolIds) || [],
  };
  const pausedRoots = [];
  for (const short of pausedSem) pausedRoots.push(`sem-${short}`);
  for (const r of (settings && Array.isArray(settings.roots) ? settings.roots : [])) {
    if (r && r.paused && r.id) pausedRoots.push(r.id);
  }
  const doc = {
    version: 2,
    revision: ((authz && authz.revision) || 0) + 1,
    authorization: body,
    effectiveAuthorization: body,
    knownConnectorIds: KNOWN_CONNECTORS,
    committed: true,
  };
  if (settings && settings.bridgePaused) doc.paused = true;
  if (pausedRoots.length) doc.pausedRoots = pausedRoots;
  if (authz && Array.isArray(authz.denylist)) doc.denylist = authz.denylist.slice();
  return doc;
}
function syncRootsFromAuthz() {
  if (!settings || !authz || !authz.authorization) return;
  let dirty = false;
  const known = new Map();
  for (const r of settings.roots || []) {
    if (r && r.id) known.set(r.id, r);
  }
  for (const cr of authz.authorization.customRoots || []) {
    if (!cr || !cr.id) continue;
    if (!known.has(cr.id)) {
      settings.roots.push({ id: cr.id, name: cr.name || path.basename(cr.path || cr.id), path: cr.path || "", paused: false });
      known.set(cr.id, true);
      dirty = true;
    }
  }
  if (dirty) saveSettings();
}
function loadAuthz() {
  try {
    const raw = fs.readFileSync(authzPath(), "utf8").replace(/^﻿/, "");
    authz = JSON.parse(raw);
    syncRootsFromAuthz();
    return;
  } catch (_) {}
  const customRoots = (settings.roots || []).filter((r) => r && !r.paused).map((r) => ({ id: r.id, name: r.name, path: r.path }));
  authz = buildAuthz([], customRoots);
  saveAuthz();
}
function reloadAuthzFromDisk() {
  try {
    const raw = fs.readFileSync(authzPath(), "utf8").replace(/^﻿/, "");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && (parsed.effectiveAuthorization || parsed.authorization)) {
      authz = parsed;
      if (settings) {
        const pausedList = Array.isArray(parsed.pausedRoots) ? parsed.pausedRoots : [];
        settings.pausedSemanticRoots = pausedList
          .filter((p) => typeof p === "string" && p.startsWith("sem-"))
          .map((p) => p.slice(4));
      }
      syncRootsFromAuthz();
    }
  } catch (_) {}
  return authz;
}
function saveAuthz() {
  writeFileAtomic(authzPath(), JSON.stringify(authz, null, 2));
}

// ---------- platform host ----------
function hostPing() {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port: HOST_PORT, path: "/v1/ping", timeout: 800 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => { req.destroy(); resolve(false); });
  });
}
async function ensureHost() {
  if (await hostPing()) { hostStatus = "running"; refreshTray(); return; }
  hostStatus = "stopped";
  const hostExe = path.join(path.dirname(process.execPath), "..", "MuseHost.exe");
  try {
    if (fs.existsSync(hostExe)) {
      const child = spawn(hostExe, [], { detached: true, stdio: "ignore" });
      child.unref();
    }
  } catch (_) {}
  setTimeout(async () => { hostStatus = (await hostPing()) ? "running" : "stopped"; refreshTray(); }, 1200);
  refreshTray();
}
function hostRotateToken() {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1",
      port: HOST_PORT,
      path: "/v2/token/rotate",
      method: "POST",
      timeout: 3000,
      // The host requires the current token on every rotate; there is no localhost bypass.
      headers: { Authorization: "Bearer " + currentToken() },
    }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => { try { resolve(JSON.parse(data)); } catch (e) { reject(e); } });
    });
    req.on("error", reject);
    req.end();
  });
}
function currentToken() {
  const dir = app.getPath("userData");
  try {
    const head = fs.readFileSync(path.join(dir, "token.head"), "utf8").trim();
    const slot = head === "b" ? "token.slot-b" : "token.slot-a";
    return fs.readFileSync(path.join(dir, slot), "utf8").trim();
  } catch (_) { return ""; }
}
function hostCall(urlPath, params) {
  return new Promise((resolve, reject) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    const req = http.get({ host: "127.0.0.1", port: HOST_PORT, path: urlPath + qs, timeout: 5000, headers: { Authorization: "Bearer " + currentToken() } }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try {
          const out = JSON.parse(data);
          if (res.statusCode !== 200) return reject(new Error(out.error || ("HTTP " + res.statusCode)));
          resolve(out);
        } catch (e) { reject(e); }
      });
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("host timeout")); });
  });
}

// ---------- panel list (panel.md) + quota radar (radar.json) + journal ----------
let lastValidPanel = null;
let panelWatcher = null;
let panelDebounce = null;
let radarStore = null;
let radarDebounce = null;
let reposStore = null;
let reposDebounce = null;
let skillsStore = null;
let skillsDebounce = null;
let credentialsStore = null;
let credentialsDebounce = null;
function panelPath() { return path.join(app.getPath("userData"), "panel.md"); }
function radarPath() { return path.join(app.getPath("userData"), "radar.json"); }
function reposPath() { return path.join(app.getPath("userData"), "repos.json"); }
function skillsPath() { return path.join(app.getPath("userData"), "skills.json"); }
function credentialsPath() { return path.join(app.getPath("userData"), "credentials.json"); }
function getReposStore() {
  if (!reposStore) reposStore = createReposStore(reposPath());
  return reposStore;
}
function getReposState() {
  return getReposStore().readState();
}
function pushReposState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("shell:repos-updated", getReposState());
  }
}
function getSkillsStore() {
  if (!skillsStore) skillsStore = createSkillsStore(skillsPath());
  return skillsStore;
}
function getSkillsState() {
  return getSkillsStore().readState();
}
function pushSkillsState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("shell:skills-updated", getSkillsState());
  }
}
function getCredentialsStore() {
  if (!credentialsStore) credentialsStore = createCredentialsStore(credentialsPath());
  return credentialsStore;
}
function getCredentialsState() {
  return getCredentialsStore().readState();
}
function pushCredentialsState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("shell:credentials-updated", getCredentialsState());
  }
}
function getRadarStore() {
  if (!radarStore) radarStore = createRadarStore(radarPath());
  return radarStore;
}
function getRadarState() {
  return getRadarStore().readState();
}
function checkRadarNotifications(state) {
  if (!settings || !state || state.status !== "ok" || !state.data || !Array.isArray(state.data.items)) return;
  const evalRes = evaluateRadarNotifications(state.data.items, {
    threshold: settings.radarLowThreshold,
    lowEnabled: settings.radarLowNotifyEnabled !== false,
    fullEnabled: settings.radarFullNotifyEnabled !== false,
    prevState: settings.radarNotifyState,
    t: tt,
  });
  if (evalRes.stateChanged) {
    settings.radarNotifyState = evalRes.nextState;
    saveSettings();
  }
  if (!evalRes.events.length) return;
  for (const ev of evalRes.events) {
    try {
      if (Notification.isSupported()) {
        new Notification({ title: ev.title, body: ev.body }).show();
      }
    } catch (_) {}
  }
}
function pushRadarState() {
  const st = getRadarState();
  checkRadarNotifications(st);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("shell:radar-updated", st);
  }
}
function examplePanelPath() {
  const lang = currentLang();
  if (lang !== "zh") {
    const localized = path.join(__dirname, `panel.example.${lang}.md`);
    if (fs.existsSync(localized)) return localized;
  }
  return path.join(__dirname, "panel.example.md");
}
function readTemplatePanel() {
  try {
    const raw = fs.readFileSync(examplePanelPath(), "utf8");
    const parsed = parsePanelMarkdown(raw);
    if (parsed.kind === "ok") return parsed;
  } catch (_) {}
  return { kind: "ok", title: tt("panel.sampleTitle"), brief: "", sections: [] };
}
function getPanelState() {
  const filePath = panelPath();
  if (!fs.existsSync(filePath)) {
    return { mode: "template", filePath, warning: "", data: readTemplatePanel() };
  }
  let raw = "";
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (_) {
    return { mode: "template", filePath, warning: "", data: readTemplatePanel() };
  }
  const parsed = parsePanelMarkdown(raw);
  if (parsed.kind === "empty") {
    return { mode: "template", filePath, warning: "", data: readTemplatePanel() };
  }
  if (parsed.kind === "invalid") {
    if (lastValidPanel) {
      return {
        mode: "file",
        filePath,
        warning: tt("panel.warn.invalidLast"),
        warningKey: "panel.warn.invalidLast",
        data: lastValidPanel,
      };
    }
    return {
      mode: "template",
      filePath,
      warning: tt("panel.warn.invalidTemplate"),
      warningKey: "panel.warn.invalidTemplate",
      data: readTemplatePanel(),
    };
  }
  lastValidPanel = parsed;
  return { mode: "file", filePath, warning: "", data: parsed };
}
function pushPanelState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("shell:panel-updated", getPanelState());
  }
}
function startPanelWatcher() {
  if (panelWatcher) return;
  const dir = app.getPath("userData");
  try {
    fs.mkdirSync(dir, { recursive: true });
    panelWatcher = fs.watch(dir, { persistent: false }, (_eventType, filename) => {
      const name = filename ? String(filename).toLowerCase() : "";
      if (!name || name === "panel.md") {
        if (panelDebounce) clearTimeout(panelDebounce);
        panelDebounce = setTimeout(() => {
          panelDebounce = null;
          pushPanelState();
        }, 300);
      }
      if (!name || name === "radar.json") {
        if (radarDebounce) clearTimeout(radarDebounce);
        radarDebounce = setTimeout(() => {
          radarDebounce = null;
          pushRadarState();
        }, 300);
      }
      if (!name || name === "repos.json") {
        if (reposDebounce) clearTimeout(reposDebounce);
        reposDebounce = setTimeout(() => {
          reposDebounce = null;
          pushReposState();
        }, 300);
      }
      if (!name || name === "skills.json") {
        if (skillsDebounce) clearTimeout(skillsDebounce);
        skillsDebounce = setTimeout(() => {
          skillsDebounce = null;
          pushSkillsState();
        }, 300);
      }
      if (!name || name === "credentials.json") {
        if (credentialsDebounce) clearTimeout(credentialsDebounce);
        credentialsDebounce = setTimeout(() => {
          credentialsDebounce = null;
          pushCredentialsState();
        }, 300);
      }
    });
    panelWatcher.on("error", () => {});
  } catch (_) {}
}
function readJournal(n) {
  try {
    const raw = fs.readFileSync(path.join(app.getPath("userData"), "invocations.jsonl"), "utf8");
    const lines = raw.split("\n").filter((l) => l.trim());
    const all = lines.map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
    return n ? all.slice(-n) : all;
  } catch (_) { return []; }
}

// ---------- theme sync: sample the chat page's real colors ----------
// The heavy full-DOM theme probe (24k-node walker, shadow DOM, stylesheet scan) was removed in v0.15.1:
// follow mode now uses THEME_PROBE_LIGHT + pixel sampling only. See theme-probe.js.
function parseColor(s) {
  if (!s) return null;
  const m = String(s).match(/rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?\s*\)/);
  if (m) { if (m[4] !== undefined && Number(m[4]) === 0) return null; return { r: +m[1], g: +m[2], b: +m[3] }; }
  const h = String(s).trim().match(/^#([0-9a-f]{6})$/i);
  if (h) { const n = parseInt(h[1], 16); return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }; }
  return null;
}
const css = (c) => `rgb(${c.r}, ${c.g}, ${c.b})`;
const mix = (a, b, t) => ({ r: Math.round(a.r + (b.r - a.r) * t), g: Math.round(a.g + (b.g - a.g) * t), b: Math.round(a.b + (b.b - a.b) * t) });
let lastThemeJson = "";
let lastPixelAccent = null;
async function samplePixels() {
  try {
    if (!chatView || chatView.webContents.isDestroyed()) return null;
    const b = chatView.getBounds();
    if (b.width < 300 || b.height < 300) return null;
    const zones = [
      { name: 'btn', rect: { x: Math.max(0, b.width - 160), y: Math.max(0, b.height - 110), width: 160, height: 110 } },
      { name: 'bub', rect: { x: Math.round(b.width * 0.64), y: Math.round(b.height * 0.12), width: Math.round(b.width * 0.32), height: Math.round(b.height * 0.60) } },
    ];
    let best = null;
    for (const z of zones) {
      let img;
      try { img = await chatView.webContents.capturePage(z.rect); } catch (_) { continue; }
      if (!img || img.isEmpty()) continue;
      const bmp = img.toBitmap();
      const counts = new Map();
      for (let i = 0; i + 3 < bmp.length; i += 8) {
        const B = bmp[i], G = bmp[i + 1], R = bmp[i + 2], A = bmp[i + 3];
        if (A < 200) continue;
        const spread = Math.max(R, G, B) - Math.min(R, G, B);
        if (spread < 28) continue;
        const key = ((R >> 4) << 8) | ((G >> 4) << 4) | (B >> 4);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      const top = [...counts.entries()].sort((a, b2) => b2[1] - a[1])[0];
      if (top && top[1] > 300) {
        const key = top[0];
        const c = { r: (((key >> 8) & 15) << 4) + 8, g: (((key >> 4) & 15) << 4) + 8, b: ((key & 15) << 4) + 8 };
        const spread = Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
        if (!best || spread > best.spread) best = { c, spread, zone: z.name, n: top[1] };
      }
    }
    return best;
  } catch (_) { return null; }
}
async function sampleTheme() {
  if (!chatView || chatView.webContents.isDestroyed()) return;
  if (shouldSkipThemeSample(mainWindow)) return;
  // While a popover is open the chat view is hidden behind a snapshot, so sampling
  // would read the frozen image (or nothing at all) and could latch a bogus accent.
  if (popoverHidden) return;
  try {
    if (isCustomThemeMode(settings)) {
      const p = await chatView.webContents.mainFrame.executeJavaScript(THEME_PROBE_LIGHT, true);
      if (!p) return;
      const bg = parseColor(p.bodyBg) || parseColor(p.childBg) || parseColor(p.rootBg);
      const text = parseColor(p.bodyColor);
      if (!bg || !text) return;
      const customAccent = parseColor((settings && settings.barColor) || "#9558d6");
      const theme = {
        bg: css(bg),
        surface: css(mix(bg, text, 0.045)),
        surface2: css(mix(bg, text, 0.09)),
        text: css(text),
        muted: css(mix(bg, text, 0.55)),
        border: css(mix(bg, text, 0.14)),
        accent: customAccent ? css(customAccent) : ((settings && settings.barColor) || "#9558d6"),
        accentText: customAccent && (0.299 * customAccent.r + 0.587 * customAccent.g + 0.114 * customAccent.b) / 255 > 0.62 ? "#1f1e1c" : "#ffffff",
      };
      const json = JSON.stringify(theme);
      if (json !== lastThemeJson && mainWindow && !mainWindow.isDestroyed()) {
        lastThemeJson = json;
        mainWindow.webContents.send("shell:theme", theme);
      }
      return;
    }
    // follow mode: light probe for the surface colours + pixel sampling for the accent.
    // The full THEME_PROBE (up to 24k DOM nodes, shadow DOM, every stylesheet) is reserved
    // for the one-shot diagnostic in probeChatDom(). v0.7.0 established that pixel sampling
    // is what actually tracks the chat theme colour; the DOM routes were dead ends, so
    // re-walking the tree every 3 seconds bought nothing.
    const p = await chatView.webContents.mainFrame.executeJavaScript(THEME_PROBE_LIGHT, true);
    if (!p) return;
    const bg = parseColor(p.bodyBg) || parseColor(p.childBg) || parseColor(p.rootBg);
    const text = parseColor(p.bodyColor);
    if (!bg || !text) return;
    const pxBest = await samplePixels();
    if (pxBest) lastPixelAccent = pxBest;
    let accent = null;
    if (lastPixelAccent) {
      const pc = lastPixelAccent.c;
      const lumPx = (0.299 * pc.r + 0.587 * pc.g + 0.114 * pc.b) / 255;
      const fPx = lumPx > 0.8 ? 1.8 : (lumPx > 0.65 ? 1.35 : 1.0);
      if (fPx === 1.0) accent = pc;
      else { const mx = (v) => Math.max(0, Math.round(255 - (255 - v) * fPx)); accent = { r: mx(pc.r), g: mx(pc.g), b: mx(pc.b) }; }
    }
    if (accent) {
      const lum = (0.299 * accent.r + 0.587 * accent.g + 0.114 * accent.b) / 255;
      if (lum > 0.78) accent = { r: Math.round(accent.r * 0.72), g: Math.round(accent.g * 0.72), b: Math.round(accent.b * 0.72) };
    }
    const theme = {
      bg: css(bg),
      surface: css(mix(bg, text, 0.045)),
      surface2: css(mix(bg, text, 0.09)),
      text: css(text),
      muted: css(mix(bg, text, 0.55)),
      border: css(mix(bg, text, 0.14)),
      accent: accent ? css(accent) : "#d97757",
      accentText: accent && (0.299 * accent.r + 0.587 * accent.g + 0.114 * accent.b) / 255 > 0.6 ? "#1f1e1c" : "#ffffff",
    };
    const json = JSON.stringify(theme);
    if (json !== lastThemeJson) {
      lastThemeJson = json;
      // Written only when the theme actually changed (the first sample of a session
      // always differs from the empty initial value), and off the main thread.
      writeThemeProbeAsync(theme);
      mainWindow.webContents.send("shell:theme", theme);
    }
  } catch (_) {}
}

// theme-probe.json is a remote-diagnostic artifact, so it carries an appVersion stamp
// (a stale file must never be mistaken for the running build) and is written asynchronously.
let themeProbeWriting = false;
function writeThemeProbeAsync(theme) {
  if (themeProbeWriting) return;
  themeProbeWriting = true;
  const target = path.join(app.getPath("userData"), "theme-probe.json");
  const payload = JSON.stringify({ appVersion: app.getVersion(), writtenAt: new Date().toISOString(), pixel: lastPixelAccent, theme }, null, 1);
  fs.promises.writeFile(target, payload, "utf8")
    .catch(() => {})
    .finally(() => { themeProbeWriting = false; });
}

// ---------- windows ----------
let winStateTimer = null;
let pendingTabRoute = null;
function persistWindowState(immediate = false) {
  if (!mainWindow || mainWindow.isDestroyed() || !settings) return;
  try {
    const maximized = mainWindow.isMaximized();
    const b = maximized ? mainWindow.getNormalBounds() : mainWindow.getBounds();
    if (b && b.width > 0 && b.height > 0) {
      settings.windowState = { x: b.x, y: b.y, width: b.width, height: b.height, maximized };
      if (immediate) saveSettings();
    }
  } catch (_) {}
}
function schedulePersistWindowState() {
  if (winStateTimer) clearTimeout(winStateTimer);
  winStateTimer = setTimeout(() => {
    winStateTimer = null;
    persistWindowState(true);
  }, 400);
}
let lastChatRect = null;
let relayoutTimer = null;
let relayoutSettleTimer = null;
let popoverHidden = false;
function applyChatBounds(force) {
  if (!chatView || !mainWindow || mainWindow.isDestroyed() || !lastChatRect) return;
  try {
    const [cw, ch] = mainWindow.getContentSize();
    const x = Math.max(0, Math.min(Math.round(lastChatRect.x), cw));
    const y = Math.max(0, Math.min(Math.round(lastChatRect.y), ch));
    const width = Math.max(0, Math.min(Math.round(lastChatRect.width), cw - x));
    const height = Math.max(0, Math.min(Math.round(lastChatRect.height), ch - y));
    chatView.setBounds({ x, y, width, height });
    if (force) {
      try { chatView.webContents.invalidate(); } catch (_) {}
      try { mainWindow.webContents.invalidate(); } catch (_) {}
    }
  } catch (_) {}
}
function scheduleRelayout() {
  if (relayoutTimer) clearTimeout(relayoutTimer);
  if (relayoutSettleTimer) clearTimeout(relayoutSettleTimer);
  relayoutTimer = setTimeout(() => {
    relayoutTimer = null;
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try { mainWindow.webContents.send("shell:relayout"); } catch (_) {}
    applyChatBounds(true);
    // Keep a handle on the settle pass too, otherwise a burst of resize/maximize
    // events stacks one 220ms correction per event.
    relayoutSettleTimer = setTimeout(() => {
      relayoutSettleTimer = null;
      applyChatBounds(true);
    }, 220);
  }, 60);
}
function hookLayoutEvents(win) {
  win.on("move", schedulePersistWindowState);
  for (const ev of ["maximize", "unmaximize", "restore", "resize", "resized", "moved", "enter-full-screen", "leave-full-screen", "show"]) {
    win.on(ev, () => {
      if (ev !== "show" && ev !== "restore") schedulePersistWindowState();
      scheduleRelayout();
    });
  }
}
function broadcastLang() {
  const payload = { lang: currentLang(), setting: (settings && settings.language) || "auto" };
  for (const w of BrowserWindow.getAllWindows()) {
    try { if (!w.isDestroyed()) w.webContents.send("i18n:changed", payload); } catch (_) {}
  }
}
function createMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  const initBounds = sanitizeWindowBounds(
    settings && settings.windowState,
    screen.getAllDisplays(),
    screen.getPrimaryDisplay()
  );
  mainWindow = new BrowserWindow({
    x: initBounds.x,
    y: initBounds.y,
    width: initBounds.width,
    height: initBounds.height,
    minWidth: 900,
    minHeight: 560,
    title: "Muse",
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, "preload-shell.js"), contextIsolation: true, sandbox: false },
  });
  if (initBounds.maximized) mainWindow.maximize();
  chatView = new WebContentsView({
    webPreferences: { partition: "persist:muse", contextIsolation: true, sandbox: true },
  });
  mainWindow.contentView.addChildView(chatView);
  chatView.webContents.loadURL(MUSE_URL);
  chatView.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const u = new URL(url);
      if (u.hostname === "muse.ai" || u.hostname.endsWith(".muse.ai")) return { action: "allow" };
    } catch (_) {}
    // Only ever hand http/https to the OS; anything else (file:, javascript:, custom
    // schemes) is denied outright rather than passed to shell.openExternal.
    if (isSafeHttpUrl(url)) shell.openExternal(String(url).trim());
    return { action: "deny" };
  });
  mainWindow.webContents.once("did-finish-load", () => {
    popoverHidden = false;
    try { if (chatView && !chatView.webContents.isDestroyed()) chatView.setVisible(true); } catch (_) {}
    scheduleRelayout();
    setTimeout(scheduleRelayout, 500);
    if (pendingTabRoute && mainWindow && !mainWindow.isDestroyed()) {
      const t = pendingTabRoute;
      pendingTabRoute = null;
      mainWindow.webContents.send("shell:goto-tab", t);
    }
  });
  mainWindow.loadFile(path.join(__dirname, "shell.html"));
  chatView.webContents.on("did-finish-load", () => {
    setTimeout(sampleTheme, 800);
    setTimeout(probeChatDom, 1200);
  });
  hookLayoutEvents(mainWindow);
  mainWindow.on("show", () => { setTimeout(sampleTheme, 180); });
  mainWindow.on("restore", () => { setTimeout(sampleTheme, 180); });
  mainWindow.on("close", () => {
    if (winStateTimer) { clearTimeout(winStateTimer); winStateTimer = null; }
    persistWindowState(true);
  });
  mainWindow.on("closed", () => { mainWindow = null; chatView = null; });
}
function openMainTab(tabName) {
  const wasMissing = !mainWindow || mainWindow.isDestroyed();
  createMainWindow();
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (wasMissing || mainWindow.webContents.isLoadingMainFrame()) {
    pendingTabRoute = tabName;
  } else {
    mainWindow.webContents.send("shell:goto-tab", tabName);
  }
}

// ---------- chat DOM probe & dual-button prompt dispatch ----------
let cachedChatProbe = { mainUrl: "", inputSelector: "", sendSelector: "", newChatHint: null };
async function probeChatDom() {
  if (!chatView || chatView.webContents.isDestroyed()) return null;
  try {
    const res = await chatView.webContents.executeJavaScript(`(() => {
      const isVis = (el) => {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const cs = getComputedStyle(el);
        return cs.display !== "none" && cs.visibility !== "hidden" && cs.opacity !== "0";
      };
      const inputs = [];
      for (const el of document.querySelectorAll('textarea, [contenteditable="true"]')) {
        if (!isVis(el)) continue;
        const r = el.getBoundingClientRect();
        inputs.push({
          tag: el.tagName,
          placeholder: el.getAttribute("placeholder") || "",
          ariaLabel: el.getAttribute("aria-label") || "",
          role: el.getAttribute("role") || "",
          cls: String(el.className || "").slice(0, 120),
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        });
      }
      const buttons = [];
      for (const el of document.querySelectorAll('a, button, [role="button"]')) {
        if (!isVis(el)) continue;
        const r = el.getBoundingClientRect();
        const text = (el.innerText || el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 48);
        const aria = el.getAttribute("aria-label") || "";
        const title = el.getAttribute("title") || "";
        const href = el.getAttribute("href") || "";
        const testid = el.getAttribute("data-testid") || "";
        const type = el.getAttribute("type") || "";
        if (!text && !aria && !title && !href && !testid && type !== "submit" && r.y < innerHeight * 0.65) continue;
        buttons.push({
          tag: el.tagName, type, text, aria, title, href, testid,
          disabled: !!el.disabled || el.getAttribute("aria-disabled") === "true",
          cls: String(el.className || "").slice(0, 90),
          rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
        });
        if (buttons.length >= 60) break;
      }
      return { url: location.href, title: document.title, inputs, buttons };
    })()`, true);
    if (!res) return null;
    if (!cachedChatProbe.mainUrl && res.url && res.url.startsWith("https://")) {
      cachedChatProbe.mainUrl = res.url;
    }
    const newHint = (res.buttons || []).find((b) =>
      /new\s*(chat|conversation)|新对话|新建对话|新聊天|开启新对话|发起新对话/i.test(`${b.text} ${b.aria} ${b.title} ${b.testid}`) ||
      /\/new(\b|\/|\?|$)/i.test(b.href || "")
    ) || null;
    cachedChatProbe.newChatHint = newHint;
    try {
      fs.writeFileSync(
        path.join(app.getPath("userData"), "chat-probe.json"),
        JSON.stringify({ appVersion: app.getVersion(), probedAt: new Date().toISOString(), cachedChatProbe, snapshot: res }, null, 2),
        "utf8"
      );
    } catch (_) {}
    return res;
  } catch (_) { return null; }
}
async function waitForChatInput(timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!chatView || chatView.webContents.isDestroyed()) return false;
    try {
      const ok = await chatView.webContents.executeJavaScript(`(() => {
        const isVis = (el) => {
          if (!el) return false;
          const r = el.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return false;
          const cs = getComputedStyle(el);
          return cs.display !== "none" && cs.visibility !== "hidden";
        };
        for (const el of document.querySelectorAll('textarea, [contenteditable="true"]')) {
          if (isVis(el) && !el.disabled && !el.readOnly) return true;
        }
        return false;
      })()`, true);
      if (ok) return true;
    } catch (_) {}
    await sleep(150);
  }
  return false;
}
async function waitForChatLoad(timeoutMs = 5000) {
  if (!chatView || chatView.webContents.isDestroyed()) return;
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; clearTimeout(t); resolve(); } };
    const t = setTimeout(finish, timeoutMs);
    try {
      chatView.webContents.once("did-finish-load", finish);
    } catch (_) { finish(); }
  });
}
async function triggerNewChatInDom() {
  if (!chatView || chatView.webContents.isDestroyed()) return false;
  const findAndClickNew = `(() => {
    const isVis = (el) => {
      if (!el) return false;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return false;
      const cs = getComputedStyle(el);
      return cs.display !== "none" && cs.visibility !== "hidden" && cs.opacity !== "0";
    };
    const matchNew = (el) => {
      const text = (el.innerText || el.textContent || "").trim();
      const aria = el.getAttribute("aria-label") || "";
      const title = el.getAttribute("title") || "";
      const testid = el.getAttribute("data-testid") || "";
      const href = el.getAttribute("href") || "";
      const blob = text + " " + aria + " " + title + " " + testid;
      return /new\\s*(chat|conversation|side)|新对话|新建对话|新旁聊|新建旁聊|新聊天|开启新对话|发起新对话/i.test(blob) || /\\/new(\\b|\\/|\\?|$)/i.test(href);
    };
    for (const el of document.querySelectorAll('a, button, [role="button"]')) {
      if (!isVis(el)) continue;
      if (matchNew(el)) { el.click(); return true; }
    }
    return false;
  })()`;
  try {
    if (await chatView.webContents.executeJavaScript(findAndClickNew, true)) return true;
    const openedSwitcher = await chatView.webContents.executeJavaScript(`(() => {
      const btn = document.querySelector('[data-testid="hatch-chat-switcher-trigger"]');
      if (!btn) return false;
      btn.click();
      return true;
    })()`, true);
    if (!openedSwitcher) return false;
    await sleep(300);
    if (await chatView.webContents.executeJavaScript(findAndClickNew, true)) return true;
    await chatView.webContents.executeJavaScript(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }))`, true);
    return false;
  } catch (_) { return false; }
}
async function injectAndSendInChat(text) {
  if (!chatView || chatView.webContents.isDestroyed()) return false;
  const payload = JSON.stringify(String(text || ""));
  try {
    const filled = await chatView.webContents.executeJavaScript(`(() => {
      const text = ${payload};
      const isVis = (el) => {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const cs = getComputedStyle(el);
        return cs.display !== "none" && cs.visibility !== "hidden";
      };
      const list = [...document.querySelectorAll('textarea, [contenteditable="true"]')].filter((el) => isVis(el) && !el.disabled && !el.readOnly);
      if (!list.length) return false;
      const el = list[list.length - 1];
      el.focus();
      if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") {
        const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const desc = Object.getOwnPropertyDescriptor(proto, "value");
        if (desc && desc.set) desc.set.call(el, text);
        else el.value = text;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      } else {
        try {
          const sel = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(el);
          sel.removeAllRanges();
          sel.addRange(range);
          if (!document.execCommand("insertText", false, text)) {
            el.textContent = text;
            el.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
          }
        } catch (_) {
          el.textContent = text;
          el.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
      el.dataset.museInjected = "1";
      return true;
    })()`, true);
    if (!filled) return false;

    await sleep(100);

    const sent = await chatView.webContents.executeJavaScript(`(() => {
      const el = document.querySelector('[data-muse-injected="1"]');
      if (!el) return false;
      delete el.dataset.museInjected;
      const isEnabledBtn = (b) => {
        if (!b || b.disabled || b.getAttribute("aria-disabled") === "true") return false;
        const r = b.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) return false;
        const cs = getComputedStyle(b);
        return cs.display !== "none" && cs.visibility !== "hidden";
      };
      let root = el.parentElement;
      for (let i = 0; i < 6 && root; i++) {
        const btns = [...root.querySelectorAll('button, [role="button"]')].filter(isEnabledBtn);
        if (btns.length) {
          const byHint = btns.find((b) =>
            b.getAttribute("type") === "submit" ||
            /send|submit|发送|提交/i.test((b.getAttribute("aria-label") || "") + " " + (b.getAttribute("title") || "") + " " + (b.innerText || ""))
          );
          if (byHint) { byHint.click(); return true; }
          if (i >= 2) {
            const elRect = el.getBoundingClientRect();
            const rightBtns = btns.filter((b) => b.getBoundingClientRect().left > elRect.left && b.querySelector("svg"));
            const rightMost = rightBtns.sort((a, b2) => b2.getBoundingClientRect().right - a.getBoundingClientRect().right)[0];
            if (rightMost) { rightMost.click(); return true; }
          }
        }
        root = root.parentElement;
      }
      const form = el.closest("form");
      if (form && typeof form.requestSubmit === "function") {
        form.requestSubmit();
        return true;
      }
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      return true;
    })()`, true);
    return !!sent;
  } catch (_) { return false; }
}
async function dispatchChatPrompt(mode, rawText) {
  const text = String(rawText || "").trim();
  if (!text) return { ok: false, fallback: false };
  const fallbackCopy = () => {
    try { clipboard.writeText(text); } catch (_) {}
    return { ok: false, fallback: true };
  };
  if (!chatView || chatView.webContents.isDestroyed()) return fallbackCopy();

  try {
    if (mode === "main") {
      const targetMain = cachedChatProbe.mainUrl || MUSE_URL;
      const cur = chatView.webContents.getURL() || "";
      const norm = (u) => String(u || "").replace(/\/+$/, "");
      if (norm(cur) !== norm(targetMain)) {
        const loadP = waitForChatLoad(5000);
        chatView.webContents.loadURL(targetMain);
        await loadP;
        await sleep(300);
      }
    } else if (mode === "new") {
      const clicked = await triggerNewChatInDom();
      if (!clicked) return fallbackCopy();
      await sleep(350);
    }

    const ready = await waitForChatInput(5000);
    if (!ready) return fallbackCopy();

    const sent = await injectAndSendInChat(text);
    if (!sent) return fallbackCopy();
    return { ok: true, fallback: false };
  } catch (_) {
    return fallbackCopy();
  }
}
function createQuickWindow() {
  if (quickWindow && !quickWindow.isDestroyed()) { quickWindow.show(); quickWindow.focus(); return; }
  quickWindow = new BrowserWindow({
    width: 420, height: 620, title: "Muse Quick Chat", alwaysOnTop: true, autoHideMenuBar: true,
    webPreferences: { partition: "persist:muse", contextIsolation: true, sandbox: true },
  });
  quickWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const u = new URL(url);
      if (u.hostname === "muse.ai" || u.hostname.endsWith(".muse.ai")) return { action: "allow" };
    } catch (_) {}
    if (isSafeHttpUrl(url)) shell.openExternal(String(url).trim());
    return { action: "deny" };
  });
  quickWindow.loadURL(MUSE_URL);
  quickWindow.on("closed", () => { quickWindow = null; });
}
function openSettingsTab() {
  openMainTab("settings");
}
async function sendClipboardToMainChat({ useTemplate = false, focusWindow = false } = {}) {
  const raw = clipboard.readText();
  const formatted = formatClipboardPrompt(raw, {
    useTemplate,
    template: effectiveClipboardTemplate(),
    truncMark: tt("clip.truncMark"),
  });
  if (focusWindow) {
    createMainWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  }
  if (formatted.empty) {
    if (!focusWindow && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("shell:toast", { type: "error", msg: tt("clip.empty") });
    }
    return { ok: false, empty: true };
  }
  const res = await dispatchChatPrompt("main", formatted.text);
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (res && res.ok) {
      mainWindow.webContents.send("shell:toast", {
        msg: formatted.truncated ? tt("clip.sentTrunc") : tt("clip.sent"),
      });
    } else {
      mainWindow.webContents.send("shell:toast", {
        msg: formatted.truncated ? tt("clip.fallbackTrunc") : tt("clip.fallback"),
      });
    }
  }
  return { ok: !!(res && res.ok), fallback: !!(res && res.fallback), truncated: formatted.truncated };
}
function logDeepLink(entry) {
  try {
    const p = path.join(app.getPath("userData"), "deeplink.log");
    const line = JSON.stringify(Object.assign({ ts: new Date().toISOString() }, entry));
    fs.appendFileSync(p, line + "\n", "utf8");
  } catch (_) {}
}
async function handleDeepLink(rawUrl) {
  const parsed = parseDeepLink(rawUrl);
  if (!parsed.ok) {
    logDeepLink({ ok: false, reason: parsed.reason, url: parsed.raw });
    return { ok: false, reason: parsed.reason };
  }
  logDeepLink({ ok: true, action: parsed.action, url: parsed.raw });
  if (parsed.action === "capture") {
    startCapture({ source: "deeplink" });
    return { ok: true, action: "capture" };
  }
  if (parsed.action === "tab") {
    openMainTab(parsed.tab);
    return { ok: true, action: "tab", tab: parsed.tab };
  }
  if (parsed.action === "send") {
    // An external deep link can be triggered by any app or web page, so sending text
    // into the user's chat must be confirmed explicitly. Panel buttons go through
    // panel:send and deliberately skip this.
    createMainWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
    let approved = false;
    try {
      const preview = parsed.text.length > 300 ? parsed.text.slice(0, 300) + "…" : parsed.text;
      const r = await dialog.showMessageBox(mainWindow || undefined, {
        type: "question",
        title: tt("dlg.dlSendTitle"),
        message: tt("dlg.dlSendMsg"),
        detail: preview,
        buttons: [tt("dlg.dlSendOk"), tt("dlg.cancel")],
        defaultId: 1,
        cancelId: 1,
      });
      approved = r.response === 0;
    } catch (_) { approved = false; }
    if (!approved) {
      logDeepLink({ ok: false, reason: "send-declined", url: parsed.raw });
      return { ok: false, action: "send", declined: true };
    }
    const r = await dispatchChatPrompt(parsed.mode, parsed.text);
    if (mainWindow && !mainWindow.isDestroyed() && r && r.fallback) {
      mainWindow.webContents.send("shell:toast", { msg: tt("clip.fallback") });
    }
    return { ok: !!(r && r.ok), action: "send", fallback: !!(r && r.fallback) };
  }
  return { ok: false };
}

// ---------- tray ----------
function trayIcon() {
  const iconPath = path.join(__dirname, "icon.png");
  if (fs.existsSync(iconPath)) return nativeImage.createFromPath(iconPath);
  return nativeImage.createEmpty();
}
function setCapturePref(patch) {
  Object.assign(settings, patch || {});
  saveSettings();
  refreshTray();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("shell:settings-updated", {
      hideOnCapture: settings.hideOnCapture !== false,
      hideCompatMode: !!settings.hideCompatMode,
    });
  }
}
function refreshTray() {
  if (!tray) return;
  const nRoots = authz ? authz.effectiveAuthorization.semanticRoots.length + authz.effectiveAuthorization.customRoots.length : 0;
  const hostLabel = hostStatus === "running" ? tt("tray.hostRunning", { n: nRoots }) : tt("tray.hostStopped");
  const menu = Menu.buildFromTemplate([
    { label: tt("tray.open"), click: createMainWindow },
    { label: tt("tray.quickChat", { key: settings.hotkey }), click: createQuickWindow },
    { label: tt("tray.sendClipboard", { key: settings.clipboardHotkey || DEFAULT_CLIPBOARD_HOTKEY }), click: () => sendClipboardToMainChat({ useTemplate: true, focusWindow: true }) },
    { label: tt("tray.capture", { key: settings.screenshotHotkey || DEFAULT_SHOT_HOTKEY }), click: () => startCapture({ source: "tray" }) },
    {
      label: tt("set.hideOnCapture"), type: "checkbox", checked: settings.hideOnCapture !== false,
      click: (item) => setCapturePref({ hideOnCapture: item.checked }),
    },
    {
      label: tt("tray.hideCompat"), type: "checkbox", checked: !!settings.hideCompatMode,
      click: (item) => setCapturePref({ hideCompatMode: item.checked }),
    },
    { type: "separator" },
    { label: hostLabel, enabled: false },
    { label: tt("tray.restartHost"), click: ensureHost },
    { label: tt("tray.settings"), click: openSettingsTab },
    {
      label: tt("tray.autostart"), type: "checkbox", checked: !!settings.autostart,
      click: (item) => { settings.autostart = item.checked; saveSettings(); app.setLoginItemSettings({ openAtLogin: settings.autostart }); },
    },
    { type: "separator" },
    { label: tt("tray.quit"), click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
  tray.setToolTip("Muse");
}
function registerHotkey() {
  try { globalShortcut.unregisterAll(); } catch (_) {}
  if (settings.hotkey) { try { globalShortcut.register(settings.hotkey, createQuickWindow); } catch (_) {} }
  if (settings.screenshotHotkey) { try { globalShortcut.register(settings.screenshotHotkey, () => startCapture({ source: "hotkey" })); } catch (_) {} }
  const clipKey = (settings && settings.clipboardHotkey) || DEFAULT_CLIPBOARD_HOTKEY;
  if (clipKey) {
    try {
      globalShortcut.register(clipKey, () => {
        sendClipboardToMainChat({ useTemplate: true, focusWindow: true });
      });
    } catch (_) {}
  }
}

// ---------- screenshot (native HDR capture + dual-mode hiding) ----------
let captureWin = null;
let pendingShot = null; // { image, scaleX, scaleY, imgSize, pendingNotification, compatTargets, restored }
let capturing = false;
let showCaptureWinFn = null;
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function screenshotsDir() { return path.join(app.getPath("userData"), "screenshots"); }
function ensureScreenshotsRoot() {
  const dir = screenshotsDir();
  fs.mkdirSync(dir, { recursive: true });
  const custom = authz.authorization.customRoots.slice();
  let authzDirty = false;
  if (!custom.some((c) => c.path.toLowerCase() === dir.toLowerCase())) {
    custom.push({ id: rootIdFor(dir), name: tt("shot.rootName"), path: dir });
    authz = buildAuthz(authz.authorization.semanticRoots, custom);
    saveAuthz();
    authzDirty = true;
  }
  // The settings handlers rebuild authz from settings.roots alone, so a root that
  // exists only in authz would be dropped by the next root change in the UI. Mirror
  // the screenshots root into settings.roots as well (verified by test/repro-shot-root.js).
  if (!settings.roots.some((r) => r && r.path && r.path.toLowerCase() === dir.toLowerCase())) {
    settings.roots.push({ id: rootIdFor(dir), name: tt("shot.rootName"), path: dir, paused: false });
    saveSettings();
  }
  return dir;
}
function resolveCaptureExe() {
  const override = process.env.MUSE_CAPTURE_EXE;
  if (override && override.trim()) return override.trim();
  const candidates = app.isPackaged
    ? [
        path.join(process.resourcesPath, "muse-capture.exe"),
        path.join(process.resourcesPath, "bin", "muse-capture.exe"),
        path.join(path.dirname(process.execPath), "resources", "muse-capture.exe"),
      ]
    : [
        path.join(__dirname, "..", "native", "muse-capture", "target", "release", "muse-capture.exe"),
        path.join(__dirname, "..", "native", "muse-capture", "muse-capture.exe"),
        path.join(process.resourcesPath || "", "muse-capture.exe"),
      ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  throw new Error(tt("err.noCaptureExe"));
}
function decodeCapturedImage(buf) {
  if (!buf || !buf.length) return nativeImage.createEmpty();
  if (buf.length >= 54 && buf[0] === 0x42 && buf[1] === 0x4d) {
    const dataOffset = buf.readUInt32LE(10);
    const width = buf.readInt32LE(18);
    const rawHeight = buf.readInt32LE(22);
    const bpp = buf.readUInt16LE(28);
    const height = Math.abs(rawHeight);
    const topDown = rawHeight < 0;
    const rowBytes = width * 4;
    if (width > 0 && height > 0 && bpp === 32 && buf.length >= dataOffset + rowBytes * height) {
      let bgra;
      if (topDown) {
        bgra = Buffer.from(buf.subarray(dataOffset, dataOffset + rowBytes * height));
      } else {
        bgra = Buffer.allocUnsafe(rowBytes * height);
        for (let y = 0; y < height; y++) {
          const srcStart = dataOffset + (height - 1 - y) * rowBytes;
          buf.copy(bgra, y * rowBytes, srcStart, srcStart + rowBytes);
        }
      }
      return nativeImage.createFromBitmap(bgra, { width, height });
    }
  }
  return nativeImage.createFromBuffer(buf);
}
function runNativeCapture(physPoint, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    let exe;
    try { exe = resolveCaptureExe(); } catch (e) { return reject(e); }
    const args = ["--point", String(Math.round(physPoint.x)), String(Math.round(physPoint.y))];
    const child = spawn(exe, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const chunks = [];
    let stderr = "";
    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) reject(err); else resolve(val);
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch (_) {}
      finish(new Error(tt("err.captureTimeout")));
    }, timeoutMs);
    child.stdout.on("data", (d) => chunks.push(d));
    child.stderr.on("data", (d) => { stderr += d.toString("utf8"); });
    child.on("error", (err) => finish(new Error(tt("err.captureStart", { msg: (err && err.message ? err.message : String(err)) }))));
    child.on("close", (code, signal) => {
      if (settled) return;
      const lines = stderr.trim().split(/\r?\n/).filter(Boolean);
      const lastLine = lines.length ? lines[lines.length - 1] : "";
      if (code !== 0) {
        return finish(new Error(lastLine || (signal ? tt("err.captureAbort", { signal }) : tt("err.captureFail", { code }))));
      }
      let meta = null;
      for (let i = lines.length - 1; i >= 0; i--) {
        try { meta = JSON.parse(lines[i]); break; } catch (_) {}
      }
      const buf = Buffer.concat(chunks);
      const image = decodeCapturedImage(buf);
      if (!buf.length || image.isEmpty()) {
        return finish(new Error(tt("err.decode")));
      }
      finish(null, { image, meta });
    });
  });
}
function snapshotTargetWindows() {
  const out = [];
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w || w.isDestroyed() || w === captureWin) continue;
    if (w.isVisible() && !w.isMinimized()) {
      out.push({ win: w, wasFocused: w.isFocused() });
    }
  }
  return out;
}
function restoreCompatWindows(records) {
  if (!Array.isArray(records)) return;
  for (const rec of records) {
    const w = rec && rec.win;
    if (!w || w.isDestroyed()) continue;
    try {
      if (rec.wasFocused) { w.show(); w.focus(); }
      else { w.showInactive(); }
    } catch (_) {}
  }
}
function notifyCaptureError(message) {
  try {
    if (Notification.isSupported()) {
      new Notification({ title: tt("cap.failTitle"), body: message }).show();
    }
  } catch (_) {}
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("shell:toast", { type: "error", message: tt("cap.failToast", { msg: message }) });
    }
  } catch (_) {}
}
function matchDisplayFromMeta(meta, fallback) {
  if (!meta || typeof meta.left !== "number" || typeof meta.right !== "number") return fallback;
  try {
    for (const d of screen.getAllDisplays()) {
      const pr = screen.dipToScreenRect(null, d.bounds);
      if (
        Math.abs(pr.x - meta.left) <= 2 &&
        Math.abs(pr.y - meta.top) <= 2 &&
        Math.abs(pr.x + pr.width - meta.right) <= 2 &&
        Math.abs(pr.y + pr.height - meta.bottom) <= 2
      ) {
        return d;
      }
    }
  } catch (_) {}
  return fallback;
}
function recordCaptureDiag(entry) {
  try {
    const p = path.join(app.getPath("userData"), "capture-diag.json");
    let list = [];
    try {
      const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
      if (Array.isArray(parsed)) list = parsed;
    } catch (_) {}
    list.push(Object.assign({ ts: new Date().toISOString(), appVersion: app.getVersion() }, entry));
    if (list.length > 10) list = list.slice(-10);
    fs.writeFileSync(p, JSON.stringify(list, null, 2), "utf8");
  } catch (_) {}
}
async function startCapture(opts = {}) {
  if (captureWin && !captureWin.isDestroyed()) { captureWin.focus(); return; }
  if (capturing) return;
  capturing = true;
  const source = (opts && opts.source) || "renderer";
  let targetDisplay = screen.getPrimaryDisplay();
  let cursorPhys = { x: 0, y: 0 };
  try {
    const cursorDip = screen.getCursorScreenPoint();
    targetDisplay = screen.getDisplayNearestPoint(cursorDip);
    cursorPhys = screen.dipToScreenPoint(cursorDip);
  } catch (_) {}

  if (source === "tray" || source === "menu") await sleep(100);

  const hideEnabled = settings.hideOnCapture !== false;
  const compatMode = !!settings.hideCompatMode;
  const hiddenTargets = hideEnabled ? snapshotTargetWindows() : [];
  let compatHidden = false;
  let protectionSet = false;
  let handedOffToCaptureWin = false;

  try {
    if (hideEnabled && hiddenTargets.length) {
      if (compatMode) {
        for (const t of hiddenTargets) {
          if (!t.win.isDestroyed()) t.win.hide();
        }
        compatHidden = true;
        await sleep(225);
      } else {
        for (const t of hiddenTargets) {
          if (!t.win.isDestroyed()) t.win.setContentProtection(true);
        }
        protectionSet = true;
        await sleep(85);
      }
    }

    let captured;
    try {
      captured = await runNativeCapture(cursorPhys);
    } finally {
      if (protectionSet) {
        for (const t of hiddenTargets) {
          if (!t.win.isDestroyed()) { try { t.win.setContentProtection(false); } catch (_) {} }
        }
        protectionSet = false;
      }
    }

    const { image, meta } = captured;
    targetDisplay = matchDisplayFromMeta(meta, targetDisplay);
    const imgSize = image.getSize();
    recordCaptureDiag({ ok: true, source, hideEnabled, compatMode, meta, imgSize });
    const bounds = targetDisplay.bounds;
    const scaleX = imgSize.width / Math.max(1, bounds.width);
    const scaleY = imgSize.height / Math.max(1, bounds.height);

    pendingShot = {
      image,
      scaleX,
      scaleY,
      imgSize,
      source,
      hideEnabled,
      compatMode,
      pendingNotification: null,
      sendPromptAfterClose: "",
      compatTargets: compatHidden ? hiddenTargets : null,
      restored: false,
    };

    captureWin = new BrowserWindow({
      x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
      frame: false, transparent: false, backgroundColor: "#000000",
      resizable: false, movable: false, fullscreenable: false,
      alwaysOnTop: true, skipTaskbar: true, show: false, enableLargerThanScreen: true,
      webPreferences: { preload: path.join(__dirname, "preload-capture.js"), contextIsolation: true, sandbox: false },
    });
    captureWin.setBounds(bounds);
    captureWin.setAlwaysOnTop(true, "screen-saver");

    let shown = false;
    let readyToShow = false;
    let imgReady = false;
    let fallbackTimer = null;
    const doShow = () => {
      if (shown || !captureWin || captureWin.isDestroyed()) return;
      shown = true;
      if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
      captureWin.show();
      captureWin.focus();
    };
    const maybeShow = () => {
      if (shown) return;
      if (readyToShow && imgReady) setTimeout(doShow, 30);
    };
    showCaptureWinFn = () => {
      imgReady = true;
      maybeShow();
    };
    captureWin.once("ready-to-show", () => {
      readyToShow = true;
      maybeShow();
      if (!shown && !fallbackTimer) fallbackTimer = setTimeout(doShow, 800);
    });

    captureWin.on("closed", () => {
      const shot = pendingShot;
      captureWin = null;
      pendingShot = null;
      capturing = false;
      showCaptureWinFn = null;
      if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
      if (shot && shot.compatTargets && !shot.restored) {
        shot.restored = true;
        restoreCompatWindows(shot.compatTargets);
      }
      if (shot && shot.pendingNotification) {
        const note = shot.pendingNotification;
        setTimeout(() => {
          try {
            if (Notification.isSupported()) new Notification(note).show();
          } catch (_) {}
        }, 40);
      }
      if (shot && shot.sendPromptAfterClose) {
        const promptToSend = shot.sendPromptAfterClose;
        setTimeout(async () => {
          createMainWindow();
          const r = await dispatchChatPrompt("main", promptToSend);
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send("shell:toast", {
              msg: r && r.ok ? tt("cap.sentToast") : tt("cap.sentFallbackToast"),
            });
          }
        }, 120);
      }
    });

    await captureWin.loadFile(path.join(__dirname, "capture.html"), { query: { lang: currentLang() } });
    handedOffToCaptureWin = true;
  } catch (err) {
    if (protectionSet) {
      for (const t of hiddenTargets) {
        if (!t.win.isDestroyed()) { try { t.win.setContentProtection(false); } catch (_) {} }
      }
      protectionSet = false;
    }
    if (compatHidden && !handedOffToCaptureWin) {
      if (pendingShot) pendingShot.restored = true;
      restoreCompatWindows(hiddenTargets);
    }
    if (captureWin && !captureWin.isDestroyed() && !handedOffToCaptureWin) {
      try { captureWin.destroy(); } catch (_) {}
      captureWin = null;
    }
    if (!handedOffToCaptureWin) {
      pendingShot = null;
      capturing = false;
      showCaptureWinFn = null;
    }
    recordCaptureDiag({ ok: false, source, hideEnabled, compatMode, error: err && err.message ? err.message : String(err) });
    notifyCaptureError(err && err.message ? err.message : String(err));
  }
}
function finishCapture(payload) {
  const shot = pendingShot;
  if (!shot || !payload) {
    if (captureWin && !captureWin.isDestroyed()) captureWin.close();
    return;
  }
  const rect = payload.rect || payload;
  const action = payload.action || "save";
  const annotatedDataUrl = typeof payload.annotatedDataUrl === "string" ? payload.annotatedDataUrl : "";
  try {
    let finalImg = null;
    if (annotatedDataUrl && annotatedDataUrl.startsWith("data:image/")) {
      finalImg = nativeImage.createFromDataURL(annotatedDataUrl);
    }
    if ((!finalImg || finalImg.isEmpty()) && rect) {
      const rx = Math.max(0, Math.round(rect.x * shot.scaleX));
      const ry = Math.max(0, Math.round(rect.y * shot.scaleY));
      const rw = Math.min(shot.imgSize.width - rx, Math.round(rect.width * shot.scaleX));
      const rh = Math.min(shot.imgSize.height - ry, Math.round(rect.height * shot.scaleY));
      if (rw > 0 && rh > 0) {
        finalImg = shot.image.crop({ x: rx, y: ry, width: rw, height: rh });
      }
    }
    if (finalImg && !finalImg.isEmpty()) {
      if (action === "copy") {
        clipboard.writeImage(finalImg);
        shot.pendingNotification = {
          title: tt("cap.copiedTitle"),
          body: tt("cap.copiedBody"),
        };
      } else {
        const dir = ensureScreenshotsRoot();
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        const file = path.join(dir, `screenshot-${stamp}.png`);
        fs.writeFileSync(file, finalImg.toPNG());
        clipboard.writeImage(finalImg);
        if (action === "send") {
          shot.sendPromptAfterClose = effectiveCapturePrompt();
        } else {
          shot.pendingNotification = {
            title: tt("cap.savedTitle"),
            body: tt("cap.savedBody"),
          };
        }
      }
    }
  } catch (err) {
    try { recordCaptureDiag(formatCaptureDiagError(shot, settings, err)); } catch (_) {}
    try { notifyCaptureError(err && err.message ? err.message : String(err)); } catch (_) {}
  }
  if (captureWin && !captureWin.isDestroyed()) captureWin.close();
}
ipcMain.handle("capture:get-source", () => (pendingShot ? pendingShot.image.toDataURL() : ""));
ipcMain.on("capture:ready", () => { if (showCaptureWinFn) showCaptureWinFn(); });
ipcMain.on("capture:done", (_e, rect) => finishCapture(rect));
ipcMain.on("capture:cancel", () => { if (captureWin && !captureWin.isDestroyed()) captureWin.close(); });
ipcMain.on("shell:capture", () => startCapture({ source: "renderer" }));
ipcMain.on("shell:capture-menu", () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const menu = Menu.buildFromTemplate([
    { label: tt("cap.selectNow", { key: settings.screenshotHotkey || DEFAULT_SHOT_HOTKEY }), click: () => startCapture({ source: "menu" }) },
    { type: "separator" },
    {
      label: tt("set.hideOnCapture"), type: "checkbox", checked: settings.hideOnCapture !== false,
      click: (item) => setCapturePref({ hideOnCapture: item.checked }),
    },
    {
      label: tt("tray.hideCompat"), type: "checkbox", checked: !!settings.hideCompatMode,
      click: (item) => setCapturePref({ hideCompatMode: item.checked }),
    },
  ]);
  menu.popup({ window: mainWindow });
});

// ---------- IPC ----------
ipcMain.on("shell:chat-rect", (_e, rect) => {
  if (!chatView || !rect) return;
  lastChatRect = { x: Number(rect.x) || 0, y: Number(rect.y) || 0, width: Number(rect.width) || 0, height: Number(rect.height) || 0 };
  applyChatBounds(false);
});
// Native WebContentsView always paints above HTML, so while a popover is open we swap the chat view for a snapshot.
// capturePage() is async, so a close can land while a snapshot is still in flight. popoverSeq / popoverWantHidden
// track the latest intent: when the capture resolves we re-check it and abandon hiding if the popover was closed
// in the meantime, otherwise the chat area would freeze on a static snapshot with no way back.
let popoverSeq = 0;
let popoverWantHidden = false;
ipcMain.handle("shell:popover", async (_e, open) => {
  if (!chatView || chatView.webContents.isDestroyed()) return "";
  const seq = ++popoverSeq;
  popoverWantHidden = !!open;
  if (open) {
    if (popoverHidden) return "";
    let snap = "";
    try {
      const img = await chatView.webContents.capturePage();
      if (img && !img.isEmpty()) snap = "data:image/jpeg;base64," + img.toJPEG(72).toString("base64");
    } catch (_) {}
    // A close (or a newer open) arrived while we were capturing — the intent changed,
    // so do not hide the chat view. Returning the snapshot is harmless: the renderer
    // only applies it while a popover is actually open.
    if (seq !== popoverSeq || !popoverWantHidden) return snap;
    chatView.setVisible(false);
    popoverHidden = true;
    return snap;
  }
  if (popoverHidden) {
    popoverHidden = false;
    chatView.setVisible(true);
    applyChatBounds(true);
  }
  return "";
});
ipcMain.handle("i18n:get", () => ({ setting: (settings && settings.language) || "auto", lang: currentLang() }));
ipcMain.handle("panel:get", () => getPanelState());
ipcMain.handle("radar:get", () => getRadarState());
ipcMain.handle("repos:get", () => getReposState());
ipcMain.handle("repos:open-url", async (_e, url) => {
  if (!isSafeHttpUrl(url)) return false;
  await shell.openExternal(String(url).trim());
  return true;
});
ipcMain.handle("skills:get", () => getSkillsState());
ipcMain.handle("credentials:get", () => getCredentialsState());
ipcMain.handle("panel:toggle", (_e, target) => {
  const res = toggleCheckboxInFile(panelPath(), target);
  return { result: res, state: getPanelState() };
});
ipcMain.handle("panel:send", (_e, payload) => dispatchChatPrompt(payload && payload.mode, payload && payload.text));
ipcMain.handle("shell:get-journal", (_e, n) => readJournal(n || 200));
ipcMain.handle("shell:host-status", async () => { const up = await hostPing(); hostStatus = up ? "running" : "stopped"; return up; });
ipcMain.handle("shell:tailscale-status", () => getTailscaleQuickStatus());
ipcMain.handle("shell:host-roots", () => hostCall("/v1/roots"));
ipcMain.handle("shell:host-list", (_e, root, p) => hostCall("/v1/list", { root, path: p || "" }));
ipcMain.handle("shell:host-read", (_e, root, p) => hostCall("/v1/read", { root, path: p || "" }));
ipcMain.handle("shell:open-latest-shot", async () => {
  const latest = getLatestShotPath();
  try {
    await shell.openPath(latest || screenshotsDir());
    return true;
  } catch { return false; }
});
let pinWin = null;
function getLatestShotPath() {
  const dir = screenshotsDir();
  try {
    const files = fs.readdirSync(dir).filter((f) => /\.png$/i.test(f))
      .map((f) => ({ p: path.join(dir, f), t: fs.statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    return files.length ? files[0].p : "";
  } catch { return ""; }
}
function openPinShotWindow(shotPath) {
  if (!shotPath || !fs.existsSync(shotPath)) return { ok: false, error: tt("shot.none") };
  let initW = 460;
  let initH = 320;
  try {
    const img = nativeImage.createFromPath(shotPath);
    const sz = img.getSize();
    if (sz.width > 0 && sz.height > 0) {
      const scale = Math.min(1, 600 / sz.width, 440 / sz.height);
      initW = Math.max(240, Math.round(sz.width * scale));
      initH = Math.max(180, Math.round(sz.height * scale) + 28);
    }
  } catch (_) {}
  const payload = { filePath: shotPath, name: path.basename(shotPath), fileUrl: pathToFileURL(shotPath).toString() };
  if (pinWin && !pinWin.isDestroyed()) {
    pinWin.setSize(initW, initH);
    pinWin.show();
    pinWin.focus();
    pinWin.webContents.send("pin:set-image", payload);
    return { ok: true, filePath: shotPath };
  }
  pinWin = new BrowserWindow({
    width: initW,
    height: initH,
    minWidth: 200,
    minHeight: 140,
    frame: false,
    alwaysOnTop: true,
    resizable: true,
    title: tt("pin.windowTitle"),
    backgroundColor: "#141414",
    webPreferences: {
      preload: path.join(__dirname, "preload-pin.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  try { pinWin.setAlwaysOnTop(true, "floating"); } catch (_) {}
  pinWin.on("closed", () => { pinWin = null; });
  pinWin.webContents.once("did-finish-load", () => {
    if (pinWin && !pinWin.isDestroyed()) pinWin.webContents.send("pin:set-image", payload);
  });
  pinWin.loadFile(path.join(__dirname, "pin-shot.html"), { query: { lang: currentLang() } });
  return { ok: true, filePath: shotPath };
}
function copyLatestShotToClipboard() {
  const latest = getLatestShotPath();
  if (!latest) return { ok: false, error: tt("shot.none") };
  clipboard.writeText(latest);
  return { ok: true, filePath: latest };
}
ipcMain.on("pin:close", () => {
  if (pinWin && !pinWin.isDestroyed()) pinWin.close();
});
ipcMain.on("pin:zoom", (_e, factor) => {
  if (!pinWin || pinWin.isDestroyed()) return;
  const f = Number(factor);
  if (!Number.isFinite(f) || f <= 0) return;
  const [w, h] = pinWin.getSize();
  const nw = Math.min(1400, Math.max(200, Math.round(w * f)));
  const nh = Math.min(1000, Math.max(140, Math.round(h * f)));
  pinWin.setSize(nw, nh);
});
ipcMain.handle("pin:copy-path", (_e, filePath) => {
  if (!filePath) return false;
  clipboard.writeText(String(filePath));
  return true;
});
ipcMain.handle("shell:pin-latest-shot", () => openPinShotWindow(getLatestShotPath()));
ipcMain.handle("shell:copy-latest-shot-path", () => copyLatestShotToClipboard());
ipcMain.on("shell:latest-shot-menu", () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const latest = getLatestShotPath();
  const menu = Menu.buildFromTemplate([
    { label: tt("latest.open"), enabled: !!latest, click: () => shell.openPath(latest || screenshotsDir()) },
    {
      label: tt("latest.pin"), enabled: !!latest,
      click: () => {
        const res = openPinShotWindow(latest);
        if (!res.ok && mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("shell:toast", { msg: res.error || tt("shot.none") });
      },
    },
    {
      label: tt("latest.copyPath"), enabled: !!latest,
      click: () => {
        const res = copyLatestShotToClipboard();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("shell:toast", { msg: res.ok ? tt("shot.pathCopied") : (res.error || tt("shot.none")) });
        }
      },
    },
    { type: "separator" },
    { label: tt("latest.openFolder"), click: () => shell.openPath(screenshotsDir()) },
  ]);
  menu.popup({ window: mainWindow });
});
ipcMain.handle("cmds:get", () => loadOrInitCommands(path.join(app.getPath("userData"), "commands.json"), currentLang()));
function currentRepoUrl() {
  return resolveRepoUrl({ settings });
}
ipcMain.handle("shell:open-desktop", async () => { await shell.openPath(app.getPath("desktop")); return true; });
ipcMain.handle("shell:open-github", async () => {
  const url = currentRepoUrl();
  if (!url) return false;
  await shell.openExternal(url);
  return true;
});
ipcMain.handle("shell:open-quick-link", async (_e, link) => {
  if (!link || typeof link !== "object") return false;
  if (link.type === "folder" && typeof link.target === "string" && link.target.trim()) {
    const res = await shell.openPath(link.target.trim());
    return !res;
  }
  if (link.type === "url" && isSafeHttpUrl(link.target)) {
    await shell.openExternal(String(link.target).trim());
    return true;
  }
  return false;
});
ipcMain.handle("panel:open-file", async () => {
  const fp = panelPath();
  if (!fs.existsSync(fp)) {
    await shell.openPath(app.getPath("userData"));
    return { ok: false, missing: true, filePath: fp };
  }
  const errMsg = await shell.openPath(fp);
  return { ok: !errMsg, error: errMsg || "", filePath: fp };
});
ipcMain.handle("files:copy-path", (_e, rootId, relPath) => {
  const full = resolveJournalTargetPath({ root: rootId, path: relPath }, settings, authz, app.getPath("home"));
  if (!full) return { ok: false, error: tt("err.resolvePath") };
  clipboard.writeText(full);
  return { ok: true, path: full };
});
ipcMain.handle("shell:send-clipboard", () => sendClipboardToMainChat({ useTemplate: false, focusWindow: false }));
ipcMain.handle("shots:cleanup-now", () => cleanupScreenshots(screenshotsDir(), {
  enabled: settings.shotRetentionEnabled !== false,
  maxDays: settings.shotRetentionDays,
  maxCount: settings.shotRetentionMaxCount,
}));
ipcMain.handle("settings:get", () => {
  reloadAuthzFromDisk();
  const repoUrl = currentRepoUrl();
  return {
  authz,
  chips: buildChipListFromState(settings, authz),
  allCustomRoots: settings.roots || [],
  hostStatus,
  hotkey: settings.hotkey,
  screenshotHotkey: settings.screenshotHotkey || DEFAULT_SHOT_HOTKEY,
  clipboardHotkey: settings.clipboardHotkey || DEFAULT_CLIPBOARD_HOTKEY,
  clipboardPromptTemplate: effectiveClipboardTemplate(),
  captureSendPrompt: effectiveCapturePrompt(),
  language: (settings && settings.language) || "auto",
  lang: currentLang(),
  captureSendPromptIsDefault: !(typeof settings.captureSendPrompt === "string" && settings.captureSendPrompt.trim()),
  clipboardTemplateIsDefault: !(typeof settings.clipboardPromptTemplate === "string" && settings.clipboardPromptTemplate.trim()),
  shotRetentionEnabled: settings.shotRetentionEnabled !== false,
  shotRetentionDays: Number.isFinite(Number(settings.shotRetentionDays)) ? Math.max(1, Math.round(Number(settings.shotRetentionDays))) : 30,
  shotRetentionMaxCount: Number.isFinite(Number(settings.shotRetentionMaxCount)) ? Math.max(1, Math.round(Number(settings.shotRetentionMaxCount))) : 200,
  hideOnCapture: settings.hideOnCapture !== false,
  hideCompatMode: !!settings.hideCompatMode,
  panelAutoCollapse: settings.panelAutoCollapse !== false,
  panelOnlyUndone: !!settings.panelOnlyUndone,
  panelExpandedSections: Array.isArray(settings.panelExpandedSections) ? settings.panelExpandedSections : [],
  reposExpandedGroups: Array.isArray(settings.reposExpandedGroups) ? settings.reposExpandedGroups : [],
  skillsExpandedGroups: Array.isArray(settings.skillsExpandedGroups) ? settings.skillsExpandedGroups : [],
  credentialsExpandedGroups: Array.isArray(settings.credentialsExpandedGroups) ? settings.credentialsExpandedGroups : [],
  radarCollapsed: !!settings.radarCollapsed,
  radarLowNotifyEnabled: settings.radarLowNotifyEnabled !== false,
  radarFullNotifyEnabled: settings.radarFullNotifyEnabled !== false,
  radarLowThreshold: Number.isFinite(Number(settings.radarLowThreshold)) ? Number(settings.radarLowThreshold) : 20,
  panelWidth: clampPanelWidth(settings.panelWidth),
  quickLinks: normalizeQuickLinks(settings.quickLinks, app.getPath("desktop"), tt("sem.desktop"), repoUrl),
  repoUrl,
  bridgePaused: !!settings.bridgePaused,
  accessMode: settings.accessMode === "ssh" ? "ssh" : "host",
  sshPublicKey: settings.sshPublicKey || "",
  autostart: settings.autostart,
  barColorMode: settings.barColorMode || "follow",
  barColor: settings.barColor || "#9558d6",
  version: app.getVersion(),
  };
});
ipcMain.handle("settings:set-semantic", (_e, payload) => {
  reloadAuthzFromDisk();
  let next;
  if (payload && typeof payload === "object" && !Array.isArray(payload) && typeof payload.id === "string") {
    const states = computeSemanticCheckboxStates(authz);
    const active = new Set(
      Object.entries(states)
        .filter(([, st]) => st.checked || st.paused)
        .map(([k]) => k)
    );
    const targetId = payload.id;
    if (payload.enabled) {
      active.add(targetId);
    } else {
      active.delete(targetId);
    }
    settings.pausedSemanticRoots = (settings.pausedSemanticRoots || []).filter((s) => s !== targetId);
    next = [...active];
  } else {
    next = Array.isArray(payload) ? payload : [];
    settings.pausedSemanticRoots = (settings.pausedSemanticRoots || []).filter((s) => !next.includes(s));
  }
  saveSettings();
  authz = buildAuthz(next, settings.roots);
  saveAuthz();
  reloadAuthzFromDisk();
  refreshTray();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("shell:settings-updated", { authzUpdated: true });
  }
  return { ok: true, authz, chips: buildChipListFromState(settings, authz) };
});
ipcMain.handle("settings:add-root", async () => {
  reloadAuthzFromDisk();
  const r = await dialog.showOpenDialog({ properties: ["openDirectory"] });
  if (!r.canceled && r.filePaths.length) {
    const p = r.filePaths[0];
    const existing = (settings.roots || []).find((c) => c.path.toLowerCase() === p.toLowerCase());
    if (existing) {
      existing.paused = false;
    } else {
      settings.roots.push({ id: rootIdFor(p), name: path.basename(p) || p, path: p, paused: false });
    }
    saveSettings();
    authz = buildAuthz(authz.authorization.semanticRoots, settings.roots);
    saveAuthz();
    reloadAuthzFromDisk();
    refreshTray();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("shell:settings-updated", { authzUpdated: true });
    }
  }
  return { authz, allCustomRoots: settings.roots, chips: buildChipListFromState(settings, authz) };
});
ipcMain.handle("settings:remove-root", (_e, id) => {
  reloadAuthzFromDisk();
  settings.roots = (settings.roots || []).filter((c) => c.id !== id);
  saveSettings();
  authz = buildAuthz(authz.authorization.semanticRoots, settings.roots);
  saveAuthz();
  reloadAuthzFromDisk();
  refreshTray();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("shell:settings-updated", { authzUpdated: true });
  }
  return { authz, allCustomRoots: settings.roots, chips: buildChipListFromState(settings, authz) };
});
ipcMain.handle("authz:toggle-root", (_e, rootId) => {
  reloadAuthzFromDisk();
  const res = toggleRootState(settings, rootId, authz);
  if (!res.toggled) return { ok: false, error: res.error || tt("err.toggleFail") };
  let sem = Array.isArray(authz && authz.authorization && authz.authorization.semanticRoots)
    ? authz.authorization.semanticRoots.slice()
    : [];
  if (res.kind === "semantic") {
    const short = rootId.replace(/^sem-/, "");
    if (!res.paused && !sem.includes(short)) sem.push(short);
  }
  saveSettings();
  authz = buildAuthz(sem, settings.roots);
  saveAuthz();
  reloadAuthzFromDisk();
  refreshTray();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("shell:settings-updated", { authzUpdated: true });
  }
  return { ok: true, ...res, authz, chips: buildChipListFromState(settings, authz) };
});
const CONNECT_ERR_KEYS = {
  EMPTY: "connect.errKeyEmpty",
  MULTILINE: "connect.errKeyMultiline",
  INVALID_CHARS: "connect.errKeyChars",
  INVALID_TYPE: "connect.errKeyType",
  INVALID_BLOB: "connect.errKeyBlob",
  UAC_CANCELLED: "connect.errUacCancelled",
  TS_DOWNLOAD_FAILED: "connect.errTsDownload",
  TS_DOWNLOAD_UNTRUSTED_URL: "connect.errTsDownload",
  TS_DOWNLOAD_TOO_MANY_REDIRECTS: "connect.errTsDownload",
  TS_DOWNLOAD_TIMEOUT: "connect.errTsDownload",
  TS_INSTALL_FAILED: "connect.errTsInstall",
  TS_LOGIN_TIMEOUT: "connect.errTsLoginTimeout",
  OPENSSH_INSTALL_FAILED: "connect.errOpenSsh",
  WRITE_KEY_ACL_FAILED: "connect.errWriteKey",
  SSHD_START_FAILED: "connect.errSshdStart",
  PORT_22_NOT_LISTENING: "connect.errPort22",
  SELF_CHECK_FAILED: "connect.errSelfCheck",
  DISCONNECT_FAILED: "connect.errDisconnect",
};
function connectErrorMessage(code, detail) {
  const key = CONNECT_ERR_KEYS[code];
  if (key) return tt(key);
  return detail || code || tt("common.failed");
}
function connectCardLabels() {
  return {
    title: tt("connect.cardTitle"),
    device: tt("connect.cardDevice"),
    ip: tt("connect.cardIp"),
    user: tt("connect.cardUser"),
    sshd: tt("connect.cardSshd"),
    fingerprint: tt("connect.cardFp"),
    running: tt("connect.cardRunning"),
    stopped: tt("connect.cardStopped"),
    hint: tt("connect.cardHint"),
  };
}
function notifyAccessModeChanged() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("shell:settings-updated", {
      bridgePaused: !!settings.bridgePaused,
      accessMode: settings.accessMode === "ssh" ? "ssh" : "host",
    });
  }
}
function enterSshMode({ normalizedKey }) {
  settings.accessMode = "ssh";
  settings.sshManagedKey = normalizedKey;
  settings.sshPublicKey = normalizedKey;
  applyExternalBridgePause({
    userDataDir: app.getPath("userData"),
    settings,
    authz,
    wantPaused: true,
    writeFileAtomic,
  });
  saveSettings();
  saveAuthz();
  refreshTray();
  notifyAccessModeChanged();
}
function exitSshMode() {
  settings.accessMode = "host";
  settings.sshManagedKey = "";
  applyExternalBridgePause({
    userDataDir: app.getPath("userData"),
    settings,
    authz,
    wantPaused: false,
    writeFileAtomic,
  });
  saveSettings();
  saveAuthz();
  refreshTray();
  notifyAccessModeChanged();
}
ipcMain.handle("host:set-paused", (_e, paused) => {
  const wantPaused = !!paused;
  if (settings && settings.accessMode === "ssh" && !wantPaused) {
    return { ok: false, bridgePaused: true, error: tt("connect.errBridgeLockedBySsh") };
  }
  applyExternalBridgePause({
    userDataDir: app.getPath("userData"),
    settings,
    authz,
    wantPaused,
    writeFileAtomic,
  });
  saveSettings();
  saveAuthz();
  refreshTray();
  notifyAccessModeChanged();
  return { ok: true, bridgePaused: settings.bridgePaused };
});
let connectInProgress = false;
ipcMain.handle("connect:status", async () => {
  return probeConnectStatus({ settings, deps: { cardLabels: connectCardLabels() } });
});
ipcMain.handle("connect:save-key", (_e, rawKey) => {
  const txt = typeof rawKey === "string" ? rawKey : "";
  if (!txt.trim()) {
    settings.sshPublicKey = "";
    saveSettings();
    return { ok: true, empty: true, normalized: "", fingerprint: "" };
  }
  const res = validateSshPublicKey(txt);
  if (!res.ok) {
    return { ok: false, code: res.code, error: connectErrorMessage(res.code) };
  }
  settings.sshPublicKey = res.normalized;
  saveSettings();
  return { ok: true, empty: false, normalized: res.normalized, fingerprint: res.fingerprint };
});
ipcMain.handle("connect:start", async (_e, rawKey) => {
  if (connectInProgress) {
    return { ok: false, code: "BUSY", error: tt("connect.errBusy") };
  }
  const keyInput = typeof rawKey === "string" ? rawKey : (settings.sshPublicKey || "");
  const check = validateSshPublicKey(keyInput);
  if (!check.ok) {
    return { ok: false, code: check.code, error: connectErrorMessage(check.code) };
  }
  settings.sshPublicKey = check.normalized;
  saveSettings();
  connectInProgress = true;
  try {
    const res = await runOneClickConnectFlow({
      publicKey: check.normalized,
      onProgress: (payload) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("connect:progress", payload);
        }
      },
      enterSshMode: ({ normalizedKey }) => enterSshMode({ normalizedKey }),
      deps: {
        openExternal: (url) => shell.openExternal(url),
        cardLabels: connectCardLabels(),
      },
      translateError: connectErrorMessage,
    });
    const status = await probeConnectStatus({ settings, deps: { cardLabels: connectCardLabels() } });
    return Object.assign({}, res, { status });
  } finally {
    connectInProgress = false;
  }
});
ipcMain.handle("connect:disconnect", async () => {
  if (connectInProgress) {
    return { ok: false, code: "BUSY", error: tt("connect.errBusy") };
  }
  const r = await dialog.showMessageBox(mainWindow || undefined, {
    type: "warning",
    title: tt("connect.disconnectConfirmTitle"),
    message: tt("connect.disconnectConfirmMsg"),
    buttons: [tt("connect.disconnectConfirmOk"), tt("dlg.cancel")],
    defaultId: 1,
    cancelId: 1,
  });
  if (r.response !== 0) {
    return { ok: false, cancelled: true };
  }
  connectInProgress = true;
  try {
    const res = await runDisconnectFlow({
      managedKey: settings.sshManagedKey || "",
      fallbackKey: settings.sshPublicKey || "",
      exitSshMode: () => exitSshMode(),
      translateError: connectErrorMessage,
    });
    const status = await probeConnectStatus({ settings, deps: { cardLabels: connectCardLabels() } });
    return Object.assign({}, res, { status });
  } finally {
    connectInProgress = false;
  }
});
ipcMain.handle("connect:copy-card", (_e, text) => {
  const s = typeof text === "string" ? text.trim() : "";
  if (!s) return { ok: false };
  clipboard.writeText(s);
  return { ok: true };
});
ipcMain.handle("journal:reveal", async (_e, entry) => {
  const target = resolveJournalTargetPath(entry, settings, authz, app.getPath("home"));
  if (!target) return { ok: false, error: tt("err.journalNoPath") };
  if (fs.existsSync(target)) {
    shell.showItemInFolder(target);
    return { ok: true, target };
  }
  let cur = path.dirname(target);
  while (cur && cur.length > 3) {
    if (fs.existsSync(cur)) {
      await shell.openPath(cur);
      return { ok: true, target: cur, fallbackDir: true };
    }
    cur = path.dirname(cur);
  }
  return { ok: false, error: tt("err.targetMissing") };
});
function resolveInstallPaths() {
  const exeDir = path.dirname(process.execPath);
  const maybeVersions = path.resolve(exeDir, "..", "..");
  if (path.basename(maybeVersions).toLowerCase() === "versions" && fs.existsSync(maybeVersions)) {
    return { installRoot: path.dirname(maybeVersions), versionsDir: maybeVersions };
  }
  const fallbackRoot = path.join(process.env.LOCALAPPDATA || path.join(app.getPath("home"), "AppData", "Local"), "Programs", "Muse");
  return { installRoot: fallbackRoot, versionsDir: path.join(fallbackRoot, "versions") };
}
function compareSemverDesc(a, b) {
  const pa = String(a).replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/i, "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pb[i] || 0) - (pa[i] || 0);
    if (diff !== 0) return diff;
  }
  return String(b).localeCompare(String(a));
}
function readMarkerTrim(filePath) {
  try { return fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "").trim(); } catch { return ""; }
}
function buildVersionsPayload() {
  const { installRoot, versionsDir } = resolveInstallPaths();
  const activeVersion = readMarkerTrim(path.join(installRoot, ".muse-active"));
  const stableVersion = readMarkerTrim(path.join(installRoot, "stable"));
  const currentVersion = app.getVersion();
  let versions = [];
  try {
    versions = fs.readdirSync(versionsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const p = path.join(versionsDir, d.name);
        let mtimeMs = 0;
        try { mtimeMs = fs.statSync(p).mtimeMs; } catch (_) {}
        return {
          version: d.name,
          mtimeMs,
          isActive: d.name === activeVersion,
          isCurrent: d.name === currentVersion,
          isStable: d.name === stableVersion,
        };
      })
      .sort((a, b) => compareSemverDesc(a.version, b.version));
  } catch (_) {}
  return {
    ok: true,
    installRoot,
    versionsDir,
    userDataDir: app.getPath("userData"),
    currentVersion,
    activeVersion,
    stableVersion,
    versions,
  };
}
ipcMain.handle("versions:list", () => buildVersionsPayload());
// Version names come from the renderer and are joined into filesystem paths and
// written into the .muse-active / stable pointer files, so they must be a single
// plain path segment. ".." would otherwise resolve to the parent of versionsDir and
// pass the existence check in versions:switch.
const VERSION_NAME_RE = /^[0-9A-Za-z._-]+$/;
function isValidVersionName(ver) {
  const s = String(ver || "").trim();
  if (!s || !VERSION_NAME_RE.test(s)) return false;
  if (s === "." || s === "..") return false;
  if (s.includes("..")) return false;
  return true;
}
ipcMain.handle("versions:pin-stable", (_e, ver) => {
  const { installRoot } = resolveInstallPaths();
  const target = (ver || app.getVersion() || "").trim();
  if (!isValidVersionName(target)) return { ok: false, error: tt("err.badVersion") };
  writeFileAtomic(path.join(installRoot, "stable"), target);
  return buildVersionsPayload();
});
ipcMain.handle("versions:switch", (_e, ver) => {
  const { installRoot, versionsDir } = resolveInstallPaths();
  const target = (ver || "").trim();
  if (!isValidVersionName(target)) return { ok: false, error: tt("err.badVersion") };
  if (!fs.existsSync(path.join(versionsDir, target))) {
    return { ok: false, error: tt("err.noVersionDir") };
  }
  writeFileAtomic(path.join(installRoot, ".muse-active"), target);
  return buildVersionsPayload();
});
ipcMain.handle("versions:relaunch", () => {
  const { installRoot } = resolveInstallPaths();
  const rootLauncher = path.join(installRoot, "Muse.exe");
  const execPath = fs.existsSync(rootLauncher) ? rootLauncher : process.execPath;
  app.relaunch({ execPath, args: [] });
  app.exit(0);
  return true;
});
ipcMain.handle("versions:open-dir", async (_e, which) => {
  const { installRoot, versionsDir } = resolveInstallPaths();
  let target = installRoot;
  if (which === "versions") target = versionsDir;
  else if (which === "logs") target = app.getPath("userData");
  else if (which === "install") target = installRoot;
  if (!fs.existsSync(target)) return false;
  await shell.openPath(target);
  return true;
});
// Keys the renderer is allowed to write through settings:set. Anything else is
// dropped: in particular roots / pausedSemanticRoots / bridgePaused and the other
// authorization fields must never be settable from the renderer — they have their
// own dedicated channels (settings:set-semantic, settings:add-root, authz:toggle-root,
// host:set-paused). A blanket Object.assign would let a compromised renderer page
// widen the file bridge's read scope.
const SETTINGS_WRITABLE_KEYS = new Set([
  "panelWidth",
  "panelAutoCollapse",
  "panelOnlyUndone",
  "panelExpandedSections",
  "reposExpandedGroups",
  "skillsExpandedGroups",
  "credentialsExpandedGroups",
  "barColorMode",
  "barColor",
  "hotkey",
  "screenshotHotkey",
  "clipboardHotkey",
  "captureSendPrompt",
  "clipboardPromptTemplate",
  "hideOnCapture",
  "hideCompatMode",
  "shotRetentionEnabled",
  "shotRetentionDays",
  "shotRetentionMaxCount",
  "radarLowThreshold",
  "radarLowNotifyEnabled",
  "radarFullNotifyEnabled",
  "autostart",
  "language",
]);
ipcMain.handle("settings:set", (_e, patch) => {
  const p = patch || {};
  const rejected = [];
  for (const k of Object.keys(p)) {
    if (SETTINGS_WRITABLE_KEYS.has(k)) continue;
    rejected.push(k);
    delete p[k];
  }
  if (rejected.length) {
    console.warn("[settings:set] ignored non-whitelisted keys:", rejected.join(", "));
  }
  Object.assign(settings, p);
  if (Object.prototype.hasOwnProperty.call(p, "panelWidth")) {
    settings.panelWidth = clampPanelWidth(p.panelWidth);
  }
  saveSettings();
  if (Object.prototype.hasOwnProperty.call(p, "language")) {
    if (!L.normalizeLang(settings.language)) settings.language = "auto";
    saveSettings();
    refreshTray();
    broadcastLang();
  }
  if (Object.prototype.hasOwnProperty.call(p, "autostart")) {
    app.setLoginItemSettings({ openAtLogin: !!settings.autostart });
  }
  if (
    Object.prototype.hasOwnProperty.call(p, "hotkey") ||
    Object.prototype.hasOwnProperty.call(p, "screenshotHotkey") ||
    Object.prototype.hasOwnProperty.call(p, "clipboardHotkey")
  ) {
    registerHotkey();
  }
  if (
    Object.prototype.hasOwnProperty.call(p, "hotkey") ||
    Object.prototype.hasOwnProperty.call(p, "screenshotHotkey") ||
    Object.prototype.hasOwnProperty.call(p, "clipboardHotkey") ||
    Object.prototype.hasOwnProperty.call(p, "autostart") ||
    Object.prototype.hasOwnProperty.call(p, "hideOnCapture") ||
    Object.prototype.hasOwnProperty.call(p, "hideCompatMode")
  ) {
    refreshTray();
  }
  if (
    Object.prototype.hasOwnProperty.call(p, "radarLowThreshold") ||
    Object.prototype.hasOwnProperty.call(p, "radarLowNotifyEnabled") ||
    Object.prototype.hasOwnProperty.call(p, "radarFullNotifyEnabled")
  ) {
    checkRadarNotifications(getRadarState());
  }
  if (Object.prototype.hasOwnProperty.call(p, "barColorMode") && settings.barColorMode === "follow") {
    setTimeout(sampleTheme, 80);
  }
  return { ok: true };
});
ipcMain.handle("settings:rotate-token", async () => {
  // Rotating while the bridge is paused would rewrite the slot that token.head
  // currently points at (the locally-generated pause slot) and leave
  // bridgePausedPrevHead aimed at a slot that no longer holds the assistant's token,
  // so resuming would silently lock the assistant out. Refuse and ask the user to
  // resume first instead.
  if (settings && settings.bridgePaused) {
    return { ok: false, error: tt("err.pausedRotate") };
  }
  // The new token is deliberately NOT written to the clipboard here: any application
  // can read the system clipboard, so auto-copying would broadcast the bridge token.
  // The settings page shows the token and offers an explicit user-initiated copy button.
  return hostRotateToken();
});
// Explicit, user-initiated copy of the token currently held by the app (settings page button).
ipcMain.handle("settings:copy-token", async () => {
  const tok = currentToken();
  if (!tok) return { ok: false, error: tt("err.noToken") };
  clipboard.writeText(tok);
  return { ok: true };
});
ipcMain.handle("settings:ensure-host", async () => { await ensureHost(); return hostStatus; });

// ---------- lifecycle ----------
let pendingStartupDeepLink = "";
app.on("open-url", (e, url) => {
  e.preventDefault();
  if (app.isReady()) {
    handleDeepLink(url);
  } else {
    pendingStartupDeepLink = url;
  }
});
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv) => {
    createMainWindow();
    const dlUrl = extractDeepLinkFromArgv(argv);
    if (dlUrl) handleDeepLink(dlUrl);
  });
  app.whenReady().then(() => {
    try { app.setAppUserModelId("com.muse.desktop"); } catch (_) {}
    loadSettings();
    loadAuthz();
    try {
      cleanupScreenshots(screenshotsDir(), {
        enabled: settings.shotRetentionEnabled !== false,
        maxDays: settings.shotRetentionDays,
        maxCount: settings.shotRetentionMaxCount,
      });
    } catch (_) {}
    try { app.setAsDefaultProtocolClient("muse-desktop"); } catch (_) {}
    app.setLoginItemSettings({ openAtLogin: !!settings.autostart });
    tray = new Tray(trayIcon());
    tray.on("click", createMainWindow);
    refreshTray();
    registerHotkey();
    ensureHost();
    startPanelWatcher();
    createMainWindow();
    const startupUrl = pendingStartupDeepLink || extractDeepLinkFromArgv(process.argv);
    if (startupUrl) {
      pendingStartupDeepLink = "";
      setTimeout(() => { handleDeepLink(startupUrl); }, 350);
    }
    setTimeout(() => { checkRadarNotifications(getRadarState()); }, 1500);
    setInterval(sampleTheme, 3000);
    for (const ev of ["display-metrics-changed", "display-added", "display-removed"]) {
      try { screen.on(ev, scheduleRelayout); } catch (_) {}
    }
  });
}


app.on("window-all-closed", (e) => { e.preventDefault(); });
app.on("will-quit", () => { try { globalShortcut.unregisterAll(); } catch (_) {} });
app.on("activate", createMainWindow);
