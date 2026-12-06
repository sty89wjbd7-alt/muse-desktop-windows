"use strict";
// v0.16.1 acceptance:
// 1. Home tab renamed ("主页" / "Home" / "ホーム") while keeping internal id/routes/deeplink unchanged
// 2. Drag-drop feed module & all references cleanly removed across src/ and locales
// 3. Homepage quota radar strip removed while radar.json / radar.js / Radar tab remain intact
// 4. Toolbar right status renders 3-state Tailscale indicator via oneclick-connect status detection
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const L = require("../src/locales");
const { parseDeepLink } = require("../src/deeplink");
const { classifyTailscaleState, getTailscaleQuickStatus } = require("../src/oneclick-connect");
const { createRadarStore } = require("../src/radar");

const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "src");

function testHomeRenameWithoutRouteChanges() {
  assert.strictEqual(L.t("zh", "tab.home"), "主页");
  assert.strictEqual(L.t("en", "tab.home"), "Home");
  assert.strictEqual(L.t("ja", "tab.home"), "ホーム");

  const shell = fs.readFileSync(path.join(SRC, "shell.html"), "utf8");
  assert.ok(shell.includes('data-tab="home" data-i18n-title="tab.home"'), "home tab button keeps data-tab=home");
  assert.ok(shell.includes('id="page-home"'), "home page keeps id=page-home");

  const dl = parseDeepLink("muse-desktop://tab/home");
  assert.strictEqual(dl.ok, true);
  assert.strictEqual(dl.tab, "home");
}

function testZeroDropResidue() {
  const forbidden = [
    ["drop", "zone"].join("-"),
    ["drop", "FilesToInbox"].join(""),
    ["files:", "drop-to-inbox"].join(""),
    ["getPath", "ForFile"].join(""),
    ["share-test", "inbox"].join("/"),
    ["drop", "ok"].join("."),
    ["drop", "okOne"].join("."),
    ["drop", "tip"].join("."),
    ["drop", "cancel"].join("."),
    ["drop", "fail"].join("."),
    ["err", "noShareRoot"].join("."),
    ["dlg", "tooBigTitle"].join("."),
    ["dlg", "tooBigMsg"].join("."),
    ["dlg", "stillCopy"].join("."),
    ["err", "copyCancelled"].join("."),
    ["err", "nothingToCopy"].join("."),
  ];
  for (const name of fs.readdirSync(SRC)) {
    const full = path.join(SRC, name);
    if (!fs.statSync(full).isFile()) continue;
    const content = fs.readFileSync(full, "utf8");
    for (const needle of forbidden) {
      assert.strictEqual(content.includes(needle), false, `residual reference "${needle}" found in src/${name}`);
    }
  }
  const preload = fs.readFileSync(path.join(SRC, "preload-shell.js"), "utf8");
  assert.strictEqual(preload.includes("webUtils"), false, "unused webUtils must be removed from preload-shell.js");
  for (const k of [
    "drop.zone",
    "drop.tip",
    "drop.noFiles",
    "drop.ok",
    "drop.okOne",
    "drop.cancel",
    "drop.fail",
    "drop.failDetail",
    "err.noFiles",
    "err.noShareRoot",
    "dlg.tooBigTitle",
    "dlg.tooBigMsg",
    "dlg.stillCopy",
    "err.copyCancelled",
    "err.nothingToCopy",
  ]) {
    assert.strictEqual(Object.prototype.hasOwnProperty.call(L.DICT.zh, k), false, `unused locale key ${k} should be removed`);
  }
}

function testHomeRadarRemovedWhileMechanismIntact() {
  const shell = fs.readFileSync(path.join(SRC, "shell.html"), "utf8");
  const rStrip = ["radar", "strip"].join("-");
  const fnStrip = ["render", "RadarStrip"].join("");
  assert.strictEqual(shell.includes(rStrip), false, "homepage must not have radar strip");
  assert.strictEqual(shell.includes(fnStrip), false, "renderRadarStrip must be removed");
  assert.ok(shell.includes("SECTION_ALIASES.radar"), "panel.md radar section skip must remain intact");
  assert.ok(shell.includes('id="page-radar"'), "Radar tab must remain intact");
  assert.ok(shell.includes("renderRadarDetail("), "Radar tab rendering must remain intact");
  assert.strictEqual(typeof createRadarStore, "function", "radar.js data mechanism must remain intact");
}

