"use strict";
// Unit & integration tests for src/radar.js and radar acceptance criteria: node test/radar.test.js
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const {
  isUpdatedAtStale,
  percentTone,
  parseRadarJson,
  createRadarStore,
  formatTimeAgo,
  formatResetCountdown,
  formatRadarTooltip,
  evaluateRadarNotifications,
} = require("../src/radar");
const { parsePanelMarkdown } = require("../src/panel-list");

function testThresholdsAndStaleness() {
  assert.strictEqual(percentTone(null), "");
  assert.strictEqual(percentTone(undefined), "");
  assert.strictEqual(percentTone(100), "accent");
  assert.strictEqual(percentTone(50), "accent");
  assert.strictEqual(percentTone(49), "orange");
  assert.strictEqual(percentTone(20), "orange");
  assert.strictEqual(percentTone(19), "red");
  assert.strictEqual(percentTone(0), "red");

  const refNow = new Date(2026, 11, 5, 21, 0, 0); // 2026-12-05 local
  assert.strictEqual(isUpdatedAtStale("2026-12-05", refNow), false);
  assert.strictEqual(isUpdatedAtStale("2026-12-03", refNow), false); // diff = 2
  assert.strictEqual(isUpdatedAtStale("2026-12-02", refNow), false); // diff = 3 (not > 3)
  assert.strictEqual(isUpdatedAtStale("2026-12-01", refNow), true);  // diff = 4 (> 3)
  assert.strictEqual(isUpdatedAtStale("bad-date", refNow), false);
  assert.strictEqual(isUpdatedAtStale("", refNow), false);
}

function testParseAndOrderPreservation() {
  const raw = "\uFEFF" + JSON.stringify({
    version: 1,
    items: [
      { name: "B 项", badge: "推进中", detail: "说明1", remainingPercent: 80, updatedAt: "2026-12-05" },
      { name: "A 项", badge: "到期", detail: "说明2", remainingPercent: 14, updatedAt: "2026-12-01" },
      { name: "C 项", badge: "待定", detail: "无条项", remainingPercent: null, updatedAt: "2026-12-05" },
      { name: "D 项", badge: "中档", detail: "橙色条", remainingPercent: 26, updatedAt: "2026-12-05" },
    ],
  });
  const refNow = new Date(2026, 11, 5, 12, 0, 0);
  const res = parseRadarJson(raw, refNow);
  assert.strictEqual(res.kind, "ok");
  assert.strictEqual(res.data.items.length, 4);
  // Strict array order preserved (B -> A -> C -> D)
  assert.deepStrictEqual(
    res.data.items.map((x) => x.name),
    ["B 项", "A 项", "C 项", "D 项"]
  );
  assert.strictEqual(res.data.items[0].percentTone, "accent");
  assert.strictEqual(res.data.items[0].badgeTone, "blue");
  assert.strictEqual(res.data.items[1].percentTone, "red");
  assert.strictEqual(res.data.items[1].badgeTone, "red");
  assert.strictEqual(res.data.items[1].stale, true);
  assert.strictEqual(res.data.items[2].remainingPercent, null);
  assert.strictEqual(res.data.items[2].percentTone, "");
  assert.strictEqual(res.data.items[2].badgeTone, "gray");
  assert.strictEqual(res.data.items[3].percentTone, "orange");

  // Old format without resetsAt/status still works; new optional fields parse properly
  assert.strictEqual(res.data.items[0].resetsAt, null);
  assert.strictEqual(res.data.items[0].status, "ok");

  const withExtras = parseRadarJson(JSON.stringify({
    version: 1,
    items: [
      {
        name: "账号E",
        badge: "异常",
        detail: "失败详情",
        remainingPercent: 45,
        updatedAt: "2026-12-05T10:00:00Z",
        resetsAt: "2026-12-05T13:30:00Z",
        status: "failed",
      },
    ],
  }), refNow);
  assert.strictEqual(withExtras.kind, "ok");
  assert.strictEqual(withExtras.data.items[0].resetsAt, "2026-12-05T13:30:00Z");
  assert.strictEqual(withExtras.data.items[0].status, "failed");

  assert.strictEqual(parseRadarJson("{bad json").kind, "invalid");
  assert.strictEqual(parseRadarJson("[]").kind, "invalid");
}

