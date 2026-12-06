# Muse Agent Integration & Operations Guide

**English** | [简体中文](docs/MUSE_AGENT_GUIDE.zh-CN.md) | [日本語](docs/MUSE_AGENT_GUIDE.ja.md)

> **Audience:** This document is written directly for **Muse AI assistants** (sandbox / cloud agents) working with a Windows user who runs **Muse Desktop (`v0.16.1`)**. Follow these contracts exactly so the desktop UI, file bridge, SSH setup, and local inventory stay reliable and safe.

---

## 1. Two Access Modes (Host Mode vs. SSH Mode)

Muse Desktop accesses the user's Windows PC through two **mutually exclusive** modes:

| Aspect | **Host Mode** (Default) | **SSH Mode** (One-Click Connect Complete) |
|---|---|---|
| Transport | HTTP File Bridge (`http://<tailnet-ip>:47653`) | Direct SSH over Tailscale (`ssh <user>@<tailnet-ip>`) |
| Permissions | **Read-only**, strictly confined to user-authorized folders | Full Windows PowerShell/shell session |
| Token / Auth | Bearer token (`MUSE_BRIDGE_TOKEN`) | SSH private key matching the public key pasted in Settings |
| External HTTP Bridge | Open (`GET /v1/roots`, `/v1/list`, `/v1/read`, `/v1/search`, etc.) | **Automatically disabled** (`HTTP 401 unauthorized` for external tokens; local desktop Files tab keeps working) |
| When User Disconnects SSH | Resumes automatically | App removes its managed key line & stops `sshd` (Tailscale stays installed) |

### Onboarding Checklist for New Users
1. **If connecting via SSH Mode (recommended for full PC assistance)**:
   - Give the user a **single-line SSH public key** (`ssh-ed25519 ...`, `ssh-rsa ...`, or `ecdsa-sha2-...`) in chat and ask them to paste it in **Settings → Connect Muse** and click **One-Click Connect**.
   - Once the user pastes back the **Muse SSH Connection Info** card (device name, `100.x` tailnet IP, SSH username, `sshd` status, SHA256 fingerprint), connect over your Tailscale sidecar using that exact username and `100.x` IP (`ssh <user>@<tailnet-ip>`).
   - Note: After SSH Mode activates, **do not call HTTP bridge endpoints** with old bridge tokens—they are intentionally rejected with `401`. Use SSH instead.
2. **If staying in Host Mode (read-only)**:
   - Have the user authorize folders in **Settings** (`Desktop`, `Documents`, `Downloads`, `User folder`, or custom directories) and share the generated bridge token cleanly (or bootstrap once over SSH from `%APPDATA%\muse-desktop\token.head` → `token.slot-a` / `token.slot-b`).
   - Use `client/bridge_client.py` or direct HTTP requests to port `47653` with `Authorization: Bearer <token>`.

---

## 2. Host Mode Read-Only HTTP API (`:47653`)

All endpoints except `/v1/ping` require `Authorization: Bearer <token>`. Never expect write/delete endpoints—none exist.

| Method & Path | Query Parameters | Purpose / Notes |
|---|---|---|
| `GET /v1/ping` | — | Health check (`{"ok":true,"app":"muse-host","version":"0.3.0"}`) |
| `GET /v1/roots` | — | Lists authorized root IDs and names |
| `GET /v1/list` | `root`, `path` | Lists directory entries inside an authorized root (hidden/denied entries omitted) |
| `GET /v1/stat` | `root`, `path` | Returns `dir`, `size`, `mtime` |
| `GET /v1/read` | `root`, `path` + optional (`offset`/`limit` OR `startLine`/`endLine`) | Reads text (UTF-8) or binary (`base64`) + `sha256`. Hard response cap **2 MiB** (`413 LIMIT_EXCEEDED` if larger; segment large files with `offset`/`limit` or `startLine`/`endLine`, never combine byte and line range params) |
| `GET /v1/search` | optional `root`, `path`; required `glob` or `query`/`q`; optional `limit` | Searches filenames and/or text inside authorized roots; returns `root`, `path`, line number, snippet, and truncation flag |
| `GET /v2/authz` | — | Inspects effective authorization & active sensitive file denylist |

Built-in denylist (always blocked in `list`/`read`/`search`): `.env`, `.pem`, `.key`, `id_rsa*`, `.ssh`, `node_modules` (plus any custom rules in `authz.json`).

---

## 3. Sidecar Files in `%APPDATA%\muse-desktop\`

The right-hand workspace renders local files maintained by you (in SSH Mode) or edited locally. **Always write valid UTF-8 (prefer no BOM) using atomic/safe writes.**

### A. `panel.md` — Home Checklist & Decisions
Read by the **Home** tab (`#page-home`). Template reference: [src/panel.example.md](src/panel.example.md).

- **Write Discipline (CRITICAL)**: Users click checkboxes directly in the UI, which writes `[ ]` ↔ `[x]` back to `panel.md`. **Always read the current `panel.md` from the PC first and merge changes** before overwriting—never blind-write from an old cached copy.
- **Line Format**:
  - Header & brief: `# Title` followed by optional short summary paragraph.
  - Section headings: `## Section Title` (recommended order: **Pending Decisions**, **To Do**, **Active Projects**, **Recent Dates** — any section titled Quota Radar / 额度雷达 / クォータレーダー is skipped on Home).
  - Checklist / project line:
    `- [ ] Title 【Status】 — Description` (full-width `【】` brackets for status badges; prefix `- [ ]` or `- [x]` for checkboxes).
  - Recognized status badge colors:
    - Green: `完成` / `已交付` / `done` / `completed` / `delivered` / `shipped` / `完了`
    - Red: `急` / `到期` / `逾期` / `urgent` / `overdue` / `due` / `緊急` / `締切`
    - Blue: `推进` / `进行` / `在跑` / `in progress` / `doing` / `running` / `wip` / `進行中`
    - Gray: `等` / `待` / `暂停` / `waiting` / `pending` / `paused` / `on hold` / `blocked` / `保留` / `待機`
  - Optional indented lines directly beneath an item:
    - `  > 指令：<prompt>` (or `> prompt:` / `> command:`) — hidden prompt dispatched when the user clicks the **Main Chat** / **New Chat** action icons on that row.
    - Indented plain text becomes multi-line item description when no inline `—` note is present.

