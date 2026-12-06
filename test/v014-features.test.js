"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { cleanupScreenshots } = require("../src/cleanup");
const { parseDeepLink, extractDeepLinkFromArgv } = require("../src/deeplink");
const { sanitizeWindowBounds, clampPanelWidth, normalizeQuickLinks } = require("../src/window-state");
const { extractShotDiagMeta, formatCaptureDiagError, formatClipboardPrompt } = require("../src/capture-ops");
const { THEME_PROBE_LIGHT, shouldSkipThemeSample, isCustomThemeMode, filterJournalRows } = require("../src/theme-probe");

function testScreenshotCleanup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "muse-clean-"));
  const shotDir = path.join(base, "screenshots");
  const outsideFile = path.join(base, "outside.png");
  fs.mkdirSync(shotDir, { recursive: true });
  fs.mkdirSync(path.join(shotDir, "subdir"), { recursive: true });
  fs.writeFileSync(outsideFile, "keep-me", "utf8");
  fs.writeFileSync(path.join(shotDir, "subdir", "nested.png"), "keep-nested", "utf8");
  fs.writeFileSync(path.join(shotDir, "notes.txt"), "keep-non-image", "utf8");

  const now = new Date("2026-12-05T12:00:00Z").getTime();
  const makeShot = (name, daysAgo) => {
    const p = path.join(shotDir, name);
    fs.writeFileSync(p, Buffer.from("png"));
    const t = new Date(now - daysAgo * 86400000);
    fs.utimesSync(p, t, t);
  };

  makeShot("old-35d.png", 35);
  makeShot("old-31d.jpg", 31);
  makeShot("recent-1.png", 1);
  makeShot("recent-2.webp", 2);
  makeShot("recent-3.png", 5);

  try {
    // Disabled strategy deletes nothing
    const disabledRes = cleanupScreenshots(shotDir, { enabled: false, maxDays: 30, maxCount: 2, nowMs: now });
    assert.strictEqual(disabledRes.skipped, true);
    assert.ok(fs.existsSync(path.join(shotDir, "old-35d.png")));

    // Enabled: maxDays=30 deletes old-35d and old-31d; maxCount=2 also trims recent-3.png (keeping 2 newest)
    const res = cleanupScreenshots(shotDir, { enabled: true, maxDays: 30, maxCount: 2, nowMs: now });
    assert.strictEqual(res.skipped, false);
    assert.strictEqual(res.kept, 2);
    assert.deepStrictEqual(res.deleted.slice().sort(), ["old-31d.jpg", "old-35d.png", "recent-3.png"]);
    assert.ok(fs.existsSync(path.join(shotDir, "recent-1.png")));
    assert.ok(fs.existsSync(path.join(shotDir, "recent-2.webp")));
    assert.ok(fs.existsSync(path.join(shotDir, "notes.txt")));
    assert.ok(fs.existsSync(path.join(shotDir, "subdir", "nested.png")));
    assert.ok(fs.existsSync(outsideFile), "must never delete outside screenshots dir");
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
}

function testDeepLinkRouting() {
  assert.deepStrictEqual(parseDeepLink("muse-desktop://capture"), {
    ok: true,
    action: "capture",
    raw: "muse-desktop://capture",
  });

  const sendMain = parseDeepLink("muse-desktop://send?mode=main&text=%E4%BD%A0%E5%A5%BD%20Muse");
  assert.strictEqual(sendMain.ok, true);
  assert.strictEqual(sendMain.action, "send");
  assert.strictEqual(sendMain.mode, "main");
  assert.strictEqual(sendMain.text, "你好 Muse");

  const sendNew = parseDeepLink("muse-desktop://send?mode=new&text=check%20status");
  assert.strictEqual(sendNew.ok, true);
  assert.strictEqual(sendNew.mode, "new");
  assert.strictEqual(sendNew.text, "check status");

  assert.strictEqual(parseDeepLink("muse-desktop://send?mode=bad&text=hi").ok, false);
  assert.strictEqual(parseDeepLink("muse-desktop://send?mode=main&text=%20%20").ok, false);

  for (const [slug, expected] of [
    ["home", "home"],
    ["files", "files"],
    ["log", "journal"],
    ["journal", "journal"],
    ["settings", "settings"],
    ["radar", "radar"],
    ["repos", "repos"],
  ]) {
    const r = parseDeepLink(`muse-desktop://tab/${slug}`);
    assert.strictEqual(r.ok, true, `tab ${slug} should succeed`);
    assert.strictEqual(r.action, "tab");
    assert.strictEqual(r.tab, expected);
  }

  assert.strictEqual(parseDeepLink("muse-desktop://tab/nonexistent").ok, false);
  assert.strictEqual(parseDeepLink("muse-desktop://unknown/foo").ok, false);
  assert.strictEqual(parseDeepLink("https://muse.ai").ok, false);

  assert.strictEqual(
    extractDeepLinkFromArgv(["C:\\Muse.exe", "--flag", "muse-desktop://tab/repos"]),
    "muse-desktop://tab/repos"
  );
  assert.strictEqual(extractDeepLinkFromArgv(["C:\\Muse.exe"]), "");
}

