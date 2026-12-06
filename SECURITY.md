# Security Policy

**English** | [简体中文](docs/SECURITY.zh-CN.md) | [日本語](docs/SECURITY.ja.md)

## Security Model & Trust Boundaries

Muse Desktop is designed to minimize local attack surface while giving an AI assistant controlled visibility into a Windows PC:

1. **Isolated `muse.ai` View**: The embedded `muse.ai` view runs in a separate `WebContentsView` without Node integration or access to desktop IPC APIs.
2. **Read-Only Host File Bridge (`MuseHost`, Port `47653`)**:
   - **Network Binding**: `MuseHost` binds `0.0.0.0:47653` (all network interfaces; reachable within the same LAN and tailnet). Access is guarded by constant-time Bearer token verification, explicit folder allowlists, symlink checks, and the built-in sensitive path denylist.
   - **No write/delete endpoints**: `MuseHost` only exposes read, list, stat, search, and authz inspection over HTTP, alongside a local-side token rotation mechanism (invoked locally by the desktop app / localhost).
   - **Bearer Token Auth (`A/B` slots)**: Every file request requires constant-time verified Bearer token authentication (`token.head` → `token.slot-a` / `token.slot-b`).
   - **Path Confinement**: Every path is resolved via `filepath.EvalSymlinks` and checked against explicitly authorized root directories. Traversal (`..`), junction/symlink escape, and prefix tricks are rejected.
   - **Built-In Sensitive Denylist**: Blocks access to `.env`, `.pem`, `.key`, `id_rsa*`, `.ssh`, and `node_modules` by default (configurable in `authz.json`).
   - **Response Cap & Audit Log**: Responses are capped at `2 MiB`, and all operations are recorded in `%APPDATA%\muse-desktop\invocations.jsonl` (rotated at `5 MiB`, retaining `3` archives).

## Host Mode vs. SSH Mode Exclusivity

When **One-Click Connect Muse** completes SSH onboarding:

- **External Bridge Closed (`401 unauthorized`)**: `/v1/roots`, `/v1/list`, `/v1/read`, `/v1/search`, `/v1/stat`, and `/v2/authz` reject previously issued external bridge tokens while `accessMode === "ssh"` (and UI token rotation is disabled until SSH mode exits).
- **Local Self-Use Preserved**: The `MuseHost` process stays running with an internally rotated token slot so the desktop app's **Files** tab and health probe (`/v1/ping`) continue to work normally.
- **UI Guard**: Unpausing the bridge in the UI is blocked until SSH mode is explicitly disconnected.
- **Disconnect Restoration**: Confirming **Disconnect** removes only the app-managed SSH key line, stops `sshd` (leaving Tailscale intact), and restores **Host Mode**.

## One-Click SSH Setup Guarantees

- **No Pre-Embedded Keys**: Zero SSH public or private keys ship in the repository. Users paste their own single-line `ssh-ed25519` / `ssh-rsa` / `ecdsa-sha2-*` public key, stored locally in `settings.json` and written with UTF-8 **no BOM** to `%ProgramData%\ssh\administrators_authorized_keys`.
- **Hardened ACLs**: Uses locale-independent Windows SIDs via `icacls`:
  `icacls <file> /inheritance:r /grant:r "*S-1-5-32-544:(F)" /grant:r "*S-1-5-18:(F)"` (Administrators + SYSTEM only).
- **Explicit Elevation & Browser-Only Login**: Administrative actions (OpenSSH capability, key ACL, `sshd` service) run only through standard Windows UAC prompts. Tailscale installer downloads are restricted exclusively to `https://pkgs.tailscale.com/stable/tailscale-setup-latest.exe` (with HTTPS + `tailscale.com` host check on redirects), and login opens the user's browser without ever touching credentials.

## Credentials Tab Safety Redlines

- The **Credentials** tab renders status-only summaries from local `credentials.json` (`name`, `status`, `group`).
- It never stores, displays, logs, or accepts passwords, tokens, API keys, account usernames, or file paths, and contains no password inputs or detail drawers.

## Reporting a Vulnerability

Do **not** open a public issue for security vulnerabilities containing live secrets or exploits. Please report privately to the repository maintainer via GitHub Security Advisories with reproduction steps and impact assessment.
