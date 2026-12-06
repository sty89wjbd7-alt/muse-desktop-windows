"use strict";
// Unit tests for cloned repositories store & parser: node test/repos.test.js
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  isSafeHttpUrl,
  formatTotalGB,
  formatRepoSizeMB,
  parseReposJson,
  createReposStore,
} = require("../src/repos");

function testUrlSafety() {
  assert.strictEqual(isSafeHttpUrl("https://github.com/a/b"), true);
  assert.strictEqual(isSafeHttpUrl("http://example.com/repo"), true);
  assert.strictEqual(isSafeHttpUrl("  https://github.com/x/y  "), true);
  assert.strictEqual(isSafeHttpUrl(""), false);
  assert.strictEqual(isSafeHttpUrl("javascript:alert(1)"), false);
  assert.strictEqual(isSafeHttpUrl("file:///C:/Windows"), false);
}

function testSizeFormatting() {
  assert.strictEqual(formatTotalGB(0), "0.0 GB");
  assert.strictEqual(formatTotalGB(5017.6), "4.9 GB");
  assert.strictEqual(formatRepoSizeMB(0.2), "0.2 MB");
  assert.strictEqual(formatRepoSizeMB(1.9), "1.9 MB");
  assert.strictEqual(formatRepoSizeMB(74), "74 MB");
  assert.strictEqual(formatRepoSizeMB(1009), "1009 MB");
  assert.strictEqual(formatRepoSizeMB(1536), "1.5 GB");
}

function testParseGroupingAndOrder() {
  const sample = "\uFEFF" + JSON.stringify({
    version: 1,
    items: [
      { name: "repo-a", path: "a", url: "https://github.com/o/a", sizeMB: 1009, group: "在用工具", note: "note a", updatedAt: "2026-12-05" },
      { name: "repo-b", path: "b", url: "", sizeMB: 10.4, group: "学习存档", note: "note b", updatedAt: "2026-12-05" },
      { name: "repo-c", path: "c", url: "javascript:bad", sizeMB: 2.5, group: "在用工具", note: "note c", updatedAt: "2026-12-05" },
      { name: "repo-d", path: "d", url: "https://github.com/o/d", sizeMB: "bad", group: "", note: "" },
    ],
  });
  const parsed = parseReposJson(sample);
  assert.strictEqual(parsed.kind, "ok");
  assert.strictEqual(parsed.data.totalCount, 4);
  assert.ok(Math.abs(parsed.data.totalSizeMB - 1021.9) < 1e-6);
  assert.strictEqual(parsed.data.groups.length, 3);
  assert.strictEqual(parsed.data.groups[0].name, "在用工具");
  assert.strictEqual(parsed.data.groups[0].count, 2);
  assert.strictEqual(parsed.data.groups[0].items[1].url, "");
  assert.strictEqual(parsed.data.groups[1].name, "学习存档");
  assert.strictEqual(parsed.data.groups[2].name, "未分组");
  assert.strictEqual(parsed.data.groups[2].items[0].sizeMB, 0);
}

function testReposStoreLifecycle() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-repos-test-"));
  try {
    const file = path.join(dir, "repos.json");
    const store = createReposStore(file);

    const s0 = store.readState();
    assert.strictEqual(s0.status, "missing");
    assert.strictEqual(s0.data, null);

    fs.writeFileSync(file, JSON.stringify({
      version: 1,
      items: [{ name: "demucs", path: "demucs", url: "https://github.com/adefossez/demucs", sizeMB: 1009, group: "在用工具", note: "ok", updatedAt: "2026-12-05" }],
    }), "utf8");
    const s1 = store.readState();
    assert.strictEqual(s1.status, "ok");
    assert.strictEqual(s1.data.totalCount, 1);

    // Corrupt JSON must retain last valid state with warning
    fs.writeFileSync(file, "{broken json", "utf8");
    const s2 = store.readState();
    assert.strictEqual(s2.status, "error");
    assert.ok(s2.warning.includes("保留上一版"));
    assert.strictEqual(s2.data.totalCount, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

testUrlSafety();
testSizeFormatting();
testParseGroupingAndOrder();
testReposStoreLifecycle();
console.log("REPOS TESTS PASSED");