function testRealAppDataRadarReadOnly() {
  if (!process.env.APPDATA) return;
  const realPath = path.join(process.env.APPDATA, "muse-desktop", "radar.json");
  if (!fs.existsSync(realPath)) return;
  const store = createRadarStore(realPath);
  const st = store.readState(new Date(2026, 11, 5, 22, 30, 0));
  assert.strictEqual(st.status, "ok");
  assert.strictEqual(st.warning, "");
  assert.ok(Array.isArray(st.data.items) && st.data.items.length >= 1, "live radar.json should have items");
  for (const it of st.data.items) {
    assert.strictEqual(typeof it.name, "string");
    assert.ok(it.status === "ok" || it.status === "failed");
  }
}

async function testStoreLifecycleAndWatcher() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-radar-test-"));
  const file = path.join(dir, "radar.json");
  let watcher = null;
  let debounce = null;
  try {
    const store = createRadarStore(file);

    // 1. Missing initially
    const s0 = store.readState();
    assert.strictEqual(s0.status, "missing");
    assert.strictEqual(s0.mtimeMs, null);
    assert.strictEqual(s0.data, null);

    // 2. Write valid file -> ok
    fs.writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        items: [{ name: "账号1", badge: "可用", detail: "正常", remainingPercent: 75, updatedAt: "2026-12-05" }],
      }),
      "utf8"
    );
    const s1 = store.readState();
    assert.strictEqual(s1.status, "ok");
    assert.strictEqual(typeof s1.mtimeMs, "number");
    assert.ok(s1.mtimeMs > 0);
    assert.strictEqual(s1.data.items.length, 1);
    assert.strictEqual(s1.data.items[0].remainingPercent, 75);

    // 3. Corrupt JSON -> retain previous valid data + show warning
    fs.writeFileSync(file, "{broken json!!", "utf8");
    const sErr = store.readState();
    assert.strictEqual(sErr.status, "error");
    assert.ok(sErr.warning.length > 0);
    assert.strictEqual(sErr.data.items.length, 1);
    assert.strictEqual(sErr.data.items[0].name, "账号1");
    assert.strictEqual(sErr.data.items[0].remainingPercent, 75);

    // 4. Watcher detects update within ~1s (300ms debounce)
    const updates = [];
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("watcher timeout")), 1500);
      watcher = fs.watch(dir, { persistent: false }, (_ev, fn) => {
        const nm = fn ? String(fn).toLowerCase() : "";
        if (!nm || nm === "radar.json") {
          if (debounce) clearTimeout(debounce);
          debounce = setTimeout(() => {
            debounce = null;
            updates.push(store.readState());
            clearTimeout(timeout);
            resolve();
          }, 300);
        }
      });
      setTimeout(() => {
        fs.writeFileSync(
          file,
          JSON.stringify({
            version: 1,
            items: [{ name: "账号1", badge: "剩余30%", detail: "刚刷新", remainingPercent: 30, updatedAt: "2026-12-05" }],
          }),
          "utf8"
        );
      }, 60);
    });
    assert.strictEqual(updates.length, 1);
    assert.strictEqual(updates[0].status, "ok");
    assert.strictEqual(updates[0].data.items[0].remainingPercent, 30);

    // 5. Delete radar.json -> missing
    fs.unlinkSync(file);
    const sDel = store.readState();
    assert.strictEqual(sDel.status, "missing");
    assert.strictEqual(sDel.data, null);
  } finally {
    if (debounce) clearTimeout(debounce);
    if (watcher) {
      try { watcher.close(); } catch (_) {}
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function testGitignoreAndPanelSkipCompatibility() {
  const gi = fs.readFileSync(path.join(__dirname, "..", ".gitignore"), "utf8");
  assert.ok(gi.split(/\r?\n/).some((l) => l.trim() === "radar.json"), ".gitignore must include radar.json");

  const shellHtml = fs.readFileSync(path.join(__dirname, "..", "src", "shell.html"), "utf8");
  assert.strictEqual(shellHtml.includes('id="radar-strip"'), false, "home page must not render radar strip");
  assert.ok(!shellHtml.includes('id="radar-root"'), "old top-of-panel radar card must be removed");
  assert.ok(shellHtml.includes('data-tab="radar"'), "tabs must include radar tab");
  assert.ok(shellHtml.includes('id="radar-refresh-btn"'), "radar tab must include query button");
  const L = require("../src/locales");
  assert.ok(
    shellHtml.includes('T("prompt.radarRefresh")'),
    "radar query prompt must come from locales"
  );
  assert.ok(
    L.DICT.zh["prompt.radarRefresh"].includes("刷新额度雷达：逐项实查各账号的最新额度，更新 radar.json"),
    "radar query prompt must match spec"
  );

  const md = [
    "# 面板",
    "",
    "## 额度雷达",
    "- 旧雷达条目 — 应被跳过",
    "",
    "## 待办事项",
    "- [ ] 保留待办",
  ].join("\n");
  const parsed = parsePanelMarkdown(md);
  assert.strictEqual(parsed.kind, "ok");
  const visible = parsed.sections.filter((s) => (s.title || "").trim() !== "额度雷达");
  assert.strictEqual(visible.length, 1);
  assert.strictEqual(visible[0].title, "待办事项");
  assert.strictEqual(visible[0].items[0].sectionIndex, 1, "original sectionIndex preserved for toggle");
}

function testTooltipsAndNotifications() {
  const nowMs = Date.parse("2026-12-05T12:00:00Z");
  const item = {
    name: "Claude Max",
    remainingPercent: 18,
    updatedAt: "2026-12-05T11:30:00Z",
    resetsAt: "2026-12-05T14:15:00Z",
    status: "ok",
  };
  assert.strictEqual(formatTimeAgo(item.updatedAt, null, nowMs), "30 分钟前更新");
  assert.strictEqual(formatResetCountdown(item.resetsAt, nowMs), "距重置还剩 2 小时 15 分");
  assert.strictEqual(formatResetCountdown("2026-12-05T11:00:00Z", nowMs), "已重置，待刷新");
  assert.strictEqual(formatRadarTooltip(item, null, nowMs), "30 分钟前更新 · 距重置还剩 2 小时 15 分");

  // Date-only updatedAt uses mtimeMs for "X 分钟前更新"
  assert.strictEqual(
    formatTimeAgo("2026-12-05", nowMs - 2 * 3600 * 1000, nowMs),
    "2 小时前更新"
  );

  // Notification evaluation: low threshold dedupe + full recovery transition
  let state = { items: {} };
  const r1 = evaluateRadarNotifications([{ name: "A", remainingPercent: 15 }], { threshold: 20, prevState: state });
  assert.strictEqual(r1.events.length, 1);
  assert.strictEqual(r1.events[0].type, "low");
  state = r1.nextState;

  // Still below threshold -> must NOT repeat
  const r2 = evaluateRadarNotifications([{ name: "A", remainingPercent: 12 }], { threshold: 20, prevState: state });
  assert.strictEqual(r2.events.length, 0);
  state = r2.nextState;

  // Rises >= threshold -> resets lowAlerted without firing full yet
  const r3 = evaluateRadarNotifications([{ name: "A", remainingPercent: 55 }], { threshold: 20, prevState: state });
  assert.strictEqual(r3.events.length, 0);
  assert.strictEqual(r3.nextState.items.A.lowAlerted, false);
  state = r3.nextState;

  // <100 -> 100 fires full once
  const r4 = evaluateRadarNotifications([{ name: "A", remainingPercent: 100 }], { threshold: 20, prevState: state });
  assert.strictEqual(r4.events.length, 1);
  assert.strictEqual(r4.events[0].type, "full");
  state = r4.nextState;

  // Stays 100 -> does NOT repeat full
  const r5 = evaluateRadarNotifications([{ name: "A", remainingPercent: 100 }], { threshold: 20, prevState: state });
  assert.strictEqual(r5.events.length, 0);
}

(async () => {
  testThresholdsAndStaleness();
  testParseAndOrderPreservation();
  testRealAppDataRadarReadOnly();
  await testStoreLifecycleAndWatcher();
  testGitignoreAndPanelSkipCompatibility();
  testTooltipsAndNotifications();
  console.log("RADAR TESTS PASSED");
})();
