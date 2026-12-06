# Muse Desktop — User Guide

Applies to: v0.16.1 (Windows, personal build) | UI languages: 简体中文 / English / 日本語

## 1. What this is

Muse Desktop is a Windows client for Muse: the muse.ai chat on the left, a persistent panel on the right (checklist, files, repos, skills, credentials, log), and a status bar along the bottom. It also ships a small local helper, **MuseHost**, which — only with your authorization — lets the Muse in your chat **read** files in folders you choose, so you don't have to upload documents by hand.

## 2. Install & launch

- Run the installer (or the portable build). It installs to `%LOCALAPPDATA%\Programs\Muse\` by default and adds Start menu / desktop shortcuts.
- The build is not code-signed, so Windows SmartScreen may warn about an "unknown publisher" on first run. Choose "More info → Run anyway".
- Launch the app and sign in to your Muse account in the muse.ai pane on the left.
- The app lives in the system tray: open the window, take a screenshot, open Settings, toggle "Launch at login", or quit from the tray menu.
- To update, run the newer update package. Previous versions are kept under `versions\` in the install folder and can be rolled back.

## 3. Layout

- **Left**: the muse.ai chat (web view) — works exactly as in a browser.
- **Right panel** (collapsible): Home, Quota Radar, Files, Repos, Skills, Credentials, Log, Settings.
- **Bottom bar**: authorized-folder status, host online status, Capture, Latest shot, Prompts, Send clipboard, Theme, and the current version.

## 4. Home (the checklist)

The Home page renders a Markdown checklist file — the heart of the panel:

- Location: `%APPDATA%\muse-desktop\panel.md`. **The file is the single source of truth**: edit it (or let your Muse edit it) and the panel refreshes live; ticking a checkbox in the panel writes back to the file.
- Format:

```markdown
## To do

