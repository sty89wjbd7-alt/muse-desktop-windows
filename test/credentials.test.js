"use strict";
// Unit, security red-line & wiring tests for the Credentials sidebar tab (v0.15.3): node test/credentials.test.js
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const L = require("../src/locales");
const { parseDeepLink } = require("../src/deeplink");
const {
  CREDENTIALS_REFRESH_PROMPT,
  classifyCredentialStatus,
  normalizeCredentialItem,
  parseCredentialsJson,
  createCredentialsStore,
} = require("../src/credentials");

const EXPECTED_UPDATE_PROMPT =
  "凭证体检：核对保险库登录、API 连接器和本地令牌的最新状态，更新 credentials.json，只记服务名和状态，不要记录账号、路径、备注或任何明文凭证。";

function testGroupingAndCounts() {
  const sample = "\uFEFF" + JSON.stringify({
    version: 2,
    items: [
      { name: "github.com", status: "已保存", group: "网站登录", updatedAt: "2026-12-06" },
      { name: "custom.kiro", status: "已连接", group: "API 连接器", updatedAt: "2026-12-06" },
      { name: "custom.opencode2", status: "即将到期", group: "API 连接器" },
      { name: "altare.gg", status: "已弃用", group: "" },
      { name: "", status: "已保存", group: "网站登录" },
    ],
  });

  const parsed = parseCredentialsJson(sample);
  assert.strictEqual(parsed.kind, "ok");
  assert.strictEqual(parsed.data.version, 2);
  assert.strictEqual(parsed.data.totalCount, 4);
  assert.strictEqual(parsed.data.groups.length, 3);
  assert.strictEqual(parsed.data.groups[0].name, "网站登录");
  assert.strictEqual(parsed.data.groups[0].count, 1);
  assert.strictEqual(parsed.data.groups[1].name, "API 连接器");
  assert.strictEqual(parsed.data.groups[1].count, 2);
  assert.strictEqual(parsed.data.groups[2].name, "未分组");
  assert.strictEqual(parsed.data.groups[2].isUngrouped, true);
}

function testRealCredentialsJsonIfPresent() {
  if (!process.env.APPDATA) return;
  const realPath = path.join(process.env.APPDATA, "muse-desktop", "credentials.json");
  if (!fs.existsSync(realPath)) return;

  const store = createCredentialsStore(realPath);
  const st = store.readState();
  assert.strictEqual(st.status, "ok", "existing credentials.json should parse cleanly");
  assert.ok(st.data.totalCount > 0, "credentials.json should contain items");
  assert.ok(st.data.groups.length > 0, "credentials.json should contain groups");
  assert.strictEqual(st.data.groups.reduce((a, g) => a + g.count, 0), st.data.totalCount);
  for (const it of st.data.items) {
    assert.deepStrictEqual(Object.keys(it).sort(), ["group", "name", "status", "statusKey", "tone", "ungrouped"]);
  }
}

function testStatusBadgesTonesAndI18n() {
  const expectedTones = [
    ["在用", "green", "cred.status.active"],
    ["已连接", "green", "cred.status.connected"],
    ["已保存", "green", "cred.status.saved"],
    ["已登录", "green", "cred.status.loggedIn"],
    ["已授权", "green", "cred.status.authorized"],
    ["即将到期", "orange", "cred.status.expiring"],
    ["已弃用", "gray", "cred.status.deprecated"],
  ];

  for (const [rawStatus, expectedTone, expectedKey] of expectedTones) {
    const cls = classifyCredentialStatus(rawStatus);
    assert.strictEqual(cls.tone, expectedTone, `${rawStatus} tone mismatch`);
    assert.strictEqual(cls.statusKey, expectedKey, `${rawStatus} key mismatch`);
    assert.strictEqual(L.t("zh", expectedKey), rawStatus);
    for (const lang of L.LANGS) {
      assert.ok(L.t(lang, expectedKey).length > 0, `${lang} missing ${expectedKey}`);
    }
  }

  const unknownCls = classifyCredentialStatus("未知测试");
  assert.strictEqual(unknownCls.tone, "neutral");
  assert.strictEqual(unknownCls.statusKey, "");

  assert.strictEqual(L.t("zh", "tab.credentials"), "凭证");
  assert.strictEqual(L.t("en", "tab.credentials"), "Credentials");
  assert.strictEqual(L.t("ja", "tab.credentials"), "認証情報");
}

function testVerbatimUpdatePrompt() {
  assert.strictEqual(CREDENTIALS_REFRESH_PROMPT, EXPECTED_UPDATE_PROMPT);
  for (const lang of L.LANGS) {
    assert.strictEqual(L.t(lang, "prompt.credentialsRefresh"), EXPECTED_UPDATE_PROMPT);
  }
}