async function testTailscaleToolbarThreeStates() {
  assert.strictEqual(classifyTailscaleState(null), "not_installed");
  assert.strictEqual(classifyTailscaleState({ installed: false, loggedIn: false }), "not_installed");
  assert.strictEqual(classifyTailscaleState({ installed: true, loggedIn: false }), "logged_out");
  assert.strictEqual(classifyTailscaleState({ installed: true, loggedIn: true }), "connected");

  const sNone = await getTailscaleQuickStatus({ resolveTailscaleExe: async () => "" });
  assert.strictEqual(sNone.state, "not_installed");

  const sOut = await getTailscaleQuickStatus({
    resolveTailscaleExe: async () => "C:\\Program Files\\Tailscale\\tailscale.exe",
    getTailscaleStatus: async () => ({ installed: true, loggedIn: false, deviceName: "my-pc", tailnetIp: "" }),
  });
  assert.strictEqual(sOut.state, "logged_out");

  const sOn = await getTailscaleQuickStatus({
    resolveTailscaleExe: async () => "C:\\Program Files\\Tailscale\\tailscale.exe",
    getTailscaleStatus: async () => ({
      installed: true,
      loggedIn: true,
      deviceName: "my-pc",
      dnsName: "my-pc.ts.net",
      tailnetIp: "100.64.0.12",
    }),
  });
  assert.strictEqual(sOn.state, "connected");
  assert.strictEqual(sOn.tailnetIp, "100.64.0.12");

  // Main / preload wiring
  const mainJs = fs.readFileSync(path.join(SRC, "main.js"), "utf8");
  assert.ok(mainJs.includes('ipcMain.handle("shell:tailscale-status", () => getTailscaleQuickStatus())'));
  const preload = fs.readFileSync(path.join(SRC, "preload-shell.js"), "utf8");
  assert.ok(preload.includes("getTailscaleStatus:"));

  // Execute applyTbTailscaleStatus from shell.html against all 3 states
  const shell = fs.readFileSync(path.join(SRC, "shell.html"), "utf8");
  assert.ok(shell.includes('id="tb-ts-wrap"') && shell.includes('id="tb-ts-dot"') && shell.includes('id="tb-ts"'));
  const match = shell.match(/let lastTbTailscaleState = null;\r?\n  function applyTbTailscaleStatus\([\s\S]*?\n  \}\r?\n  async function pollTbStatus/);
  assert.ok(match, "applyTbTailscaleStatus not found in shell.html");

  const els = {
    "tb-ts-dot": { className: "" },
    "tb-ts": { textContent: "" },
    "tb-ts-wrap": { title: "" },
  };
  const ctx = {
    $: (id) => els[id] || null,
    T: (key, params) => L.t("zh", key, params),
  };
  vm.runInNewContext(
    `${match[0].replace(/\r?\n  async function pollTbStatus$/, "")}; this.__apply = applyTbTailscaleStatus;`,
    ctx
  );

  ctx.__apply({ state: "connected", tailnetIp: "100.64.0.12", deviceName: "my-pc.ts.net" });
  assert.strictEqual(els["tb-ts-dot"].className, "dot ok");
  assert.strictEqual(els["tb-ts"].textContent, "Tailscale 已连接");
  assert.ok(els["tb-ts-wrap"].title.includes("100.64.0.12") && els["tb-ts-wrap"].title.includes("my-pc.ts.net"));

  ctx.__apply({ state: "logged_out" });
  assert.strictEqual(els["tb-ts-dot"].className, "dot warn");
  assert.strictEqual(els["tb-ts"].textContent, "Tailscale 未登录");

  ctx.__apply({ state: "not_installed" });
  assert.strictEqual(els["tb-ts-dot"].className, "dot");
  assert.strictEqual(els["tb-ts"].textContent, "Tailscale 未安装");

  // Reuses single 15s pollTbStatus cadence; no high-frequency polling
  const setIntervals = [...shell.matchAll(/setInterval\([^)]*,\s*(\d+)\)/g)].map((m) => Number(m[1]));
  assert.ok(setIntervals.every((ms) => ms >= 15000), `expected no high-frequency polling (<15000ms), got ${setIntervals.join(",")}`);
}

(async () => {
  testHomeRenameWithoutRouteChanges();
  testZeroDropResidue();
  testHomeRadarRemovedWhileMechanismIntact();
  await testTailscaleToolbarThreeStates();
  console.log("V0.16.1 CLEANUP TESTS PASSED");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