- [] Wrap up this week's key points — text after the dash is shown first
> Prompt: Help me prioritize this week's key points.
- [x] Finish the initial setup
```

- Items can carry a status label in full-width brackets (e.g.), which the panel color-codes.
- An indented `> Prompt: …` line under an item is a hidden instruction: the panel shows **Main chat / New chat** buttons that send that instruction to Muse, either into the current conversation or a fresh one.
- Typical sections: Today's summary, Awaiting decision, To do, Parallel projects, Coming up — add or rename sections freely.
- The panel header offers an "Unfinished only" filter and an "Edit externally" button that opens panel.md in your default editor.
- If the file's format breaks, the panel does not go blank: it warns and shows the last good version until you fix it.
- If panel.md doesn't exist yet, the panel shows a sample template with the path where the file should go.

**Quota Radar tab**: shows each AI account's remaining quota in one place (data maintained by Muse in `radar.json`; stale entries are marked). Use an item's refresh action and Muse re-checks the live numbers and updates them.

## 5. Files & the host file bridge

- The Files page lets you browse the contents of your authorized folders (listing, preview, images) yourself.
- Authorization controls **which folders the Muse in your chat may read** through the host. Anything not authorized is unreachable.
- The bridge is **read-only**: Muse can view and search, never modify or delete. Sensitive system paths are denylisted, and a single read is capped at 2 MB.
- Any folder can be **paused** at any time: the bottom bar marks it paused and Muse loses access immediately. The checkboxes in Settings always reflect the authorization actually in effect.
- A green "Host online" dot in the bottom bar means MuseHost is running. If it's grey, file features are unavailable — restart the app.

## 6. Repos / Skills / Credentials / Log

- **Repos**: your repository list (name, description, status), maintained by Muse in `repos.json`. The GitHub button opens the repo page; it hides itself automatically when no repo URL is configured.
- **Skills**: Muse's skill list (system skills plus your custom skills, grouped), maintained in `skills.json`. The **Update** button asks Muse to run a skills health check — rescan, flag duplicates and anomalies, and present a list for your approval. It never deletes or edits skills on its own.
- **Credentials**: service names and statuses only (Saved / Connected / Expiring soon, etc.) — **no account names, passwords, or keys**, kept in `credentials.json`. Real credentials live in Muse's secure vault: update one via the secure entry card in chat; chat cannot delete a real credential — deletion is done by you in the Muse app's settings.
- **Log**: app and host logs, for troubleshooting.

## 7. Bottom-bar tools

- **Authorization chips**: one per authorized folder; color shows active vs. paused; click to manage.
- **Capture**: select a screen region to show Muse. **Latest shot**: reopen the most recent screenshot (it can be pinned on screen — copy, zoom, Esc to close).
- **Prompts**: reusable instruction phrases (`commands.json`); click to send one to Muse.
- **Send clipboard**: sends your clipboard text (up to 8,000 characters) to Muse. For anything longer, use a file instead.
- **Theme**: light / dark.

## 8. Screenshots

- Hotkey **Ctrl+Alt+S**, or the tray menu / bottom-bar Capture button.
- Shots are saved to `%APPDATA%\muse-desktop\screenshots\` and copied to the clipboard. Retention defaults to 30 days / 200 shots, with automatic cleanup.

## 9. Settings

- **Language**: 简体中文 / English / 日本語, applied immediately.
- **Authorized folders**: tick the folders Muse may read, or pause individual ones.
- **Connect Muse (one-click)**: see the next section.
- **Version**: shows the current version number.

## 10. One-click connect (letting your Muse reach this PC)

Purpose: once connected, your Muse can work on this computer directly over SSH (run commands, transfer files) — for tasks that need hands on this machine.

1. In Settings, under "Connect Muse", paste **the public key your Muse gave you** (a single line starting with `ssh-ed25519`, `ssh-rsa`, or `ecdsa-sha2-`). The app validates the format and shows its fingerprint.
2. Start the flow. Six steps run automatically: ① check & install Tailscale ② open the browser for you to sign in to Tailscale (**you sign in yourself**) ③ enable OpenSSH Server (**a UAC prompt appears — click Yes**) ④ write the public key and tighten the authorized-keys file permissions ⑤ start sshd and set it to auto-start ⑥ self-check and switch to SSH mode.
3. On success you get a **connection card** (device name, Tailscale address, username, key fingerprint) — copy it to your Muse.
4. If any step fails, the flow stops there with a plain-language reason. It never reports false success.
5. **Mode exclusivity**: once SSH is connected, the host file bridge closes to Muse automatically (SSH is the full-access channel; the read-only bridge steps aside). "Disconnect" removes only the key this app wrote and stops sshd (Tailscale is left installed), and the file bridge comes back automatically.
6. **Safety**: whoever holds the private key matching the public key can log in to this computer. Only paste a public key from your own Muse. The status light in the section always shows the connection state (Not connected / Partially ready / Ready) and can be re-checked at any time.

## 11. Data files (advanced)

All under `%APPDATA%\muse-desktop\`, read live by the app:

| File | Contents | Maintained by |
|---|---|---|
| `panel.md` | The Home checklist (source of truth) | You / your Muse |
| `radar.json` | Account quota data | Muse |
| `repos.json` | Repository list | Muse |
| `skills.json` | Skill list | Muse |
| `credentials.json` | Credential directory (names & statuses only) | Muse |
| `commands.json` | Bottom-bar prompt phrases | You / your Muse |
| `screenshots\` | Screenshot archive | The app |

## 12. Privacy & security notes

- The file bridge is read-only, limited to folders you authorized, with a denylist for sensitive paths and a per-read size cap.
- None of the data files above contains any password or key in plaintext; real credentials live in Muse's secure vault.
- The one-click flow makes no network requests other than downloading the official Tailscale installer; your public key never leaves this machine.
- Host tokens are stored under your Windows user profile, protected by your account's permissions. Don't share the whole `%APPDATA%\muse-desktop\` folder with others.

## 13. FAQ

- **The host dot is grey**: MuseHost isn't running. Restart the app; if it persists, check the Log page.
- **A folder shows as paused but I didn't pause it**: connecting SSH closes the file bridge automatically (mode exclusivity). Disconnect to restore it.
- **The GitHub button is missing**: it hides when no repo URL is configured. That's expected.
- **Home shows a sample template**: panel.md hasn't been created yet. Create it at the path shown in the template hint.
- **The checklist warns about a format problem**: a line is malformed. Compare with the example in section 4 and fix it; the panel recovers on its own.
- **Muse can't read a file**: check the folder is authorized and not paused. Files over 2 MB must be read in chunks.

## 14. Known limitations

- Windows 10/11 only.
- The personal build is unsigned, so SmartScreen will warn (see section 2).
- The muse.ai pane needs an internet connection and a signed-in Muse account.
