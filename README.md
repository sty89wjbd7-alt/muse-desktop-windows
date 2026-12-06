<div align="center">

# Muse Desktop

**An unofficial Windows desktop companion for Muse (`muse.ai`) — sidecar workspace, HDR screen capture & annotation, read-only local file bridge, and One-Click Tailscale + OpenSSH setup.**

**English** | [简体中文](README.zh-CN.md) | [日本語](README.ja.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](#requirements)
[![Version](https://img.shields.io/badge/Version-0.16.1-d97757.svg)](CHANGELOG.md)

</div>

---

> **Disclaimer:** Muse Desktop is an independent, community-built Windows desktop wrapper and local companion. It embeds the official `muse.ai` web interface in an isolated browser view without modifying site APIs or capturing credentials, and is not affiliated with or endorsed by Muse.

## Overview

Muse Desktop pairs an embedded `muse.ai` chat window with a theme-synced, collapsible side panel and a standalone local Go host (`MuseHost`), giving your AI assistant safe access to local context on Windows:

- **Embedded Chat + Quick Chat**: Embeds `muse.ai` with persistent login (`persist:muse`), tray residency, global Quick Chat hotkey (`Ctrl+Alt+M`), and dynamic accent/dark-mode color syncing (`theme-probe`).
- **Two Mutually Exclusive Access Modes**:
  - **Host Mode (Default)**: A read-only HTTP bridge listening on `0.0.0.0:47653` (all network interfaces; reachable on the local LAN and tailnet), protected by rotating Bearer token auth, explicit folder allowlists, symlink/traversal checks, and a built-in sensitive path denylist.
  - **SSH Mode (One-Click Connect Muse)**: Guided 6-step setup in **Settings** (Tailscale install/browser sign-in, Windows `OpenSSH.Server`, ACL-hardened public key deployment, `sshd` startup, and local connection card). Automatically closes the external file bridge while SSH is active and restores it on disconnect.
- **Native HDR Screenshot & Annotation**: Rust-based native capture utility (`muse-capture`) with HDR sRGB tone correction, interactive annotation overlay (box, arrow, pen, mosaic blur), pin-on-top viewer, and configurable auto-cleanup.
- **Collapsible Side Panel**:
  - **Home**: Markdown-driven task & decision checklist (`panel.md`) with one-click chat prompt dispatch, plus local host & bridge pause controls.
  - **Quota Radar**: Visual account quota dashboard backed by `radar.json` with low/full desktop notifications.
  - **Files**: Browse and preview authorized folders locally (text, code, and PNG/JPG/WebP image preview).
  - **Repos / Skills / Credentials**: Structured local inventory views (`repos.json`, `skills.json`, and safe status-only `credentials.json`).
  - **Log**: Real-time audit trail of host reads from `invocations.jsonl`.
  - **Settings**: One-Click Connect Muse, folder permissions, hotkeys, capture retention, and language settings.
- **Centered Bottom Toolbar**: Capture, Latest Shot, Quick Commands drawer (`commands.json`), one-shot Send Clipboard (`Ctrl+Alt+Q`), quick links, an **Authorized Folders** popover (`#tb-authz`), host & 3-state **Tailscale** status indicators, theme picker, and version rollback manager.
- **Trilingual UI (`zh` / `en` / `ja`)**: Instant live UI switching with automatic system locale detection (`auto`).

## Screenshots

**Home** — Markdown checklist panel (`panel.md`) with local host status:

![Home panel](docs/screenshots/home-panel.png)

**Quota Radar** — account quota dashboard:

![Quota radar](docs/screenshots/quota-radar.png)

**Repos** — local repository inventory:

![Repos](docs/screenshots/repos.png)

**Skills** — installed skills inventory:

![Skills](docs/screenshots/skills.png)

## Architecture

```text
+-------------------------------------------------------------------+
| Electron Shell (src/main.js + src/shell.html)                     |
|  +---------------------------+  +------------------------------+  |
|  | Embedded muse.ai View     |  | Side Panel (300-680px)       |  |
|  | (isolated WebContentsView)|  | Home / Radar / Files / Repos |  |
|  |                           |  | Skills / Creds / Log / Set   |  |
|  +---------------------------+  +------------------------------+  |
|  Centered Bottom Toolbar (Capture | Commands | Authz | Host & TS) |
+------------------------------------+------------------------------+
                                     | Local IPC + A/B Slot Token
                                     v
+-------------------------------------------------------------------+
| MuseHost (native/host/main.go, port 47653)                        |
| - Read-only HTTP API: /v1/roots, /v1/list, /v1/read, /v1/search   |
| - Strict realpath root confinement + sensitive file denylist      |
| - Rotating invocations.jsonl audit log (5 MiB, 3 archives)        |
+-------------------------------------------------------------------+
```

## Quick Start

### Requirements

- **Windows 10 / 11 (x64)**
- **Node.js** 18+ (for running & packaging the Electron app and running tests)
- **Go** 1.22+ (optional, only if rebuilding `native/host`)
- **Rust / Cargo** (optional, only if rebuilding `native/muse-capture`)

### Development

```powershell
git clone <your-repo-url>
cd muse-desktop
npm install
npm test      # Runs all 13 verification suites (pure Node, no Electron build needed)
npm start     # Launches Muse Desktop locally via Electron
```

### Build

```powershell
# Optional: rebuild native HDR screenshot helper (Windows)
npm run build:capture

# Optional: rebuild standalone Go file host
go build -C native -o ../MuseHost.exe ./host

# Package Windows NSIS installer & portable build into dist/
npm run dist
```

### Optional Build / Repo Link Configuration

Public builds keep the GitHub toolbar quick link hidden by default when no repository URL is configured (`src/app-config.js`). You can provide one at build time or runtime using any of the following (highest priority first):

1. `settings.repoUrl` in `%APPDATA%\muse-desktop\settings.json`
2. Environment variable `MUSE_REPO_URL`
3. An untracked `src/build-config.json` (gitignored):
   ```json
   {
     "repoUrl": "https://github.com/your-org/muse-desktop"
   }
   ```

## Local Data Directory

User configuration and sidecar data files live in `%APPDATA%\muse-desktop\` (all optional and created/maintained locally; none are committed to Git):

| File | Purpose |
|---|---|
| `settings.json` | App preferences, hotkeys, language, retention policy, custom folder list |
| `authz.json` | Effective read-only folder authorization shared with `MuseHost` |
| `panel.md` | Markdown checklist rendered on the **Home** tab |
| `radar.json` | Account quota data rendered on the **Quota Radar** tab |
| `repos.json` | Cloned repository inventory rendered on the **Repos** tab |
| `skills.json` | Installed skill list rendered on the **Skills** tab |
| `credentials.json` | Status-only service connection summary (no secrets displayed/stored) |
| `commands.json` | Customizable quick prompts for the toolbar drawer |
| `invocations.jsonl` | Local audit log of all file bridge requests |

## Host Mode vs. SSH Mode

1. In **Host Mode**, `MuseHost` serves read-only file APIs over Bearer token authentication (`client/bridge_client.py` provides a Python reference client using `MUSE_BRIDGE_URL=http://<tailnet-ip>:47653` and `MUSE_BRIDGE_TOKEN`).
2. Once **One-Click Connect** succeeds (**SSH Mode**), the external bridge token is rotated away and marked paused (`401 unauthorized` on external bridge calls), while the desktop app's own **Files** tab continues working locally through `MuseHost`.
3. Clicking **Disconnect** (with confirmation) removes only the app-managed SSH public key line, stops `sshd` (without uninstalling Tailscale), and restores **Host Mode**.

For complete security boundaries and endpoint details, see [SECURITY.md](SECURITY.md).

## Documentation

- **User Manual**: [English](USER_MANUAL.en.md) | [简体中文](USER_MANUAL.md) | [日本語](USER_MANUAL.ja.md)
- **For Muse Assistants (Agent Guide)**: [English](MUSE_AGENT_GUIDE.md) | [简体中文](docs/MUSE_AGENT_GUIDE.zh-CN.md) | [日本語](docs/MUSE_AGENT_GUIDE.ja.md)
- **Security Policy**: [English](SECURITY.md) | [简体中文](docs/SECURITY.zh-CN.md) | [日本語](docs/SECURITY.ja.md)
- **Contributing Guide**: [English](CONTRIBUTING.md) | [简体中文](docs/CONTRIBUTING.zh-CN.md) | [日本語](docs/CONTRIBUTING.ja.md)
- **Changelog**: [English](CHANGELOG.md) | [简体中文](docs/CHANGELOG.zh-CN.md) | [日本語](docs/CHANGELOG.ja.md)

## License

Released under the [MIT License](LICENSE).
