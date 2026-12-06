"use strict";
// Unit tests for panel-list parser and byte-exact toggle: node test/panel-list.test.js
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { classifyStatus, parsePanelMarkdown, toggleCheckboxInFile } = require("../src/panel-list");

function testStatusClassification() {
  assert.strictEqual(classifyStatus("已完成"), "green");
  assert.strictEqual(classifyStatus("已交付首版"), "green");
  assert.strictEqual(classifyStatus("即将到期"), "red");
  assert.strictEqual(classifyStatus("急"), "red");
  assert.strictEqual(classifyStatus("已逾期"), "red");
  assert.strictEqual(classifyStatus("推进中"), "blue");
  assert.strictEqual(classifyStatus("在跑"), "blue");
  assert.strictEqual(classifyStatus("暂停"), "gray");
  assert.strictEqual(classifyStatus("等待审核"), "gray");
  assert.strictEqual(classifyStatus("日常"), "neutral");
  assert.strictEqual(classifyStatus(""), "");
}

function testExampleTemplate() {
  const ex = fs.readFileSync(path.join(__dirname, "..", "src", "panel.example.md"), "utf8");
  const parsed = parsePanelMarkdown(ex);
  assert.strictEqual(parsed.kind, "ok");
  assert.strictEqual(parsed.title, "今日清单");
  assert.ok(parsed.brief.includes("panel.md"));
  assert.strictEqual(parsed.sections.length, 2);
  assert.strictEqual(parsed.sections[0].title, "待办事项");
  assert.strictEqual(parsed.sections[0].items.length, 3);
  assert.strictEqual(parsed.sections[0].items[0].isTodo, true);
  assert.strictEqual(parsed.sections[0].items[0].checked, false);
  assert.strictEqual(parsed.sections[0].items[0].status, "推进中");
  assert.strictEqual(parsed.sections[0].items[0].tone, "blue");
  assert.strictEqual(parsed.sections[0].items[0].directive, "帮我检查一下今天的待办清单有哪些需要优先处理。");
  assert.strictEqual(parsed.sections[0].items[1].tone, "red");
  assert.ok(parsed.sections[0].items[1].desc.includes("下一行缩进正文"));
  assert.strictEqual(parsed.sections[0].items[2].checked, true);
  assert.strictEqual(parsed.sections[0].items[2].tone, "green");
}

function testSyntaxVariantsAndPriority() {
  const md = [
    "\uFEFF# 我的面板",
    "",
    "第一行简报。",
    "第二行简报。",
    "",
    "## 分区 A",
    "- [] 无空格待办 [非状态半角] 【推进中】 — 同行说明",
    "  被忽略的缩进说明",
    "  > 指令：自定义指令内容",
    "- [x] 已完成待办 【完成】",
    "  下一行缩进说明",
    "- 普通条目 【等待】",
    "",
    "## 分区 B",
    "- 极简条目",
  ].join("\r\n");

  const p = parsePanelMarkdown(md);
  assert.strictEqual(p.kind, "ok");
  assert.strictEqual(p.title, "我的面板");
  assert.strictEqual(p.brief, "第一行简报。\n第二行简报。");
  assert.strictEqual(p.sections.length, 2);

  const a0 = p.sections[0].items[0];
  assert.strictEqual(a0.isTodo, true);
  assert.strictEqual(a0.checked, false);
  assert.strictEqual(a0.title, "无空格待办 [非状态半角]");
  assert.strictEqual(a0.status, "推进中");
  assert.strictEqual(a0.tone, "blue");
  assert.strictEqual(a0.desc, "同行说明");
  assert.strictEqual(a0.prompt, "自定义指令内容");

  const a1 = p.sections[0].items[1];
  assert.strictEqual(a1.checked, true);
  assert.strictEqual(a1.desc, "下一行缩进说明");
  assert.strictEqual(a1.prompt, "已完成待办 — 下一行缩进说明");

  const a2 = p.sections[0].items[2];
  assert.strictEqual(a2.isTodo, false);
  assert.strictEqual(a2.tone, "gray");
  assert.strictEqual(a2.prompt, "普通条目");

  const b0 = p.sections[1].items[0];
  assert.strictEqual(b0.title, "极简条目");
  assert.strictEqual(b0.prompt, "极简条目");
}

function testByteExactToggleAndStaleGuard() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-panel-test-"));
  try {
    const file = path.join(dir, "panel.md");
    const original = [
      "\uFEFF# 清单",
      "",
      "简报保留。",
      "",
      "## 待办",
      "- [] 兼容无空格 【急】 — 保留CRLF与BOM",
      "  > 指令：不要改动这行",
      "- [x] 已经完成 【完成】",
      "",
    ].join("\r\n");
    fs.writeFileSync(file, original, "utf8");

    const parsed1 = parsePanelMarkdown(fs.readFileSync(file, "utf8"));
    const item0 = parsed1.sections[0].items[0];
    const r1 = toggleCheckboxInFile(file, {
      sectionIndex: 0,
      itemIndex: 0,
      rawLine: item0.rawLine,
      checked: true,
    });
    assert.strictEqual(r1.ok, true);

    const after1 = fs.readFileSync(file, "utf8");
    const expected1 = original.replace("- [] 兼容无空格", "- [x] 兼容无空格");
    assert.strictEqual(after1, expected1, "only [] -> [x] may change, BOM and CRLF untouched");

    // Stale rawLine must be rejected without modifying file
    const stale = toggleCheckboxInFile(file, {
      sectionIndex: 0,
      itemIndex: 0,
      rawLine: item0.rawLine,
      checked: false,
    });
    assert.strictEqual(stale.ok, false);
    assert.strictEqual(stale.reason, "changed");
    assert.strictEqual(fs.readFileSync(file, "utf8"), expected1);

    // Toggle back using fresh rawLine -> normalized [ ]
    const parsed2 = parsePanelMarkdown(after1);
    const r2 = toggleCheckboxInFile(file, {
      sectionIndex: 0,
      itemIndex: 0,
      rawLine: parsed2.sections[0].items[0].rawLine,
      checked: false,
    });
    assert.strictEqual(r2.ok, true);
    assert.strictEqual(fs.readFileSync(file, "utf8"), expected1.replace("- [x] 兼容无空格", "- [ ] 兼容无空格"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function testInvalidAndEmpty() {
  assert.strictEqual(parsePanelMarkdown("").kind, "empty");
  assert.strictEqual(parsePanelMarkdown("\uFEFF  \r\n\t ").kind, "empty");
  assert.strictEqual(parsePanelMarkdown("乱码内容没有分区也没有条目").kind, "invalid");
  assert.strictEqual(parsePanelMarkdown("# 只有标题\n## 空分区\n").kind, "invalid");
}

testStatusClassification();
testExampleTemplate();
testSyntaxVariantsAndPriority();
testByteExactToggleAndStaleGuard();
testInvalidAndEmpty();
console.log("PANEL LIST TESTS PASSED");
