#!/usr/bin/env python3
"""Muse-side client for the Muse Desktop file bridge (read-only).

The sandbox VM has no direct route to the tailnet: traffic to the PC goes
through the runtime proxy's Tailscale tunnel (HTTP CONNECT on port 3130),
the same path tsproxy.py uses for SSH. This client builds that tunnel with
http.client.set_tunnel. Set MUSE_BRIDGE_DIRECT=1 to connect directly.

Usage:
  python3 bridge_client.py ping
  python3 bridge_client.py roots
  python3 bridge_client.py list <root_id> [rel/path]
  python3 bridge_client.py read <root_id> <rel/path>
  python3 bridge_client.py stat <root_id> <rel/path>

Token: env MUSE_BRIDGE_TOKEN, else ~/.muse-bridge/token.
URL:   env MUSE_BRIDGE_URL, else http://127.0.0.1:47653.
"""
import base64
import http.client
import json
import os
import sys
import urllib.parse


def _token():
    t = os.environ.get("MUSE_BRIDGE_TOKEN")
    if t:
        return t.strip()
    with open(os.path.expanduser("~/.muse-bridge/token"), encoding="utf-8") as f:
        return f.read().strip()


def _connect(host, port, timeout=20):
    if os.environ.get("MUSE_BRIDGE_DIRECT"):
        return http.client.HTTPConnection(host, port, timeout=timeout)
    proxy = urllib.parse.urlparse(os.environ.get("HTTPS_PROXY", ""))
    tunnel_headers = {}
    if proxy.username:
        cred = base64.b64encode(f"{proxy.username}:{proxy.password}".encode()).decode()
        tunnel_headers["Proxy-Authorization"] = f"Basic {cred}"
    conn = http.client.HTTPConnection(proxy.hostname, 3130, timeout=timeout)
    conn.set_tunnel(host, port, headers=tunnel_headers)
    return conn


def call(path, params=None):
    base = urllib.parse.urlparse(os.environ.get("MUSE_BRIDGE_URL", "http://127.0.0.1:47653"))
    url = path
    if params:
        url += "?" + urllib.parse.urlencode(params)
    conn = _connect(base.hostname, base.port or 80)
    try:
        conn.request("GET", url, headers={"Authorization": f"Bearer {_token()}"})
        resp = conn.getresponse()
        body = resp.read().decode("utf-8")
        if resp.status != 200:
            raise RuntimeError(f"bridge HTTP {resp.status}: {body}")
        return json.loads(body)
    finally:
        conn.close()


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else "ping"
    if cmd == "ping":
        out = call("/v1/ping")
    elif cmd == "roots":
        out = call("/v1/roots")
    elif cmd == "list":
        out = call("/v1/list", {"root": sys.argv[2], "path": sys.argv[3] if len(sys.argv) > 3 else ""})
    elif cmd == "authz":
        out = call("/v2/authz")
    elif cmd == "read":
        out = call("/v1/read", {"root": sys.argv[2], "path": sys.argv[3]})
        if out.get("ok") and out.get("encoding") == "utf8":
            sys.stdout.write(out["content"])
            return
    elif cmd == "stat":
        out = call("/v1/stat", {"root": sys.argv[2], "path": sys.argv[3]})
    else:
        print(f"unknown command: {cmd}", file=sys.stderr)
        sys.exit(2)
    print(json.dumps(out, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
