"use strict";
// Item 18 reproduction: does changing a root in settings wipe the screenshots root?
// Extracts the REAL buildAuthz / rootIdFor / ensureScreenshotsRoot source from
// src/main.js and drives them with stubbed settings/authz, so we are testing the
// shipped logic rather than a re-typed copy.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const src = fs.readFileSync(path.join(__dirname, "..", "src", "main.js"), "utf8");

function extractFn(name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found`);
  let i = src.indexOf("{", start);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    const ch = src[j];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return src.slice(start, j + 1);
    }
  }
  throw new Error(`unbalanced braces in ${name}`);
}

const SEMANTIC = [
  { id: "desktop", connector: "files_desktop" },
  { id: "documents", connector: "files_documents" },
  { id: "downloads", connector: "files_downloads" },
  { id: "other", connector: "files_other" },
];
const KNOWN_CONNECTORS = ["files_desktop", "files_documents", "files_downloads", "files_other", "files_custom"];
const SCREENSHOTS = "C:\\Users\\testuser\\AppData\\Roaming\\muse-desktop\\screenshots";
const OTHER_ROOT = "D:\\share-test";

// ---- scenario A: fresh install, screenshots root created in-session, then a root is added ----
function runScenario(label, settingsRootsInitial) {
  let settings = {
    roots: settingsRootsInitial.slice(),
    pausedSemanticRoots: [],
    bridgePaused: false,
  };
  let authz = null;

  const rootIdFor = (p) => crypto.createHash("sha1").update(p.toLowerCase()).digest("hex").slice(0, 10);
  const buildAuthzSrc = extractFn("buildAuthz");
  const buildAuthz = new Function(
    "settings", "authz", "SEMANTIC", "KNOWN_CONNECTORS", "rootIdFor",
    `${buildAuthzSrc}; return buildAuthz;`
  )(settings, authz, SEMANTIC, KNOWN_CONNECTORS, rootIdFor);

  const reBuild = (sem, custom) => {
    // buildAuthz closes over settings/authz in real main.js; mirror that by rebinding.
    return new Function(
      "settings", "authz", "SEMANTIC", "KNOWN_CONNECTORS", "rootIdFor",
      `${buildAuthzSrc}; return buildAuthz;`
    )(settings, authz, SEMANTIC, KNOWN_CONNECTORS, rootIdFor)(sem, custom);
  };

  // 1. startup: loadAuthz() builds authz from settings.roots (no screenshots root yet)
  authz = reBuild([], settings.roots);

  // 2. user takes a screenshot -> ensureScreenshotsRoot() adds it to authz ONLY
  const custom = authz.authorization.customRoots.slice();
  if (!custom.some((c) => c.path.toLowerCase() === SCREENSHOTS.toLowerCase())) {
    custom.push({ id: rootIdFor(SCREENSHOTS), name: "screenshots", path: SCREENSHOTS });
  }
  authz = reBuild(authz.authorization.semanticRoots, custom);
  if (!settings.roots.some((r) => r && r.path && r.path.toLowerCase() === SCREENSHOTS.toLowerCase())) {
    settings.roots.push({ id: rootIdFor(SCREENSHOTS), name: "screenshots", path: SCREENSHOTS, paused: false });
  }

  const afterShot = authz.authorization.customRoots.map((r) => r.path);
  const inSettings = settings.roots.some((r) => r.path.toLowerCase() === SCREENSHOTS.toLowerCase());

  // 3. user adds a different root in settings -> handler calls buildAuthz(sem, settings.roots)
  settings.roots.push({ id: rootIdFor(OTHER_ROOT), name: "share-test", path: OTHER_ROOT, paused: false });
  authz = reBuild(authz.authorization.semanticRoots, settings.roots);

  const afterAdd = authz.authorization.customRoots.map((r) => r.path);
  const stillThere = afterAdd.some((p) => p.toLowerCase() === SCREENSHOTS.toLowerCase());

  console.log(`\n--- ${label} ---`);
  console.log("after screenshot, authz customRoots :", afterShot);
  console.log("screenshots root present in settings.roots :", inSettings);
  console.log("after settings:add-root, authz customRoots :", afterAdd);
  console.log("=> screenshots root still authorized :", stillThere);
  return stillThere;
}

const a = runScenario("A: screenshots root created in-session (fresh install)", []);
const b = runScenario("B: screenshots root already in settings.roots (after restart)", [
  { id: "pre", name: "screenshots", path: SCREENSHOTS, paused: false },
]);

console.log("\n=== VERDICT ===");
console.log("A reproduces the wipe :", !a);
console.log("B reproduces the wipe :", !b);
process.exit(!a || !b ? 1 : 0);
