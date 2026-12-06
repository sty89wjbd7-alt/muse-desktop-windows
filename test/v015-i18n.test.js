"use strict";
// v0.15.0 i18n acceptance: dictionary integrity, renderer wiring, and language plumbing.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const L = require("../src/locales");
const { defaultCommandsFor, loadOrInitCommands } = require("../src/commands");
const { parsePanelMarkdown } = require("../src/panel-list");
const { normalizeQuickLinks } = require("../src/window-state");

const SRC = path.join(__dirname, "..", "src");

function inlineScript(html) {
  const matches = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
    .filter((m) => !/\bsrc=/.test(m[0]));
  assert.ok(matches.length > 0, "expected an inline script");
  return matches[matches.length - 1][1];
}

function testDictionaryIntegrity() {
  assert.deepStrictEqual(L.LANGS, ["zh", "en", "ja"]);
  assert.strictEqual(L.FALLBACK, "en");
  const keys = Object.keys(L.DICT.en);
  assert.ok(keys.length > 300, "dictionary should be substantial");
  for (const key of keys) {
    for (const lang of L.LANGS) {
      const value = L.DICT[lang][key];
      assert.strictEqual(typeof value, "string", `${lang} missing ${key}`);
      assert.ok(value.length > 0, `${lang} has empty ${key}`);
    }
    const tokenSets = L.LANGS.map((lang) => {
      const tokens = [...L.DICT[lang][key].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
      return tokens.join(",");
    });
    assert.strictEqual(new Set(tokenSets).size, 1, `placeholder mismatch for ${key}: ${tokenSets.join(" | ")}`);
  }
  // Base keys must match across languages.
  for (const lang of L.LANGS) {
    assert.deepStrictEqual(Object.keys(L.DICT[lang]).sort(), keys.slice().sort(), `${lang} key set differs`);
  }
}

function testResolutionAndFormatting() {
  assert.strictEqual(L.resolveLang("auto", "zh-CN"), "zh");
  assert.strictEqual(L.resolveLang("auto", "ja-JP"), "ja");
  assert.strictEqual(L.resolveLang("auto", "en-US"), "en");
  assert.strictEqual(L.resolveLang("auto", "fr-FR"), "en");
  assert.strictEqual(L.resolveLang("ja", "zh-CN"), "ja");
  assert.strictEqual(L.resolveLang("xx", "zh-CN"), "zh");
  assert.strictEqual(L.t("zh", "not.a.key"), "not.a.key");
  assert.strictEqual(L.t("zh", "common.items", { n: 3 }), "3 项");
  assert.strictEqual(L.t("en", "common.items", { n: 3 }), "3 items");
  assert.strictEqual(L.t("ja", "common.items", { n: 3 }), "3 件");
  assert.strictEqual(L.t("ja", "no.such.key"), "no.such.key");
  assert.deepStrictEqual(L.allValues("tab.home"), ["主页", "Home", "ホーム"]);
  assert.strictEqual(L.localeTag("zh"), "zh-CN");
  assert.strictEqual(L.localeTag("en"), "en-US");
  assert.strictEqual(L.localeTag("ja"), "ja-JP");
  const d = new Date("2026-12-05T12:00:00Z");
  assert.ok(L.formatMonthDayWeekday("en", d).length > 0);
  assert.ok(L.formatDuration("en", 30).includes("30"));
  assert.ok(L.formatDuration("zh", 90).includes("1"));
  assert.ok(L.relativePast("en", 5).includes("5"));
}

function testShellWiring() {
  const shell = fs.readFileSync(path.join(SRC, "shell.html"), "utf8");
  assert.ok(shell.includes('<script src="locales.js"></script>'), "shell must load locales.js");
  assert.ok(shell.includes('id="uiLang"'), "settings must expose a language selector");
  assert.ok(shell.includes('value="auto"') && shell.includes('value="zh"') && shell.includes('value="en"') && shell.includes('value="ja"'));
  assert.ok(shell.includes("onLangChanged"), "shell must subscribe to language changes");
  assert.ok(shell.includes("api.getI18n"), "shell must read the resolved language from the main process");
  assert.ok(shell.includes("api.onRelayout"), "shell must respond to native relayout requests");
  assert.ok(shell.includes("api.setPopover"), "shell must request the chat snapshot while popovers are open");

  const script = inlineScript(shell);
  assert.ok(!/[\u4e00-\u9fff]/.test(script), "inline shell script must not hardcode Chinese UI copy");
  assert.ok(script.includes('T("ver.titleCur"'), "dynamic version title must be localized");
  assert.ok(script.includes("SECTION_ALIASES.radar"), "radar sections must be matched through aliases");
  assert.ok(script.includes("SECTION_ALIASES.verdict"), "verdict sections must be matched through aliases");

  const used = new Set();
  for (const m of shell.matchAll(/data-i18n(?:-title|-placeholder)?="([^"]+)"/g)) used.add(m[1]);
  for (const m of shell.matchAll(/\bT\("([^"]+)"/g)) used.add(m[1]);
  for (const m of shell.matchAll(/\bT\('([^']+)'/g)) used.add(m[1]);
  const missing = [...used].filter((k) => !Object.prototype.hasOwnProperty.call(L.DICT.en, k));
  assert.deepStrictEqual(missing, [], `shell references missing keys: ${missing.join(", ")}`);
  assert.ok(used.size > 150, "shell should use the shared dictionary broadly");
}

function testAuxWindows() {
  for (const file of ["capture.html", "pin-shot.html"]) {
    const html = fs.readFileSync(path.join(SRC, file), "utf8");
    assert.ok(html.includes('<script src="locales.js"></script>'), `${file} must load locales.js`);
    const script = inlineScript(html);
    assert.ok(!/[\u4e00-\u9fff]/.test(script), `${file} inline script must not hardcode Chinese UI copy`);
    const used = new Set();
    for (const m of html.matchAll(/data-i18n(?:-title|-placeholder)?="([^"]+)"/g)) used.add(m[1]);
    for (const m of html.matchAll(/\bC?T\("([^"]+)"/g)) used.add(m[1]);
    const missing = [...used].filter((k) => !Object.prototype.hasOwnProperty.call(L.DICT.en, k));
    assert.deepStrictEqual(missing, [], `${file} references missing keys: ${missing.join(", ")}`);
  }
}

function testMainProcessPlumbing() {
  const main = fs.readFileSync(path.join(SRC, "main.js"), "utf8");
  for (const needle of [
    "i18n:get",
    "i18n:changed",
    "broadcastLang",
    "function currentLang",
    "function tt(",
    "language: \"auto\"",
    "query: { lang: currentLang() }",
    "shell:popover",
    "shell:relayout",
    "applyChatBounds",
  ]) {
    assert.ok(main.includes(needle), `main.js missing ${needle}`);
  }
  const preload = fs.readFileSync(path.join(SRC, "preload-shell.js"), "utf8");
  for (const needle of ["getI18n", "onLangChanged", "onRelayout", "setPopover"]) {
    assert.ok(preload.includes(needle), `preload-shell.js missing ${needle}`);
  }
}

function testLocalizedDefaults() {
  const en = defaultCommandsFor("en");
  const ja = defaultCommandsFor("ja");
  const zh = defaultCommandsFor("zh");
  assert.ok(en.every((c) => !/[\u4e00-\u9fff]/.test(c.label + c.text)), "English defaults must not fall back to Chinese");
  assert.ok(ja.every((c) => c.label && c.text), "Japanese defaults must be complete");
  assert.strictEqual(zh[0].label, "同步侧边栏");
  assert.strictEqual(en[0].label, "Sync the sidebar");
  assert.strictEqual(normalizeQuickLinks(null, "C:\\Users\\testuser\\Desktop", "Desktop")[0].label, "Desktop");

  const templates = {
    "panel.example.md": "今日清单",
    "panel.example.en.md": "Today's checklist",
    "panel.example.ja.md": "今日のリスト",
  };
  for (const [file, title] of Object.entries(templates)) {
    const parsed = parsePanelMarkdown(fs.readFileSync(path.join(SRC, file), "utf8"));
    assert.strictEqual(parsed.kind, "ok", `${file} must parse`);
    assert.strictEqual(parsed.title, title);
    assert.ok(parsed.sections.length >= 2, `${file} must have sections`);
  }

  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "muse-i18n-"));
  try {
    const file = path.join(dir, "commands.json");
    const res = loadOrInitCommands(file, "en");
    assert.ok(res.commands[0].label.length > 0);
    assert.ok(fs.existsSync(file), "defaults should still be written");
    // A pristine zh default file follows the UI language instead of staying Chinese.
    const switched = loadOrInitCommands(file, "en");
    assert.strictEqual(switched.commands[0].label, "Sync the sidebar");
    // Custom entries are never replaced.
    fs.writeFileSync(file, JSON.stringify([{ label: "Mine", text: "Do it" }]), "utf8");
    const custom = loadOrInitCommands(file, "ja");
    assert.strictEqual(custom.commands[0].label, "Mine");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

testDictionaryIntegrity();
testResolutionAndFormatting();
testShellWiring();
testAuxWindows();
testMainProcessPlumbing();
testLocalizedDefaults();
console.log("V0.15.0 I18N TESTS PASSED");
