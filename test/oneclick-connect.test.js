"use strict";
// v0.16.0 acceptance: Settings One-Click Connect Muse, ACL/disconnect scripts, 6-step state machine,
// SSH/Host mode exclusivity, security redlines, and live MuseHost bridge isolation.
const assert = require("assert");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const L = require("../src/locales");
const { writeFileAtomic } = require("../src/authz-ops");
const {
  TAILSCALE_INSTALLER_URL,
  CONNECT_STEP_IDS,
  validateSshPublicKey,
  filterOutManagedKey,
  buildInstallOpenSshScript,
  buildWriteKeyAndAclScript,
  buildStartSshdScript,
  buildDisconnectScript,
  applyExternalBridgePause,
  computeConnectReadiness,
  isAllowedTailscaleUrl,
  probeConnectStatus,
  runOneClickConnectFlow,
  runDisconnectFlow,
} = require("../src/oneclick-connect");

const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "src");

function synthKey(type = "ssh-ed25519", bytes = 48, comment = "muse@test") {
  const b64 = crypto.randomBytes(bytes).toString("base64");
  return comment ? `${type} ${b64} ${comment}` : `${type} ${b64}`;
}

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

function testValidateSshPublicKey() {
  for (const type of ["ssh-ed25519", "ssh-rsa", "ecdsa-sha2-nistp256"]) {
    const k = synthKey(type, 48, "muse-agent");
    const r = validateSshPublicKey(`  ${k}  `);
    assert.strictEqual(r.ok, true, `${type} synthetic key should validate`);
    assert.strictEqual(r.type, type);
    assert.strictEqual(r.normalized, k);
    assert.strictEqual(r.comment, "muse-agent");
    assert.ok(/^SHA256:[A-Za-z0-9+/]+$/.test(r.fingerprint), `expected SHA256 fingerprint, got ${r.fingerprint}`);
  }

  // Reject empty / blank
  assert.deepStrictEqual(validateSshPublicKey("").ok, false);
  assert.strictEqual(validateSshPublicKey("   ").code, "EMPTY");

  // Reject multiline
  const k1 = synthKey("ssh-ed25519", 36, "a");
  assert.strictEqual(validateSshPublicKey(`${k1}\n${k1}`).code, "MULTILINE");

  // Reject invalid prefix
  assert.strictEqual(validateSshPublicKey(`ssh-dss ${crypto.randomBytes(36).toString("base64")}`).code, "INVALID_TYPE");
  assert.strictEqual(validateSshPublicKey("just-some-random-text").code, "INVALID_TYPE");

  // Reject malformed base64 / short blob / control chars
  assert.strictEqual(validateSshPublicKey("ssh-ed25519 not_valid_base64!!").code, "INVALID_BLOB");
  assert.strictEqual(validateSshPublicKey("ssh-ed25519 AAAA").code, "INVALID_BLOB");
  assert.strictEqual(validateSshPublicKey(`${k1}\x07`).code, "INVALID_CHARS");
}

function testFilterOutManagedKey() {
  const userOtherKey = synthKey("ssh-rsa", 64, "user@laptop");
  const managedKey = synthKey("ssh-ed25519", 48, "muse@sandbox");
  const original = `# keep comment\r\n${userOtherKey}\r\n${managedKey}\r\n`;

  const res = filterOutManagedKey(original, managedKey);
  assert.strictEqual(res.removedCount, 1);
  assert.strictEqual(res.content, `# keep comment\r\n${userOtherKey}\r\n`);

  // Removing again removes 0 and leaves userOtherKey untouched
  const res2 = filterOutManagedKey(res.content, managedKey);
  assert.strictEqual(res2.removedCount, 0);
  assert.strictEqual(res2.content, `# keep comment\r\n${userOtherKey}\r\n`);
}

