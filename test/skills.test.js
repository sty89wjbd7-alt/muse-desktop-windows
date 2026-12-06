"use strict";
// Unit & wiring tests for the Skills sidebar tab (v0.15.2): node test/skills.test.js
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const L = require("../src/locales");
const { parseDeepLink } = require("../src/deeplink");
const {
  SKILLS_REFRESH_PROMPT,
  buildSkillArchivePrompt,
  parseSkillsJson,
  createSkillsStore,
} = require("../src/skills");

const EXPECTED_UPDATE_PROMPT =
  "技能体检：重新扫描系统技能与自定义技能目录，按最新结果更新 skills.json（新增的补一句话说明，消失的移除）；同时排查自定义技能里的功能重复、互相抢活和体积异常，先列优化清单等我点头，不要自动删除或合并任何技能。";

function expectedDeletePrompt(name) {
  return `归档自定义技能 ${name}：先向我确认，确认后把该技能目录移入 ~/workspace/skill-archive/ 备份并从 skills.json 移除该条，不要直接删除。`;
}

function testGroupingAndCounts() {
  const sample = "\uFEFF" + JSON.stringify({
    version: 1,
    items: [
      { name: "flight-booking", note: "机票搜索与预订", group: "出行订票", kind: "system", updatedAt: "2026-12-06" },
      { name: "hotel-booking", note: "酒店比价", group: "出行订票", kind: "system", updatedAt: "2026-12-06" },
      { name: "find-skills", note: "技能搜索与安装", group: "自定义技能", kind: "custom", updatedAt: "2026-12-06" },
      { name: "unknown-kind-item", note: "缺省回落系统", group: "", kind: "weird", updatedAt: "2026-12-06" },
      { name: "", note: "应过滤空名项", group: "出行订票", kind: "custom" },
    ],
  });

  const parsed = parseSkillsJson(sample);
  assert.strictEqual(parsed.kind, "ok");
  assert.strictEqual(parsed.data.totalCount, 4);
  assert.strictEqual(parsed.data.systemCount, 3);
  assert.strictEqual(parsed.data.customCount, 1);
  assert.strictEqual(parsed.data.groups.length, 3);
  assert.strictEqual(parsed.data.groups[0].name, "出行订票");
  assert.strictEqual(parsed.data.groups[0].count, 2);
  assert.strictEqual(parsed.data.groups[1].name, "自定义技能");
  assert.strictEqual(parsed.data.groups[1].customCount, 1);
  assert.strictEqual(parsed.data.groups[1].items[0].kind, "custom");
  assert.strictEqual(parsed.data.groups[2].name, "未分组");
  assert.strictEqual(parsed.data.groups[2].isUngrouped, true);
  assert.strictEqual(parsed.data.groups[2].items[0].kind, "system");
}

function testRealSkillsJsonIfPresent() {
  if (!process.env.APPDATA) return;
  const realPath = path.join(process.env.APPDATA, "muse-desktop", "skills.json");
  if (!fs.existsSync(realPath)) return;

  const store = createSkillsStore(realPath);
  const st = store.readState();
  assert.strictEqual(st.status, "ok", "existing skills.json should parse cleanly");
  assert.ok(st.data.totalCount > 0, "skills.json should contain items");
  assert.ok(st.data.groups.length > 0, "skills.json should contain groups");
  assert.strictEqual(st.data.systemCount + st.data.customCount, st.data.totalCount);
  assert.strictEqual(st.data.groups.reduce((a, g) => a + g.count, 0), st.data.totalCount);
}

function testKindBadgesAndLocalizedCopy() {
  assert.strictEqual(L.t("zh", "tab.skills"), "技能");
  assert.strictEqual(L.t("en", "tab.skills"), "Skills");
  assert.strictEqual(L.t("ja", "tab.skills"), "スキル");

  assert.strictEqual(L.t("zh", "skills.kindSystem"), "系统");
  assert.strictEqual(L.t("zh", "skills.kindCustom"), "自定义");
  assert.strictEqual(L.t("en", "skills.kindSystem"), "System");
  assert.strictEqual(L.t("en", "skills.kindCustom"), "Custom");
  assert.strictEqual(L.t("ja", "skills.kindSystem"), "システム");
  assert.strictEqual(L.t("ja", "skills.kindCustom"), "カスタム");
}

function testVerbatimPromptsAndCustomOnlyDelete() {
  assert.strictEqual(SKILLS_REFRESH_PROMPT, EXPECTED_UPDATE_PROMPT);
  assert.strictEqual(buildSkillArchivePrompt("find-skills"), expectedDeletePrompt("find-skills"));

  // Prompts stay verbatim Chinese regardless of UI language.
  for (const lang of L.LANGS) {
    assert.strictEqual(L.t(lang, "prompt.skillsRefresh"), EXPECTED_UPDATE_PROMPT);
    assert.strictEqual(
      L.t(lang, "prompt.skillArchive", { name: "grok_x_search" }),
      expectedDeletePrompt("grok_x_search")
    );
  }
}