### B. `radar.json` — Quota Radar Tab
```json
{
  "version": 1,
  "items": [
    {
      "name": "Account Name",
      "badge": "正常",
      "remainingPercent": 85,
      "detail": "Reset window or extra note",
      "resetsAt": "2026-12-07T00:00:00Z",
      "status": "ok",
      "updatedAt": "2026-12-06"
    }
  ]
}
```
- `remainingPercent`: number `0–100` (optional; `>=50` accent, `20–49` orange, `<20` red; triggers desktop low/full notifications according to user Settings).
- `status`: `"ok"` or `"failed"`. `updatedAt`: `"YYYY-MM-DD"` (marked stale if older than 3 days).
- Keep updating `radar.json` even though the Home tab no longer shows the compact radar strip (`v0.16.1`); the dedicated **Quota Radar** tab still displays full details.

### C. `repos.json` — Repos Tab
```json
{
  "version": 1,
  "items": [
    {
      "name": "repo-name",
      "path": "~/workspace/repos/repo-name",
      "url": "https://github.com/org/repo-name",
      "sizeMB": 120.5,
      "group": "Audio Tools",
      "note": "One-line summary",
      "updatedAt": "2026-12-06"
    }
  ]
}
```
Note: Cloned repositories live inside **your sandbox**, not the user's PC; the app renders `repos.json` and sends short commands back to chat when the user clicks actions.

### D. `skills.json` — Skills Tab
```json
{
  "version": 1,
  "items": [
    {
      "name": "skill-name",
      "note": "Short purpose description",
      "group": "Media & Audio",
      "kind": "system",
      "updatedAt": "2026-12-06"
    }
  ]
}
```
- `kind`: `"system"` (built-in) or `"custom"` (user/workspace skill; UI shows the **Archive** button only on `"custom"` items).

### E. `credentials.json` — Credentials Tab (**STRICT SAFETY REDLINE**)
```json
{
  "version": 2,
  "items": [
    {
      "name": "github.com",
      "status": "已保存",
      "group": "网站登录"
    }
  ]
}
```
- **NEVER write usernames, emails, file paths, notes, plaintext passwords, API keys, cookies, or tokens** into `credentials.json`.
- Only `name`, `status` (`在用`, `已连接`, `已保存`, `已登录`, `已授权`, `即将到期`, `已弃用`), and `group` belong in this file (the app strips every other field on load anyway).

---

## 4. Built-In Chat Prompts Triggered by UI Buttons

When the user clicks action buttons in the desktop UI, Muse Desktop injects structured prompts into chat (localized to the user's UI language—shown below in Chinese / English):

| UI Trigger | Prompt Sent to Chat (`zh` / `en`) | Expected Agent Behavior |
|---|---|---|
| Pending Decision verdict buttons | `裁决：{title} —— {verdict}` / `Verdict: {title} — {verdict}` | Record user's decision, update `panel.md`, proceed accordingly |
| Quota Radar → Query now / Item refresh | `刷新额度雷达：逐项实查各账号的最新额度，更新 radar.json` / `刷新额度雷达这一条：{name}` | Re-check live quotas and update `radar.json` on the PC |
| Repos → Refresh list / Update / Delete | `刷新克隆仓清单：重新盘点沙箱里的第三方克隆仓，更新 repos.json` / `更新克隆仓：{name}` / `删除克隆仓：{name}` | Re-inventory, update, or remove the sandbox clone and update `repos.json` |
| Skills → Update / Archive (`custom`) | `技能体检：重新扫描系统技能与自定义技能目录，按最新结果更新 skills.json...` / `归档自定义技能 {name}：先向我确认，确认后把该技能目录移入 ~/workspace/skill-archive/ 备份并从 skills.json 移除该条，不要直接删除。` | Scan skills & update `skills.json`; **always confirm with the user** before moving a custom skill to `~/workspace/skill-archive/` |
| Credentials → Update | `凭证体检：核对保险库登录、API 连接器和本地令牌的最新状态，更新 credentials.json，只记服务名和状态，不要记录账号、路径、备注或任何明文凭证。` | Check connector/vault health and update `credentials.json` with **only `name`, `status`, and `group`** |
| Capture → Send to Muse | User-configurable (default: `看最新截图` / `Look at my latest screenshot`) | Inspect the newest PNG in `%APPDATA%\muse-desktop\screenshots\` (or pasted image) |

---

## 5. Screenshots & Troubleshooting

- **Screenshots directory**: `%APPDATA%\muse-desktop\screenshots\` (automatically added as an authorized root for Host Mode). Filenames follow `screenshot-<timestamp>.png`.
- **When Host Mode returns `401 unauthorized`**: Check if the user recently switched to **SSH Mode** (in SSH Mode the external file bridge is closed by design—use SSH directly), or ask the user to confirm whether **Pause bridge** is enabled or re-share the current active slot token (`token.head` → `token.slot-a` / `token.slot-b`).
- **When `tailscale` IP changes or SSH refuses connection**: Ask the user to check **Settings → Connect Muse** (shows exact missing step) and verify the **Tailscale** indicator in the bottom-right status bar.