function testElevatedScriptBuilders() {
  const installPs = buildInstallOpenSshScript("C:\\Temp\\res.json");
  assert.ok(installPs.includes("OpenSSH.Server*"));
  assert.ok(installPs.includes("Add-WindowsCapability"));

  const keyPs = buildWriteKeyAndAclScript("C:\\Temp\\k.pub", "C:\\Temp\\res.json");
  assert.ok(keyPs.includes("UTF8Encoding($false)"), "must write UTF-8 without BOM");
  assert.ok(keyPs.includes("icacls.exe $authFile /reset"));
  assert.ok(keyPs.includes("/inheritance:r"));
  assert.ok(keyPs.includes("*S-1-5-32-544:(F)"), "must grant Administrators SID");
  assert.ok(keyPs.includes("*S-1-5-18:(F)"), "must grant SYSTEM SID");

  const startPs = buildStartSshdScript("C:\\Temp\\res.json");
  assert.ok(startPs.includes("Set-Service -Name 'sshd' -StartupType Automatic"));
  assert.ok(startPs.includes("Start-Service -Name 'sshd'"));
  assert.ok(startPs.includes("OpenSSH-Server-In-TCP"));

  const discPs = buildDisconnectScript("C:\\Temp\\k.pub", "C:\\Temp\\res.json");
  assert.ok(discPs.includes("Stop-Service -Name 'sshd' -Force"));
  assert.ok(discPs.includes("UTF8Encoding($false)"));
  assert.strictEqual(/tailscale/i.test(discPs), false, "disconnect script must NEVER touch or uninstall Tailscale");
}

function makeMockDeps(overrides = {}) {
  const state = {
    tsExe: "",
    tsLoggedIn: false,
    sshdInstalled: false,
    sshdRunning: false,
    port22: false,
    keyWritten: false,
    enteredSsh: false,
    exitedSsh: false,
    calls: [],
  };
  const deps = Object.assign(
    {
      resolveTailscaleExe: async () => { state.calls.push("resolveTailscaleExe"); return state.tsExe; },
      downloadTailscaleInstaller: async () => {
        state.calls.push("downloadTailscaleInstaller");
        return { installerPath: "C:\\Temp\\ts.exe", cleanup: () => {} };
      },
      runTailscaleInstaller: async () => {
        state.calls.push("runTailscaleInstaller");
        state.tsExe = "C:\\Program Files\\Tailscale\\tailscale.exe";
        return { ok: true };
      },
      getTailscaleStatus: async () => {
        state.calls.push("getTailscaleStatus");
        return state.tsLoggedIn
          ? { installed: Boolean(state.tsExe), loggedIn: true, backendState: "Running", deviceName: "my-pc", dnsName: "my-pc.ts.net", tailnetIp: "100.64.0.99" }
          : { installed: Boolean(state.tsExe), loggedIn: false, backendState: "NeedsLogin", deviceName: "my-pc", dnsName: "", tailnetIp: "" };
      },
      triggerTailscaleLogin: async () => {
        state.calls.push("triggerTailscaleLogin");
        state.tsLoggedIn = true;
        return { ok: true, status: { installed: true, loggedIn: true, backendState: "Running", deviceName: "my-pc", dnsName: "my-pc.ts.net", tailnetIp: "100.64.0.99" } };
      },
      querySshdService: async () => {
        state.calls.push("querySshdService");
        return { installed: state.sshdInstalled, running: state.sshdRunning };
      },
      installOpenSshElevated: async () => {
        state.calls.push("installOpenSshElevated");
        state.sshdInstalled = true;
        return { ok: true, skipped: false };
      },
      writeKeyAndAclElevated: async () => {
        state.calls.push("writeKeyAndAclElevated");
        state.keyWritten = true;
        return { ok: true, skipped: false };
      },
      startSshdElevated: async () => {
        state.calls.push("startSshdElevated");
        state.sshdRunning = true;
        state.port22 = true;
        return { ok: true, skipped: false };
      },
      checkPort22Listening: async () => {
        state.calls.push("checkPort22Listening");
        return state.port22;
      },
      probeAuthorizedKeys: () => ({ present: state.keyWritten, accessRestricted: false }),
      disconnectElevated: async () => {
        state.calls.push("disconnectElevated");
        state.keyWritten = false;
        state.sshdRunning = false;
        state.port22 = false;
        return { ok: true, removedCount: 1, sshdStopped: true };
      },
      openExternal: async () => {},
      sshUser: () => "testuser",
    },
    overrides
  );
  return { state, deps };
}