function testMissingAndCorruptFallback() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-skills-test-"));
  try {
    const file = path.join(dir, "skills.json");
    const store = createSkillsStore(file);

    // 1. Missing file -> empty state without throwing
    const missing = store.readState();
    assert.strictEqual(missing.status, "missing");
    assert.strictEqual(missing.data, null);
    assert.strictEqual(missing.filePath, file);

    // 2. Corrupt before any valid read -> error with empty groups (does not crash)
    fs.writeFileSync(file, "{bad json", "utf8");
    const badInitial = store.readState();
    assert.strictEqual(badInitial.status, "error");
    assert.strictEqual(badInitial.warningKey, "warn.format");
    assert.deepStrictEqual(badInitial.data.groups, []);

    // 3. Valid file -> ok
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        items: [
          { name: "flight-booking", note: "航班", group: "出行订票", kind: "system", updatedAt: "2026-12-06" },
          { name: "find-skills", note: "搜技能", group: "自定义技能", kind: "custom", updatedAt: "2026-12-06" },
        ],
      }),
      "utf8"
    );
    const valid = store.readState();
    assert.strictEqual(valid.status, "ok");
    assert.strictEqual(valid.data.totalCount, 2);

    // 4. Subsequent corrupt write -> retains previous valid data + formatKeep warning
    fs.writeFileSync(file, "not valid json", "utf8");
    const recovered = store.readState();
    assert.strictEqual(recovered.status, "error");
    assert.strictEqual(recovered.warningKey, "warn.formatKeep");
    assert.strictEqual(recovered.data.totalCount, 2);
    assert.strictEqual(recovered.data.groups.length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function testWiringAndRedLines() {
  const shell = fs.readFileSync(path.join(__dirname, "..", "src", "shell.html"), "utf8");
  const idxRepos = shell.indexOf('data-tab="repos"');
  const idxSkills = shell.indexOf('data-tab="skills"');
  const idxJournal = shell.indexOf('data-tab="journal"');
  assert.ok(idxRepos > 0 && idxSkills > idxRepos && idxJournal > idxSkills, "skills tab must immediately follow repos");

  assert.ok(shell.includes('id="page-skills"'));
  assert.ok(shell.includes('id="skills-summary"'));
  assert.ok(shell.includes('id="skills-refresh-btn"'));
  assert.ok(shell.includes('id="skills-root"'));
  assert.ok(shell.includes(".skill-name") && /skill-name[\s\S]*?monospace/.test(shell), "skill name must use monospace");

  // Delete button must be gated strictly on custom items inside renderSkillsData.
  const fnStart = shell.indexOf("function renderSkillsData(state)");
  const fnEnd = shell.indexOf("async function renderSkillsTab()");
  assert.ok(fnStart > 0 && fnEnd > fnStart);
  const fnBody = shell.slice(fnStart, fnEnd);
  assert.ok(fnBody.includes('item.kind === "custom"'));
  assert.ok(fnBody.includes("if (isCustom) {"));
  assert.ok(fnBody.includes('T("prompt.skillArchive"'));
  assert.ok(fnBody.includes('T("skills.emptyNoFile"'));

  // skills.js must make zero network requests.
  const skillsSrc = fs.readFileSync(path.join(__dirname, "..", "src", "skills.js"), "utf8");
  assert.ok(!/\b(http|https|fetch|XMLHttpRequest|net|dgram)\b/.test(skillsSrc), "skills.js must not perform network I/O");

  // main.js watcher + IPC + whitelist
  const mainJs = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");
  assert.ok(mainJs.includes('require("./skills")'));
  assert.ok(mainJs.includes('name === "skills.json"'));
  assert.ok(mainJs.includes("pushSkillsState"));
  assert.ok(mainJs.includes('ipcMain.handle("skills:get"'));
  assert.ok(mainJs.includes("shell:skills-updated"));
  assert.ok(mainJs.includes('"skillsExpandedGroups"'));

  // preload-shell.js
  const preload = fs.readFileSync(path.join(__dirname, "..", "src", "preload-shell.js"), "utf8");
  assert.ok(preload.includes("getSkills"));
  assert.ok(preload.includes("onSkillsUpdated"));

  // deeplink route
  const dl = parseDeepLink("muse-desktop://tab/skills");
  assert.strictEqual(dl.ok, true);
  assert.strictEqual(dl.action, "tab");
  assert.strictEqual(dl.tab, "skills");
}

testGroupingAndCounts();
testRealSkillsJsonIfPresent();
testKindBadgesAndLocalizedCopy();
testVerbatimPromptsAndCustomOnlyDelete();
testMissingAndCorruptFallback();
testWiringAndRedLines();
console.log("SKILLS TESTS PASSED");