function testWindowStateAndQuickLinks() {
  const primary = { workArea: { x: 0, y: 0, width: 1920, height: 1040 } };
  const secondary = { workArea: { x: 1920, y: 0, width: 1920, height: 1040 } };

  // Valid bounds on primary restored cleanly
  const valid = sanitizeWindowBounds(
    { x: 120, y: 80, width: 1360, height: 860, maximized: false },
    [primary, secondary],
    primary
  );
  assert.strictEqual(valid.fallback, false);
  assert.strictEqual(valid.x, 120);
  assert.strictEqual(valid.y, 80);
  assert.strictEqual(valid.width, 1360);
  assert.strictEqual(valid.height, 860);

  // Saved on secondary monitor (x=2100), then secondary is unplugged -> falls back to primary!
  const unplugged = sanitizeWindowBounds(
    { x: 2100, y: 100, width: 1300, height: 820, maximized: true },
    [primary],
    primary
  );
  assert.strictEqual(unplugged.fallback, true);
  assert.ok(unplugged.x >= 0 && unplugged.x + unplugged.width <= primary.workArea.width);
  assert.ok(unplugged.y >= 0 && unplugged.y + unplugged.height <= primary.workArea.height);
  assert.strictEqual(unplugged.maximized, true);

  // Panel width clamping
  assert.strictEqual(clampPanelWidth(120), 300);
  assert.strictEqual(clampPanelWidth(900), 680);
  assert.strictEqual(clampPanelWidth(450), 450);
  assert.strictEqual(clampPanelWidth(undefined), 408);

  // QuickLinks fallback & normalization (default hides GitHub unless repoUrl configured)
  const defLinksNoRepo = normalizeQuickLinks(null, "C:\\Users\\testuser\\Desktop");
  assert.strictEqual(defLinksNoRepo.length, 1);
  assert.strictEqual(defLinksNoRepo[0].label, "桌面");

  const defLinksWithRepo = normalizeQuickLinks(null, "C:\\Users\\testuser\\Desktop", "桌面", "https://example.com/muse-desktop");
  assert.strictEqual(defLinksWithRepo.length, 2);
  assert.strictEqual(defLinksWithRepo[0].label, "桌面");
  assert.strictEqual(defLinksWithRepo[1].type, "url");
  assert.strictEqual(defLinksWithRepo[1].target, "https://example.com/muse-desktop");

  const customLinks = normalizeQuickLinks([
    { label: "项目", type: "folder", target: "C:\\Projects" },
    { label: "恶意脚本", type: "url", target: "javascript:alert(1)" },
    { label: "文档", type: "url", target: "https://example.com" },
  ], "C:\\Users\\testuser\\Desktop");
  assert.strictEqual(customLinks.length, 2);
  assert.strictEqual(customLinks[0].target, "C:\\Projects");
  assert.strictEqual(customLinks[1].target, "https://example.com");
}

