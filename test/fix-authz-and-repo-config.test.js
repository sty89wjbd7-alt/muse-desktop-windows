"use strict";
// Regression tests for:
// 1. Settings semantic checkboxes staying synced with authz.json (effectiveAuthorization + pausedRoots)
// 2. Single-source repoUrl configuration (zero hardcoded private repository URL)
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { DEFAULT_REPO_URL, isSafeHttpUrl, loadBuildConfig, resolveRepoUrl } = require("../src/app-config");
const { computeSemanticCheckboxStates } = require("../src/toolbar-chips");
const { normalizeQuickLinks } = require("../src/window-state");

const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "src");

function testSemanticCheckboxStates() {
  // Real-world case from checklist: documents authorized, other paused, desktop/downloads absent
  const doc = {
    version: 2,
    effectiveAuthorization: { semanticRoots: ["documents"] },
    authorization: { semanticRoots: ["documents"] },
    pausedRoots: ["sem-other", "174f2b6289"],
  };
  const states = computeSemanticCheckboxStates(doc);
  assert.deepStrictEqual(states, {
    desktop: { checked: false, paused: false },
    documents: { checked: true, paused: false },
    downloads: { checked: false, paused: false },
    other: { checked: false, paused: true },
  });

  // Conflict guard: even if effectiveAuthorization mistakenly includes a paused sem-* root, paused wins
  const conflict = computeSemanticCheckboxStates({
    effectiveAuthorization: { semanticRoots: ["desktop", "documents"] },
    pausedRoots: ["sem-desktop"],
  });
  assert.deepStrictEqual(conflict.desktop, { checked: false, paused: true });
  assert.deepStrictEqual(conflict.documents, { checked: true, paused: false });

  // Null/empty guard
  const empty = computeSemanticCheckboxStates(null);
  assert.deepStrictEqual(empty.documents, { checked: false, paused: false });

  // Live %APPDATA%\muse-desktop\authz.json read-only consistency smoke test
  if (process.env.APPDATA) {
    const authzPath = path.join(process.env.APPDATA, "muse-desktop", "authz.json");
    if (fs.existsSync(authzPath)) {
      const live = JSON.parse(fs.readFileSync(authzPath, "utf8").replace(/^\uFEFF/, ""));
      const liveStates = computeSemanticCheckboxStates(live);
      const effSem = new Set((live.effectiveAuthorization && live.effectiveAuthorization.semanticRoots) || []);
      for (const short of ["desktop", "documents", "downloads", "other"]) {
        if (liveStates[short].paused) {
          assert.strictEqual(liveStates[short].checked, false);
        } else {
          assert.strictEqual(liveStates[short].checked, effSem.has(short));
        }
      }
    }
  }
}

function testRepoUrlSingleConfigAndQuickLinks() {
  assert.strictEqual(DEFAULT_REPO_URL, "");
  assert.strictEqual(isSafeHttpUrl("https://github.com/org/muse-desktop"), true);
  assert.strictEqual(isSafeHttpUrl("javascript:alert(1)"), false);
  assert.strictEqual(isSafeHttpUrl(""), false);

  // Unconfigured default hides GitHub quick link (only Desktop remains)
  assert.strictEqual(resolveRepoUrl({ settings: {}, buildConfig: {}, env: {} }), "");
  const linksUnconfigured = normalizeQuickLinks(null, "C:\\Users\\testuser\\Desktop", "桌面", "");
  assert.deepStrictEqual(linksUnconfigured, [
    { label: "桌面", type: "folder", target: "C:\\Users\\testuser\\Desktop" },
  ]);

  // Priority: settings.repoUrl > env.MUSE_REPO_URL > buildConfig.repoUrl
  assert.strictEqual(
    resolveRepoUrl({
      settings: { repoUrl: "https://example.com/settings" },
      env: { MUSE_REPO_URL: "https://example.com/env" },
      buildConfig: { repoUrl: "https://example.com/build" },
    }),
    "https://example.com/settings"
  );
  assert.strictEqual(
    resolveRepoUrl({
      settings: { repoUrl: "javascript:bad" },
      env: { MUSE_REPO_URL: "https://example.com/env" },
      buildConfig: { repoUrl: "https://example.com/build" },
    }),
    "https://example.com/env"
  );
  assert.strictEqual(
    resolveRepoUrl({
      settings: {},
      env: {},
      buildConfig: { repoUrl: "https://example.com/public-muse" },
    }),
    "https://example.com/public-muse"
  );

  // Configured buildConfig loads cleanly from disk
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-cfg-"));
  try {
    const cfgPath = path.join(tmpDir, "build-config.json");
    assert.deepStrictEqual(loadBuildConfig(cfgPath), {});
    fs.writeFileSync(cfgPath, JSON.stringify({ repoUrl: "https://example.com/public-repo" }), "utf8");
    const cfg = loadBuildConfig(cfgPath);
    const resolved = resolveRepoUrl({ settings: {}, env: {}, buildConfig: cfg });
    assert.strictEqual(resolved, "https://example.com/public-repo");
    const linksConfigured = normalizeQuickLinks(null, "C:\\Users\\testuser\\Desktop", "Desktop", resolved);
    assert.strictEqual(linksConfigured.length, 2);
    assert.strictEqual(linksConfigured[1].label, "GitHub");
    assert.strictEqual(linksConfigured[1].target, "https://example.com/public-repo");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function testNoPrivateRepoUrlAndStaticWiring() {
  // Zero hardcoded private repo owner/url in any tracked src/ file
  for (const name of fs.readdirSync(SRC)) {
    if (name === "build-config.json") continue;
    const full = path.join(SRC, name);
    if (!fs.statSync(full).isFile()) continue;
    const text = fs.readFileSync(full, "utf8");
    assert.strictEqual(text.includes("sty89wjbd7-alt"), false, `private repo slug must not exist in src/${name}`);
  }

  const mainJs = fs.readFileSync(path.join(SRC, "main.js"), "utf8");
  for (const needle of [
    "function reloadAuthzFromDisk()",
    "function currentRepoUrl()",
    "resolveRepoUrl",
    "computeSemanticCheckboxStates",
    "authzUpdated: true",
  ]) {
    assert.ok(mainJs.includes(needle), `main.js missing ${needle}`);
  }

  const shellHtml = fs.readFileSync(path.join(SRC, "shell.html"), "utf8");
  assert.strictEqual(shellHtml.includes('id="tb-github"'), false, "static #tb-github button must not be hardcoded in HTML");
  assert.ok(shellHtml.includes("computeSemanticCheckboxStates"), "shell.html must compute semantic checkboxes via shared helper");
  assert.ok(shellHtml.includes("api.setSemantic({ id: el.value, enabled: !!el.checked })"), "shell.html must perform atomic single-root setSemantic");
  assert.ok(shellHtml.includes("data-sem-paused="), "shell.html must expose paused suffix indicator next to semantic checkboxes");

  const gi = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8");
  assert.ok(gi.split(/\r?\n/).some((l) => l.trim() === "src/build-config.json"), ".gitignore must ignore src/build-config.json");
}

testSemanticCheckboxStates();
testRepoUrlSingleConfigAndQuickLinks();
testNoPrivateRepoUrlAndStaticWiring();
console.log("FIX AUTHZ AND REPO CONFIG TESTS PASSED");