async function testConnectStateMachineAndDisconnect() {
  const pubKey = synthKey("ssh-ed25519", 48, "muse@test");

  // A. Invalid public key fails immediately before touching any step
  const badRes = await runOneClickConnectFlow({ publicKey: "not-a-key", deps: makeMockDeps().deps });
  assert.strictEqual(badRes.ok, false);
  assert.strictEqual(badRes.code, "INVALID_TYPE");
  assert.ok(badRes.steps.every((s) => s.status === "pending"));

  // B. Full 6-step fresh install success
  {
    const { state, deps } = makeMockDeps();
    const events = [];
    const res = await runOneClickConnectFlow({
      publicKey: pubKey,
      deps,
      onProgress: (ev) => events.push(ev),
      enterSshMode: () => { state.enteredSsh = true; },
    });
    assert.strictEqual(res.ok, true);
    assert.strictEqual(state.enteredSsh, true, "must enter SSH mode on completion");
    assert.deepStrictEqual(res.steps.map((s) => s.status), ["done", "done", "done", "done", "done", "done"]);
    assert.strictEqual(res.tailnetIp, "100.64.0.99");
    assert.ok(res.card.includes("100.64.0.99") && res.card.includes("SHA256:"));
    assert.ok(events.length >= 6);

    // Status probe shows ready in SSH mode
    const probed = await probeConnectStatus({ settings: { accessMode: "ssh", bridgePaused: true, sshManagedKey: pubKey }, deps });
    assert.strictEqual(probed.readiness, "ready");
    assert.strictEqual(probed.accessMode, "ssh");

    // Disconnect restores Host mode and drops readiness
    const disc = await runDisconnectFlow({
      managedKey: pubKey,
      deps,
      exitSshMode: () => { state.exitedSsh = true; },
    });
    assert.strictEqual(disc.ok, true);
    assert.strictEqual(state.exitedSsh, true);
    assert.strictEqual(state.keyWritten, false);
    assert.strictEqual(state.sshdRunning, false);
    const probedAfter = await probeConnectStatus({ settings: { accessMode: "host", bridgePaused: false, sshManagedKey: "" }, deps });
    assert.strictEqual(probedAfter.readiness, "partial"); // Tailscale stayed installed & logged in
    assert.ok(probedAfter.missing.includes("sshd") && probedAfter.missing.includes("authorizedKey"));
  }

  // C. Skip already-installed Tailscale, already-logged-in Tailscale, and already-installed OpenSSH
  {
    const { state, deps } = makeMockDeps();
    state.tsExe = "C:\\Program Files\\Tailscale\\tailscale.exe";
    state.tsLoggedIn = true;
    state.sshdInstalled = true;
    const res = await runOneClickConnectFlow({
      publicKey: pubKey,
      deps,
      enterSshMode: () => { state.enteredSsh = true; },
    });
    assert.strictEqual(res.ok, true);
    assert.deepStrictEqual(res.steps.map((s) => s.status), ["skipped", "skipped", "skipped", "done", "done", "done"]);
    assert.strictEqual(state.calls.includes("downloadTailscaleInstaller"), false);
    assert.strictEqual(state.calls.includes("triggerTailscaleLogin"), false);
    assert.strictEqual(state.calls.includes("installOpenSshElevated"), false);
  }

  // D. Failure at step 3 stops immediately; steps 4-6 stay pending & SSH mode NOT entered
  {
    const { state, deps } = makeMockDeps({
      installOpenSshElevated: async () => ({ ok: false, code: "UAC_CANCELLED", detail: "cancelled" }),
    });
    const res = await runOneClickConnectFlow({
      publicKey: pubKey,
      deps,
      enterSshMode: () => { state.enteredSsh = true; },
    });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.failedStep, CONNECT_STEP_IDS[2]);
    assert.strictEqual(res.code, "UAC_CANCELLED");
    assert.strictEqual(res.steps[2].status, "failed");
    assert.strictEqual(res.steps[3].status, "pending");
    assert.strictEqual(res.steps[4].status, "pending");
    assert.strictEqual(res.steps[5].status, "pending");
    assert.strictEqual(state.enteredSsh, false, "must NOT enter SSH mode on failure");
  }

  // E. Failure at step 5 when port 22 is not listening stops cleanly
  {
    const { state, deps } = makeMockDeps({
      startSshdElevated: async () => ({ ok: true }),
      checkPort22Listening: async () => false,
    });
    const res = await runOneClickConnectFlow({
      publicKey: pubKey,
      deps,
      enterSshMode: () => { state.enteredSsh = true; },
    });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.failedStep, CONNECT_STEP_IDS[4]);
    assert.strictEqual(res.code, "PORT_22_NOT_LISTENING");
    assert.strictEqual(res.steps[5].status, "pending");
    assert.strictEqual(state.enteredSsh, false);
  }

  // F. Partial readiness check
  assert.deepStrictEqual(
    computeConnectReadiness({ tailscaleInstalled: false, tailscaleLoggedIn: false, sshdRunning: false, authorizedKeyPresent: false }),
    { state: "unconnected", missing: ["tailscaleInstall", "tailscaleLogin", "sshd", "authorizedKey"] }
  );
  assert.deepStrictEqual(
    computeConnectReadiness({ tailscaleInstalled: true, tailscaleLoggedIn: true, sshdRunning: false, authorizedKeyPresent: true }),
    { state: "partial", missing: ["sshd"] }
  );
}

function testModeExclusivityTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-mode-"));
  try {
    const extTok = "ext_" + crypto.randomBytes(16).toString("hex");
    writeFileAtomic(path.join(dir, "token.slot-a"), extTok);
    writeFileAtomic(path.join(dir, "token.head"), "a");
    const settings = { bridgePaused: false, bridgePausedPrevHead: "", accessMode: "host" };
    const authz = { version: 2 };

    // Enter SSH mode -> closes external bridge
    applyExternalBridgePause({ userDataDir: dir, settings, authz, wantPaused: true, writeFileAtomic });
    assert.strictEqual(settings.bridgePaused, true);
    assert.strictEqual(settings.bridgePausedPrevHead, "a");
    assert.strictEqual(authz.paused, true);
    assert.strictEqual(fs.readFileSync(path.join(dir, "token.head"), "utf8").trim(), "b");
    const localTok = fs.readFileSync(path.join(dir, "token.slot-b"), "utf8").trim();
    assert.notStrictEqual(localTok, extTok);
    assert.strictEqual(fs.readFileSync(path.join(dir, "token.slot-a"), "utf8").trim(), extTok);

    // Exit SSH mode -> restores original external bridge token slot
    applyExternalBridgePause({ userDataDir: dir, settings, authz, wantPaused: false, writeFileAtomic });
    assert.strictEqual(settings.bridgePaused, false);
    assert.strictEqual(settings.bridgePausedPrevHead, "");
    assert.strictEqual(Object.prototype.hasOwnProperty.call(authz, "paused"), false);
    assert.strictEqual(fs.readFileSync(path.join(dir, "token.head"), "utf8").trim(), "a");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function testModeExclusivityLiveHost() {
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
    console.log("MuseHost not running; skipping live mode-exclusivity HTTP test.");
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
    const extTok = fs.readFileSync(origSlotPath, "utf8").trim();

    const parsedAuthz = JSON.parse(origAuthzBuf.toString("utf8").replace(/^\uFEFF/, ""));
    const settingsSim = { bridgePaused: false, bridgePausedPrevHead: "" };

    // Simulate entering SSH mode -> external Muse endpoints reject external token; local app token still works
    applyExternalBridgePause({ userDataDir, settings: settingsSim, authz: parsedAuthz, wantPaused: true, writeFileAtomic });
    writeFileAtomic(authzFile, JSON.stringify(parsedAuthz, null, 2));
    await sleep(120);

    const newHead = fs.readFileSync(headFile, "utf8").trim();
    const localTok = fs.readFileSync(path.join(userDataDir, `token.slot-${newHead}`), "utf8").trim();

    for (const ep of ["/v1/roots", "/v1/list?root=x", "/v1/read?root=x&path=y", "/v1/search?q=a", "/v1/stat?root=x&path=y", "/v2/authz"]) {
      const blocked = await httpGetJson(ep, extTok);
      assert.strictEqual(blocked.status, 401, `expected 401 on ${ep} for external token in SSH mode, got ${blocked.status}`);
    }
    const localAllowed = await httpGetJson("/v1/roots", localTok);
    assert.strictEqual(localAllowed.status, 200, "local app Files tab must still access /v1/roots in SSH mode");
    const pingAlive = await httpGetJson("/v1/ping", "");
    assert.strictEqual(pingAlive.status, 200, "host process remains alive for app self-use");

    // Simulate disconnecting SSH -> external bridge resumes
    applyExternalBridgePause({ userDataDir, settings: settingsSim, authz: parsedAuthz, wantPaused: false, writeFileAtomic });
    writeFileAtomic(authzFile, JSON.stringify(parsedAuthz, null, 2));
    await sleep(120);

    const resumed = await httpGetJson("/v1/roots", extTok);
    assert.strictEqual(resumed.status, 200, "external bridge token must work again after disconnect");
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

function testSecurityAndUiWiring() {
  // 1. No real public keys hardcoded in src/
  const keyBlobRe = /\b(?:ssh-ed25519|ssh-rsa|ecdsa-sha2-[a-z0-9-]+)\s+AAAA[0-9A-Za-z+/]{20,}/;
  for (const name of fs.readdirSync(SRC)) {
    const full = path.join(SRC, name);
    if (!fs.statSync(full).isFile()) continue;
    const content = fs.readFileSync(full, "utf8");
    assert.strictEqual(keyBlobRe.test(content), false, `real/literal SSH key blob must not exist in src/${name}`);
  }

  // 2. Network surface strictly limited to official Tailscale HTTPS download URL
  assert.strictEqual(TAILSCALE_INSTALLER_URL, "https://pkgs.tailscale.com/stable/tailscale-setup-latest.exe");
  assert.strictEqual(isAllowedTailscaleUrl(TAILSCALE_INSTALLER_URL), true);
  assert.strictEqual(isAllowedTailscaleUrl("http://pkgs.tailscale.com/stable/tailscale-setup-latest.exe"), false);
  assert.strictEqual(isAllowedTailscaleUrl("https://evil.example.com/tailscale.exe"), false);
  const modSrc = fs.readFileSync(path.join(SRC, "oneclick-connect.js"), "utf8");
  assert.strictEqual(modSrc.includes("fetch("), false);
  assert.strictEqual(modSrc.includes("http://"), false);

  // 3. Shell UI & Main process wiring
  const shell = fs.readFileSync(path.join(SRC, "shell.html"), "utf8");
  for (const id of [
    "connect-section",
    "connect-mode-badge",
    "connect-status-dot",
    "connect-status-text",
    "connect-checks",
    "connect-pubkey",
    "connect-safety-notice",
    "connect-start-btn",
    "connect-disconnect-btn",
    "connect-steps",
    "connect-card-box",
    "connect-copy-card",
    "set-bridge-ssh-note",
  ]) {
    assert.ok(shell.includes(`id="${id}"`), `shell.html missing #${id}`);
  }
  assert.strictEqual(/type=["']password["']/i.test(shell), false, "no password inputs allowed");
  assert.strictEqual(shell.includes("fetch("), false, "shell.html must not send network requests");

  const mainJs = fs.readFileSync(path.join(SRC, "main.js"), "utf8");
  for (const needle of [
    "connect:status",
    "connect:save-key",
    "connect:start",
    "connect:disconnect",
    "connect:copy-card",
    "connect.errBridgeLockedBySsh",
  ]) {
    assert.ok(mainJs.includes(needle), `main.js missing ${needle}`);
  }

  // 4. Required safety & mode wording present in locales
  assert.ok(L.DICT.zh["connect.safetyNotice"].includes("持有对应私钥的人能登录这台电脑"));
  assert.ok(L.DICT.zh["connect.safetyNotice"].includes("安装 Tailscale"));
  assert.ok(L.DICT.zh["connect.safetyNotice"].includes("开启 SSH 远程登录服务"));
  assert.ok(L.DICT.zh["connect.modeSsh"].includes("当前经 SSH 接入，宿主文件桥已关闭"));
}

(async () => {
  testValidateSshPublicKey();
  testFilterOutManagedKey();
  testElevatedScriptBuilders();
  await testConnectStateMachineAndDisconnect();
  testModeExclusivityTempDir();
  await testModeExclusivityLiveHost();
  testSecurityAndUiWiring();
  console.log("ONECLICK CONNECT TESTS PASSED");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
