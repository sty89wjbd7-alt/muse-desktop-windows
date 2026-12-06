"use strict";
/*
 * Muse Desktop file bridge.
 *
 * A tiny read-only HTTP server that lets the owner's Muse reach selected
 * folders on this PC over the tailnet. Design rules:
 *  - Bearer-token auth on every route except /v1/ping's `ok` flag is wrong:
 *    ping also requires the token. Nothing is served unauthenticated.
 *  - Only folders the user explicitly shared ("roots") are visible.
 *  - Paths are resolved with realpath and must stay inside their root;
 *    symlink escapes and ".." traversal are rejected.
 *  - Read-only: there is no write/delete route at all.
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const MAX_READ_BYTES = 2 * 1024 * 1024; // 2 MiB per read

function rootId(rootPath) {
  return crypto.createHash("sha256").update(rootPath).digest("hex").slice(0, 10);
}

function timingSafeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function resolveInside(root, rel) {
  const cleanRel = String(rel || "").replace(/^[/\\]+/, "");
  const joined = path.join(root, cleanRel);
  const realRoot = fs.realpathSync(root);
  const realTarget = fs.realpathSync(joined); // throws if missing
  if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
    const err = new Error("path escapes shared root");
    err.code = "ESCAPE";
    throw err;
  }
  return realTarget;
}

function createBridge({ getToken, getRoots, version }) {
  const server = http.createServer((req, res) => {
    try {
      const url = new URL(req.url, "http://127.0.0.1");
      const auth = req.headers["authorization"] || "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      if (!timingSafeEqual(token, getToken())) {
        return json(res, 401, { ok: false, error: "unauthorized" });
      }
      const roots = getRoots().map((p) => ({ id: rootId(p), name: path.basename(p) || p, path: p }));
      const findRoot = (id) => roots.find((r) => r.id === id);

      if (url.pathname === "/v1/ping") {
        return json(res, 200, { ok: true, app: "muse-desktop", version: version || "0.0.0" });
      }
      if (url.pathname === "/v1/roots") {
        return json(res, 200, { ok: true, roots: roots.map(({ id, name }) => ({ id, name })) });
      }
      if (url.pathname === "/v1/list" || url.pathname === "/v1/stat" || url.pathname === "/v1/read") {
        const root = findRoot(url.searchParams.get("root") || "");
        if (!root) return json(res, 404, { ok: false, error: "unknown root" });
        let target;
        try {
          target = resolveInside(root.path, url.searchParams.get("path") || "");
        } catch (e) {
          const status = e.code === "ESCAPE" ? 403 : 404;
          return json(res, status, { ok: false, error: e.code === "ESCAPE" ? "path escapes shared root" : "not found" });
        }
        const st = fs.statSync(target);
        if (url.pathname === "/v1/stat") {
          return json(res, 200, {
            ok: true,
            stat: { isDir: st.isDirectory(), isFile: st.isFile(), size: st.size, mtime: st.mtime.toISOString() },
          });
        }
        if (url.pathname === "/v1/list") {
          if (!st.isDirectory()) return json(res, 400, { ok: false, error: "not a directory" });
          const entries = fs.readdirSync(target, { withFileTypes: true }).map((d) => {
            let size = null;
            let mtime = null;
            try {
              const s = fs.statSync(path.join(target, d.name));
              size = s.size;
              mtime = s.mtime.toISOString();
            } catch (_) {}
            return { name: d.name, type: d.isDirectory() ? "dir" : "file", size, mtime };
          });
          entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1));
          return json(res, 200, { ok: true, entries });
        }
        // /v1/read
        if (!st.isFile()) return json(res, 400, { ok: false, error: "not a file" });
        if (st.size > MAX_READ_BYTES) {
          return json(res, 413, { ok: false, error: "file too large for one read", size: st.size, maxBytes: MAX_READ_BYTES });
        }
        const buf = fs.readFileSync(target);
        const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
        const asBase64 = url.searchParams.get("encoding") === "base64";
        const looksText = !buf.includes(0);
        if (asBase64 || !looksText) {
          return json(res, 200, { ok: true, encoding: "base64", sha256, size: buf.length, content: buf.toString("base64") });
        }
        return json(res, 200, { ok: true, encoding: "utf8", sha256, size: buf.length, content: buf.toString("utf8") });
      }
      return json(res, 404, { ok: false, error: "unknown route" });
    } catch (e) {
      return json(res, 500, { ok: false, error: String((e && e.message) || e) });
    }
  });
  return server;
}

module.exports = { createBridge, rootId, MAX_READ_BYTES };