function testSecurityRedLines() {
  // 1. Even if input JSON contains sensitive fields, normalizeCredentialItem strips them completely.
  const polluted = normalizeCredentialItem({
    name: "github.com",
    status: "已保存",
    group: "网站登录",
    account: "secret-user@example.com",
    username: "secret-user",
    password: "plaintext-password-123",
    secret: "s3cr3t",
    token: "ghp_secretTokenValue",
    apiKey: "AIzaSecretKey",
    path: "C:\\Users\\testuser\\.ssh\\id_rsa",
    location: "vault",
    note: "private note",
    updatedAt: "2026-12-06",
  });
  assert.deepStrictEqual(Object.keys(polluted).sort(), [
    "group",
    "name",
    "status",
    "statusKey",
    "tone",
    "ungrouped",
  ]);
  const serialized = JSON.stringify(polluted);
  for (const leaked of [
    "secret-user",
    "plaintext-password-123",
    "s3cr3t",
    "ghp_secretTokenValue",
    "AIzaSecretKey",
    "id_rsa",
    "vault",
    "private note",
  ]) {
    assert.ok(!serialized.includes(leaked), `normalized item must never retain ${leaked}`);
  }

  // 2. No password input element anywhere in app HTML pages.
  const srcDir = path.join(__dirname, "..", "src");
  for (const f of fs.readdirSync(srcDir).filter((n) => n.endsWith(".html"))) {
    const html = fs.readFileSync(path.join(srcDir, f), "utf8");
    assert.ok(!/type\s*=\s*["']?password/i.test(html), `${f} must not contain password input elements`);
  }

  // 3. renderCredentialsData renders ONLY item.name + status badge, zero extra fields, zero item buttons/details.
  const shell = fs.readFileSync(path.join(srcDir, "shell.html"), "utf8");
  const fnStart = shell.indexOf("function renderCredentialsData(state)");
  const fnEnd = shell.indexOf("async function renderCredentialsTab()");
  assert.ok(fnStart > 0 && fnEnd > fnStart);
  const fnBody = shell.slice(fnStart, fnEnd);
  for (const forbidden of [
    "account",
    "password",
    "secret",
    "token",
    "apiKey",
    "item.path",
    "item.note",
    "item.updatedAt",
    "row.onclick",
    "createElement(\"button\"",
  ]) {
    assert.ok(!fnBody.includes(forbidden), `renderCredentialsData must not reference ${forbidden}`);
  }

  // 4. credentials.js must perform zero network I/O.
  const credSrc = fs.readFileSync(path.join(srcDir, "credentials.js"), "utf8");
  assert.ok(!/\b(http|https|fetch|XMLHttpRequest|net|dgram)\b/.test(credSrc), "credentials.js must not perform network I/O");
}

function testMissingAndCorruptFallback() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-cred-test-"));
  try {
    const file = path.join(dir, "credentials.json");
    const store = createCredentialsStore(file);

    const missing = store.readState();
    assert.strictEqual(missing.status, "missing");
    assert.strictEqual(missing.data, null);
    assert.strictEqual(missing.filePath, file);

    fs.writeFileSync(file, "{bad json", "utf8");
    const badInitial = store.readState();
    assert.strictEqual(badInitial.status, "error");
    assert.strictEqual(badInitial.warningKey, "warn.format");
    assert.deepStrictEqual(badInitial.data.groups, []);

    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 2,
        items: [
          { name: "github.com", status: "已保存", group: "网站登录" },
          { name: "custom.opencode2", status: "即将到期", group: "API 连接器" },
        ],
      }),
      "utf8"
    );
    const valid = store.readState();
    assert.strictEqual(valid.status, "ok");
    assert.strictEqual(valid.data.totalCount, 2);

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

function testWiringOrderAndDeeplink() {
  const shell = fs.readFileSync(path.join(__dirname, "..", "src", "shell.html"), "utf8");
  const idxSkills = shell.indexOf('data-tab="skills"');
  const idxCreds = shell.indexOf('data-tab="credentials"');
  const idxJournal = shell.indexOf('data-tab="journal"');
  assert.ok(idxSkills > 0 && idxCreds > idxSkills && idxJournal > idxCreds, "credentials tab must immediately follow skills");

  assert.ok(shell.includes('id="page-credentials"'));
  assert.ok(shell.includes('id="credentials-summary"'));
  assert.ok(shell.includes('id="credentials-refresh-btn"'));
  assert.ok(shell.includes('id="credentials-root"'));

  const mainJs = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");
  assert.ok(mainJs.includes('require("./credentials")'));
  assert.ok(mainJs.includes('name === "credentials.json"'));
  assert.ok(mainJs.includes("pushCredentialsState"));
  assert.ok(mainJs.includes('ipcMain.handle("credentials:get"'));
  assert.ok(mainJs.includes("shell:credentials-updated"));
  assert.ok(mainJs.includes('"credentialsExpandedGroups"'));

  const preload = fs.readFileSync(path.join(__dirname, "..", "src", "preload-shell.js"), "utf8");
  assert.ok(preload.includes("getCredentials"));
  assert.ok(preload.includes("onCredentialsUpdated"));

  const dl = parseDeepLink("muse-desktop://tab/credentials");
  assert.strictEqual(dl.ok, true);
  assert.strictEqual(dl.action, "tab");
  assert.strictEqual(dl.tab, "credentials");
}

testGroupingAndCounts();
testRealCredentialsJsonIfPresent();
testStatusBadgesTonesAndI18n();
testVerbatimUpdatePrompt();
testSecurityRedLines();
testMissingAndCorruptFallback();
testWiringOrderAndDeeplink();
console.log("CREDENTIALS TESTS PASSED");
