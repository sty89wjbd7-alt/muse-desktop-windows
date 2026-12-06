"use strict";
const assert = require("assert");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { loadOrInitCommands, DEFAULT_COMMANDS } = require("../src/commands");
const L = require("../src/locales");
const {
  writeFileAtomic,
  buildChipListFromState,
  toggleRootState,
  resolveJournalTargetPath,
} = require("../src/authz-ops");

function httpGetJson(urlPath, token) {
  return new Promise((resolve, reject) => {
    const headers = token ? { Authorization: "Bearer " + token } : {};
    const req = http.get({ host: "127.0.0.1", port: 47653, path: urlPath, headers, timeout: 2500 }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
        catch (e) { reject(e); }
      });
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("timeout")); });
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function testCommandsModule() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-cmds-"));
  const file = path.join(dir, "commands.json");
  try {
    // Missing -> auto-created with default 3-5 commands
    const r0 = loadOrInitCommands(file);
    assert.ok(fs.existsSync(file), "commands.json should be auto-created");
    assert.strictEqual(r0.commands.length, DEFAULT_COMMANDS.length);
    assert.ok(r0.commands.length >= 3 && r0.commands.length <= 5);

    // Custom mixed format (string + object)
    fs.writeFileSync(file, JSON.stringify([
      "短句一",
      { label: "二号口令", text: "请检查状态" },
    ]), "utf8");
    const r1 = loadOrInitCommands(file);
    assert.strictEqual(r1.warning, "");
    assert.strictEqual(r1.commands.length, 2);
    assert.deepStrictEqual(r1.commands[1], { label: "二号口令", text: "请检查状态" });

    // Broken JSON -> fallback safely without throwing
    fs.writeFileSync(file, "{bad", "utf8");
    const r2 = loadOrInitCommands(file);
    assert.ok(r2.warning.length > 0);
    assert.strictEqual(r2.commands.length, DEFAULT_COMMANDS.length);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function testAuthzOpsAndJournalReveal() {
  const settings = {
    pausedSemanticRoots: [],
    roots: [
      { id: "r1", name: "share-test", path: "C:\\Users\\testuser\\share-test", paused: false },
    ],
  };
  const authzDoc = {
    version: 2,
    revision: 1,
    authorization: {
      connectorIds: ["files_desktop", "files_custom"],
      semanticRoots: ["desktop"],
      customRoots: [{ id: "r1", name: "share-test", path: "C:\\Users\\testuser\\share-test" }],
      excludedToolIds: [],
    },
  };
  authzDoc.effectiveAuthorization = authzDoc.authorization;

  let chips = buildChipListFromState(settings, authzDoc);
  assert.strictEqual(chips.length, 2);
  assert.strictEqual(chips[1].paused, false);

  const tog = toggleRootState(settings, "r1", authzDoc);
  assert.strictEqual(tog.toggled, true);
  assert.strictEqual(tog.paused, true);
  authzDoc.authorization.customRoots = [];
  chips = buildChipListFromState(settings, authzDoc);
  assert.strictEqual(chips.find((c) => c.id === "r1").paused, true);

  const resolved = resolveJournalTargetPath(
    { root: "r1", path: "inbox/test.txt" },
    settings,
    authzDoc,
    "C:\\Users\\testuser"
  );
  assert.strictEqual(resolved.toLowerCase(), path.resolve("C:\\Users\\testuser\\share-test\\inbox\\test.txt").toLowerCase());

  // Escape attempt must return ""
  const escaped = resolveJournalTargetPath(
    { root: "r1", path: "../../Windows/System32" },
    settings,
    authzDoc,
    "C:\\Users\\testuser"
  );
  assert.strictEqual(escaped, "");
}

function testUiWiringAndGitignore() {
  const gi = fs.readFileSync(path.join(__dirname, "..", ".gitignore"), "utf8");
  assert.ok(gi.split(/\r?\n/).some((l) => l.trim() === "commands.json"), ".gitignore must include commands.json");

  const shell = fs.readFileSync(path.join(__dirname, "..", "src", "shell.html"), "utf8");
  const requiredIds = [
    "journal-only-err",
    "open-versions-dir",
    "open-logs-dir",
    "open-install-dir",
    "tb-cmds",
    "cmds-pop",
    "latest-menu-btn",
    "radarLowThreshold",
    "radarLowNotify",
    "radarFullNotify",
    "uiLang",
  ];
  for (const needle of requiredIds) {
    assert.ok(shell.includes(needle), `shell.html missing ${needle}`);
  }
  // UI strings live in the dictionary; shell.html is wired through data-i18n keys.
  const requiredI18nKeys = [
    "tab.radar",
    "ver.title",
    "ver.pin",
    "ver.switchTo",
    "ver.relaunch",
    "ver.active",
    "ver.running",
    "ver.stableBadge",
    "journal.locate",
    "bridge.pauseHome",
    "chip.pausedLabel",
    "panel.mainBtn",
    "panel.newBtn",
    "verdict.agree",
    "verdict.defer",
    "verdict.remove",
    "set.language",
  ];
  for (const key of requiredI18nKeys) {
    assert.ok(shell.includes(`"${key}"`), `shell.html missing i18n reference for ${key}`);
    assert.ok(typeof L.DICT.zh[key] === "string" && L.DICT.zh[key], `locales.js missing zh value for ${key}`);
  }
  assert.ok(shell.includes('src="locales.js"'), "shell.html must load locales.js");

  const mainJs = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");
  assert.ok(mainJs.includes("showItemInFolder"));
  assert.ok(mainJs.includes("pin-shot.html"));
}

async function testLiveHostAuthzAndBridgePause() {
  if (!process.env.APPDATA) return;
  const userDataDir = path.join(process.env.APPDATA, "muse-desktop");
  const authzFile = path.join(userDataDir, "authz.json");
  const headFile = path.join(userDataDir, "token.head");
  const slotAFile = path.join(userDataDir, "token.slot-a");
  const slotBFile = path.join(userDataDir, "token.slot-b");
  if (!fs.existsSync(authzFile) || !fs.existsSync(headFile)) return;

  let pingRes;
  try {
    pingRes = await httpGetJson("/v1/ping", "");
  } catch (_) {
    console.log("MuseHost not running; skipping live host test.");
    return;
  }
  assert.strictEqual(pingRes.status, 200);

  const origAuthzBuf = fs.readFileSync(authzFile);
  const origHeadBuf = fs.readFileSync(headFile);
  const origSlotBExists = fs.existsSync(slotBFile);
  const origSlotBBuf = origSlotBExists ? fs.readFileSync(slotBFile) : null;

  try {
    const origHead = origHeadBuf.toString("utf8").trim() === "b" ? "b" : "a";
    const origSlotPath = origHead === "b" ? slotBFile : slotAFile;
    const origTok = fs.readFileSync(origSlotPath, "utf8").trim();

    const rInit = await httpGetJson("/v1/roots", origTok);
    assert.strictEqual(rInit.status, 200);
    const parsedAuthz = JSON.parse(origAuthzBuf.toString("utf8").replace(/^\uFEFF/, ""));
    const firstSem = parsedAuthz.authorization.semanticRoots[0];
    if (firstSem) {
      const targetId = `sem-${firstSem}`;
      assert.ok(rInit.body.roots.some((x) => x.id === targetId), `expected ${targetId} initially`);

      // Toggle off first semantic root atomically and bump mtime
      const modified = JSON.parse(JSON.stringify(parsedAuthz));
      modified.authorization.semanticRoots = modified.authorization.semanticRoots.filter((s) => s !== firstSem);
      modified.effectiveAuthorization.semanticRoots = modified.authorization.semanticRoots.slice();
      writeFileAtomic(authzFile, JSON.stringify(modified, null, 2));
      await sleep(150);
      const rAfterToggle = await httpGetJson("/v1/roots", origTok);
      assert.strictEqual(rAfterToggle.status, 200);
      assert.ok(!rAfterToggle.body.roots.some((x) => x.id === targetId), `${targetId} should pause after authz.json mtime reload`);
    }

    // Bridge Pause test via A/B token head swap while host stays alive
    const pausedSlot = origHead === "b" ? "a" : "b";
    const pausedSlotPath = path.join(userDataDir, `token.slot-${pausedSlot}`);
    const localOnlyTok = "live_test_local_" + Date.now().toString(16);
    writeFileAtomic(pausedSlotPath, localOnlyTok);
    writeFileAtomic(headFile, pausedSlot);

    const extBlocked = await httpGetJson("/v1/roots", origTok);
    assert.strictEqual(extBlocked.status, 401, "external bridge token must be rejected while paused");

    const localAllowed = await httpGetJson("/v1/roots", localOnlyTok);
    assert.strictEqual(localAllowed.status, 200, "local File tab token must still work while paused");
  } finally {
    writeFileAtomic(authzFile, origAuthzBuf);
    writeFileAtomic(headFile, origHeadBuf);
    if (origSlotBExists && origSlotBBuf) {
      writeFileAtomic(slotBFile, origSlotBBuf);
    } else if (fs.existsSync(slotBFile)) {
      fs.unlinkSync(slotBFile);
    }
    await sleep(120);
  }
}

(async () => {
  testCommandsModule();
  testAuthzOpsAndJournalReveal();
  testUiWiringAndGitignore();
  await testLiveHostAuthzAndBridgePause();
  console.log("V0.13.0 FEATURES TESTS PASSED");
})();
