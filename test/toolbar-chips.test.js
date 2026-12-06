"use strict";
// v0.15.4 acceptance: root chips + today-reads counter moved into bottom toolbar & render-layer deduplication.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const L = require("../src/locales");
const { normalizeRootPathKey, dedupeChips } = require("../src/toolbar-chips");

const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "src");

function testNormalizeRootPathKey() {
  assert.strictEqual(
    normalizeRootPathKey("C:\\Users\\testuser\\MuseDesktop\\share-test"),
    "c:\\users\\testuser\\musedesktop\\share-test"
  );
  assert.strictEqual(
    normalizeRootPathKey("C:\\\\Users\\\\testuser\\\\MuseDesktop\\\\share-test\\\\"),
    "c:\\users\\testuser\\musedesktop\\share-test"
  );
  assert.strictEqual(
    normalizeRootPathKey("c:/Users/testuser/MuseDesktop/share-test/"),
    "c:\\users\\testuser\\musedesktop\\share-test"
  );
  assert.strictEqual(normalizeRootPathKey(""), "");
  assert.strictEqual(normalizeRootPathKey(null), "");
}

function testDedupeChips() {
  const input = [
    { id: "sem:desktop", name: "Desktop", short: "desktop", paused: false },
    { id: "sem:desktop", name: "Desktop", short: "desktop", paused: true },
    { id: "c1", name: "share-test", path: "C:\\Users\\testuser\\MuseDesktop\\share-test", paused: true },
    { id: "c2", name: "share-test", path: "C:\\\\Users\\\\testuser\\\\MuseDesktop\\\\share-test", paused: false },
    { id: "c3", name: "share-test", path: "D:\\Other\\share-test", paused: false },
    { id: "c4", name: "Screenshots", path: "C:\\Users\\testuser\\Screenshots", paused: false },
  ];
  const snapshot = JSON.stringify(input);
  const out = dedupeChips(input);
  assert.strictEqual(JSON.stringify(input), snapshot, "dedupeChips must not mutate input");
  assert.strictEqual(out.length, 4, `expected 4 deduped chips, got ${out.length}`);
  assert.strictEqual(out[0].id, "sem:desktop");
  assert.strictEqual(out[0].paused, false);
  // c1 (paused) + c2 (active, same name+path) collapse into one active entry
  assert.strictEqual(out[1].id, "c2");
  assert.strictEqual(out[1].paused, false);
  // same name but different path stays separate
  assert.strictEqual(out[2].id, "c3");
  assert.strictEqual(out[3].id, "c4");

  assert.deepStrictEqual(dedupeChips([]), []);
  assert.deepStrictEqual(dedupeChips(null), []);
}

function testRealAppDataSmokeReadOnly() {
  const appData = process.env.APPDATA;
  if (!appData) return;
  const authzPath = path.join(appData, "muse-desktop", "authz.json");
  if (!fs.existsSync(authzPath)) return;
  const authz = JSON.parse(fs.readFileSync(authzPath, "utf8"));
  const customRoots = (authz && authz.effectiveAuthorization && Array.isArray(authz.effectiveAuthorization.customRoots))
    ? authz.effectiveAuthorization.customRoots
    : [];
  if (!customRoots.length) return;
  const deduped = dedupeChips(customRoots);
  const shareTests = deduped.filter((c) => c.name === "share-test" && normalizeRootPathKey(c.path).endsWith("\\musedesktop\\share-test"));
  assert.ok(shareTests.length <= 1, "duplicate share-test entries should collapse to at most 1");
}