function testBugFixesAndThemeOptimization() {
  // 1. finishCapture error formatting works without outer scope locals and preserves meta
  const diag = formatCaptureDiagError(
    { source: "hotkey", hideEnabled: true, compatMode: true },
    { hideOnCapture: false, hideCompatMode: false },
    new Error("disk full")
  );
  assert.deepStrictEqual(diag, {
    ok: false,
    source: "hotkey",
    hideEnabled: true,
    compatMode: true,
    error: "disk full",
  });
  assert.strictEqual(extractShotDiagMeta(null, { hideOnCapture: true, hideCompatMode: false }).source, "unknown");

  // Inspect actual main.js catch block does not reference stale bare locals
  const mainJs = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");
  const idxFinish = mainJs.indexOf("function finishCapture(");
  assert.ok(idxFinish > 0);
  const finishSlice = mainJs.slice(idxFinish, idxFinish + 2200);
  assert.ok(finishSlice.includes("formatCaptureDiagError"), "finishCapture must use formatCaptureDiagError");
  assert.ok(!finishSlice.includes("recordCaptureDiag({ ok: false, source,"), "old ReferenceError bug must be gone");

  // 2. Theme probe skips when minimized/hidden and skips heavy DOM probe in custom mode
  assert.strictEqual(shouldSkipThemeSample(null), true);
  assert.strictEqual(shouldSkipThemeSample({ isDestroyed: () => false, isMinimized: () => true, isVisible: () => true }), true);
  assert.strictEqual(shouldSkipThemeSample({ isDestroyed: () => false, isMinimized: () => false, isVisible: () => false }), true);
  assert.strictEqual(shouldSkipThemeSample({ isDestroyed: () => false, isMinimized: () => false, isVisible: () => true }), false);
  assert.strictEqual(isCustomThemeMode({ barColorMode: "custom" }), true);
  assert.strictEqual(isCustomThemeMode({ barColorMode: "follow" }), false);
  assert.ok(!THEME_PROBE_LIGHT.includes("walkAll") && !THEME_PROBE_LIGHT.includes("elementsFromPoint"));
}

function testClipboardAndJournalAndWiring() {
  assert.strictEqual(formatClipboardPrompt("   \r\n  ", { useTemplate: true }).empty, true);
  const withTpl = formatClipboardPrompt("hello world", { useTemplate: true });
  assert.strictEqual(withTpl.empty, false);
  assert.strictEqual(withTpl.text, "请看这段内容：\nhello world");

  const truncated = formatClipboardPrompt("A".repeat(8050), { useTemplate: false, maxChars: 8000 });
  assert.strictEqual(truncated.truncated, true);
  assert.ok(truncated.text.length < 8030 && truncated.text.includes("已截断"));

  // Journal filter
  const rows = [
    { tool: "file.read", root: "r1", path: "a.txt", ok: true, err: "" },
    { tool: "file.read", root: "r2", path: ".env", ok: false, err: "path blocked by denylist" },
    { tool: "file.search", root: "r1", path: "docs", ok: true, err: "" },
  ];
  assert.strictEqual(filterJournalRows(rows, { root: "r1", status: "all", keyword: "" }).length, 2);
  assert.strictEqual(filterJournalRows(rows, { root: "", status: "err", keyword: "denylist" }).length, 1);
  assert.strictEqual(filterJournalRows(rows, { root: "", status: "ok", keyword: "search" }).length, 1);

  // Ensure Go host has NO clipboard endpoint & capture.html has all 4 annotation tools
  const hostGo = fs.readFileSync(path.join(__dirname, "..", "native", "host", "main.go"), "utf8");
  assert.ok(!hostGo.includes("/v1/clipboard"), "MuseHost must NOT expose any clipboard endpoint");
  assert.ok(hostGo.includes("/v1/search"));
  assert.ok(hostGo.includes("denylist"));

  const captureHtml = fs.readFileSync(path.join(__dirname, "..", "src", "capture.html"), "utf8");
  for (const needle of ['data-tool="rect"', 'data-tool="arrow"', 'data-tool="brush"', 'data-tool="mosaic"', "ab-save", "ab-copy", "ab-send", "ab-cancel"]) {
    assert.ok(captureHtml.includes(needle), `capture.html missing ${needle}`);
  }
}

testScreenshotCleanup();
testDeepLinkRouting();
testWindowStateAndQuickLinks();
testBugFixesAndThemeOptimization();
testClipboardAndJournalAndWiring();
console.log("V0.14.0 FEATURES TESTS PASSED");
