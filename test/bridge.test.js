"use strict";
// Standalone bridge smoke test: node test/bridge.test.js
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");
const { createBridge } = require("../src/bridge");

async function main() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "muse-bridge-test-"));
  const root = path.join(base, "shared");
  fs.mkdirSync(path.join(root, "sub"), { recursive: true });
  fs.writeFileSync(path.join(root, "hello.txt"), "hello muse\n");
  fs.writeFileSync(path.join(root, "sub", "note.md"), "# note\n");
  fs.writeFileSync(path.join(base, "secret.txt"), "must never leak");
  let hasSymlink = false;
  try {
    fs.symlinkSync(path.join(base, "secret.txt"), path.join(root, "escape-link"));
    hasSymlink = true;
  } catch (_) {}

  const server = createBridge({
    getToken: () => "test-token",
    getRoots: () => [root],
    version: "test",
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const call = async (p, token) => {
    const res = await fetch(`http://127.0.0.1:${port}${p}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    return { status: res.status, body: await res.json() };
  };

  let r = await call("/v1/ping");
  assert.strictEqual(r.status, 401, "ping without token must be 401");
  r = await call("/v1/ping", "wrong");
  assert.strictEqual(r.status, 401, "ping with wrong token must be 401");
  r = await call("/v1/ping", "test-token");
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.ok, true);

  r = await call("/v1/roots", "test-token");
  assert.strictEqual(r.body.roots.length, 1);
  const rootId = r.body.roots[0].id;

  r = await call(`/v1/list?root=${rootId}&path=`, "test-token");
  const names = r.body.entries.map((e) => e.name);
  assert.ok(names.includes("hello.txt") && names.includes("sub"), "list shows entries");

  r = await call(`/v1/read?root=${rootId}&path=${encodeURIComponent("sub/note.md")}`, "test-token");
  assert.strictEqual(r.body.content, "# note\n");
  assert.ok(r.body.sha256 && r.body.sha256.length === 64, "sha256 present");

  r = await call(`/v1/read?root=${rootId}&path=${encodeURIComponent("../secret.txt")}`, "test-token");
  assert.ok(r.status === 403 || r.status === 404, `traversal blocked, got ${r.status}`);
  assert.ok(!JSON.stringify(r.body).includes("must never leak"), "secret never served");

  if (hasSymlink) {
    r = await call(`/v1/read?root=${rootId}&path=${encodeURIComponent("escape-link")}`, "test-token");
    assert.ok(r.status === 403, `symlink escape blocked, got ${r.status}`);
  }

  r = await call(`/v1/read?root=${rootId}&path=${encodeURIComponent("nope.txt")}`, "test-token");
  assert.strictEqual(r.status, 404);

  server.close();
  fs.rmSync(base, { recursive: true, force: true });
  console.log("BRIDGE TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