function testShellHtmlStructureAndWiring() {
  const html = fs.readFileSync(path.join(SRC, "shell.html"), "utf8");

  // 1. Move, do NOT copy: #home-chips is completely gone
  assert.strictEqual(html.includes('id="home-chips"'), false, "#home-chips must be removed from #page-home");
  assert.strictEqual(html.includes('$("home-chips")'), false, "script must no longer query #home-chips");

  // 2. #toolbar is centered with #tb-actions (including #tb-authz) and #tb-status;
  // #tb-roots lives inside #roots-pop rather than inline on #toolbar
  const tbStart = html.indexOf('<div id="toolbar">');
  const tbEnd = html.indexOf('<div id="theme-pop">', tbStart);
  assert.ok(tbStart !== -1 && tbEnd > tbStart, "expected #toolbar block");
  const tbHtml = html.slice(tbStart, tbEnd);
  const actIdx = tbHtml.indexOf('id="tb-actions"');
  const authzBtnIdx = tbHtml.indexOf('id="tb-authz"');
  const statusIdx = tbHtml.indexOf('id="tb-status"');
  assert.ok(actIdx !== -1 && authzBtnIdx > actIdx && statusIdx > authzBtnIdx, "expected #tb-actions -> #tb-authz -> #tb-status");
  assert.strictEqual(tbHtml.includes('id="tb-roots"'), false, "#tb-roots must NOT sit directly on #toolbar");
  assert.ok(tbHtml.includes('id="tb-clipboard"'), "expected #tb-clipboard inside #toolbar");

  const popStart = html.indexOf('<div class="pop-box" id="roots-pop">');
  const popEnd = html.indexOf('<div id="toast">', popStart);
  assert.ok(popStart !== -1 && popEnd > popStart, "expected #roots-pop popover block");
  assert.ok(html.slice(popStart, popEnd).includes('id="tb-roots"'), "expected #tb-roots inside #roots-pop");

  // 3. Layout CSS guards: #toolbar centered; #tb-status anchored on right; #tb-roots wrapped in popover
  assert.match(html, /#toolbar\s*\{[^}]*justify-content:\s*center/);
  assert.match(html, /#tb-actions\s*\{[^}]*justify-content:\s*center/);
  assert.match(html, /#tb-status\s*\{[^}]*position:\s*absolute;\s*right:\s*10px/);
  assert.match(html, /#roots-pop\s*\{[^}]*width:\s*320px/);
  assert.match(html, /#tb-roots\s*\{[^}]*flex-wrap:\s*wrap/);

  // 4. Script wiring & popover sync
  assert.ok(html.includes('<script src="toolbar-chips.js"></script>'), "expected toolbar-chips.js script tag");
  assert.ok(html.includes("renderToolbarRoots("), "expected renderToolbarRoots helper");
  assert.ok(html.includes("refreshToolbarRoots("), "expected refreshToolbarRoots helper");
  assert.ok(html.includes("[tpPop, verPop, cmdsPop, rootsPop]"), "expected rootsPop in anyPopoverOpen");
  assert.ok(html.includes("if (rootsPop && except !== rootsPop)"), "expected rootsPop in closeAllPopovers");
  assert.ok(html.includes("MuseToolbarChips.dedupeChips"), "expected dedupeChips call in renderToolbarRoots");
  assert.ok(html.includes('T("home.todayReads"'), "expected todayReads i18n label");

  // 5. No network I/O in toolbar-chips.js
  const modSrc = fs.readFileSync(path.join(SRC, "toolbar-chips.js"), "utf8");
  for (const banned of ["fetch(", "XMLHttpRequest", "http://", "https://", "WebSocket"]) {
    assert.strictEqual(modSrc.includes(banned), false, `toolbar-chips.js must not contain ${banned}`);
  }
}

function makeFakeElement(tag) {
  return {
    tagName: tag.toUpperCase(),
    className: "",
    type: "",
    title: "",
    disabled: false,
    _text: "",
    _html: "",
    children: [],
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    set innerHTML(val) {
      this._html = String(val);
      if (val === "") this.children = [];
    },
    get innerHTML() {
      return this._html;
    },
    set textContent(val) {
      this._text = String(val);
    },
    get textContent() {
      if (this._text) return this._text;
      return this.children.map((c) => c.textContent || c._text || "").join("");
    },
  };
}

async function testRenderToolbarRootsBehavior() {
  const html = fs.readFileSync(path.join(SRC, "shell.html"), "utf8");
  const fnMatch = html.match(/let lastToolbarRootsData = \{[\s\S]*?\n  function renderToolbarRoots\([\s\S]*?\n  \}\n  async function refreshToolbarRoots/);
  assert.ok(fnMatch, "could not locate renderToolbarRoots function in shell.html");

  const tbRootsEl = makeFakeElement("div");
  const toggled = [];
  const toasts = [];
  const refreshCalls = [];

  const ctx = {
    window: { MuseToolbarChips: { dedupeChips } },
    SEM_LABEL: { desktop: L.t("zh", "sem.desktop") },
    T: (key, params) => L.t("zh", key, params),
    $: (id) => (id === "tb-roots" ? tbRootsEl : null),
    document: {
      createElement: (tag) => makeFakeElement(tag),
      createTextNode: (txt) => ({ textContent: String(txt) }),
    },
    api: {
      toggleRoot: async (id) => {
        toggled.push(id);
        return { ok: true, paused: true };
      },
    },
    showToast: (msg, type) => toasts.push({ msg, type }),
    refreshToolbarRoots: async () => { refreshCalls.push(true); },
  };
  vm.runInNewContext(
    `${fnMatch[0].replace(/\n  async function refreshToolbarRoots$/, "")}; this.__render = renderToolbarRoots;`,
    ctx
  );

  const now = new Date("2026-12-06T12:00:00");
  const settings = {
    chips: [
      { id: "sem:desktop", name: "Desktop", short: "desktop", paused: false },
      { id: "c1", name: "share-test", path: "C:\\Users\\testuser\\MuseDesktop\\share-test", paused: false },
      { id: "c2", name: "share-test", path: "C:\\\\Users\\\\testuser\\\\MuseDesktop\\\\share-test", paused: false },
    ],
  };
  const journal = [
    { ts: "2026-12-06T09:00:00Z" },
    { ts: "2026-12-06T10:30:00Z" },
    { ts: "2026-12-05T23:00:00Z" },
  ];

  ctx.__render(settings, journal, now);
  // 2 deduped root chips + 1 todayReads chip = 3 elements
  assert.strictEqual(tbRootsEl.children.length, 3, `expected 3 children in #tb-roots, got ${tbRootsEl.children.length}`);
  assert.strictEqual(tbRootsEl.children[0].textContent, "● 桌面");
  assert.strictEqual(tbRootsEl.children[1].textContent, "● share-test");
  assert.strictEqual(tbRootsEl.children[2].textContent, "今日读取：2 次");
  assert.strictEqual(tbRootsEl.children[2].className, "chip tb-reads");

  // Click a chip triggers toggleRoot + toast + refresh
  await tbRootsEl.children[0].onclick();
  assert.deepStrictEqual(toggled, ["sem:desktop"]);
  assert.strictEqual(toasts.length, 1);
  assert.strictEqual(refreshCalls.length, 1);

  // Empty chips shows prefix + todayReads: 0
  ctx.__render({ chips: [] }, [], now);
  assert.strictEqual(tbRootsEl.children.length, 2);
  assert.strictEqual(tbRootsEl.children[1].textContent, "今日读取：0 次");
}

(async () => {
  testNormalizeRootPathKey();
  testDedupeChips();
  testRealAppDataSmokeReadOnly();
  testShellHtmlStructureAndWiring();
  await testRenderToolbarRootsBehavior();
  console.log("PASS: toolbar-chips tests (5 suites)");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
