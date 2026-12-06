# Changelog

**English** | [简体中文](docs/CHANGELOG.zh-CN.md) | [日本語](docs/CHANGELOG.ja.md)

## [0.16.1] — 2026-12-06

### Changed & Polished
- **Home tab renamed** across all three languages (`Home` / `主页` / `ホーム`) while preserving internal `home` routes and deep links.
- **Toolbar Tailscale indicator**: Added a 3-state status readout (`Tailscale online` / `Tailscale signed out` / `Tailscale not installed`) next to the Host indicator in the bottom status bar, reusing the One-Click Connect status probe (`tailscale status --json`) on the existing refresh cadence.
- **Home cleanup**: Removed the homepage quota radar strip (`radar.json` data loading and the dedicated **Quota Radar** tab remain intact) and removed the legacy drag-drop inbox widget.
- **UI polish**: Refined glassmorphic surface elevation, ambient panel gradients, frosted tab header strip, centered bottom toolbar pill dock, status dot glow halos, and quota gradient bars (light + dark themes).

## [0.16.0] — 2026-12-06

### Added
- **One-Click Connect Muse (Settings)**: 6-step guided Windows SSH onboarding (Tailscale install/browser sign-in, Windows `OpenSSH.Server` capability install via UAC, UTF-8 no-BOM key write to `administrators_authorized_keys` with SID-hardened `icacls`, `sshd` startup & port `22` verification, and local connection card).
- **Host Mode vs. SSH Mode exclusivity**: Automatically disables external MuseHost bridge access while SSH mode is active (keeping local **Files** tab access alive) and restores it when **Disconnect** removes only the app-managed public key and stops `sshd`.

### Fixed
- **Settings authorization sync**: Fixed semantic folder checkboxes (`Desktop`, `Documents`, `Downloads`, `User folder`) in **Settings** to read directly from `authz.json` (`effectiveAuthorization` + `pausedRoots`) and update atomically per folder.
- **Single-source repository config**: Removed hardcoded private repository URLs across `main.js`, `window-state.js`, and `shell.html` in favor of `src/app-config.js` (`repoUrl` setting, `MUSE_REPO_URL`, or gitignored `src/build-config.json`); unconfigured public builds automatically hide the GitHub toolbar icon.
- **Toolbar centralization**: Centered bottom toolbar actions and moved authorized folder chips + today's read count (with render-layer deduplication) into the **Authorized** (`#tb-authz`) popover.

## [0.15.2 – 0.15.4] — 2026-12-06

### Added
- **Skills tab (`skills.json`)**: Grouped view distinguishing `system` and `custom` skills with chat action prompts.
- **Credentials tab (`credentials.json`)**: Status-only grouped summary view (`name` + `status` badge; zero secrets displayed or stored).
- **Bottom toolbar root chips refactor & deduplication** (`src/toolbar-chips.js`).

## [0.15.0 – 0.15.1] — 2026-12-06

### Added
- **Full trilingual localization (`zh` / `en` / `ja`)** with `auto` system detection and live switching without restart.
- **Popover chat snapshot overlay**, multi-monitor DPI `WebContentsView` relayout fixes, and Quick Commands drawer positioning fix.

## [0.13.0 – 0.14.0] — 2026-12-05

### Added
- **Repositories tab (`repos.json`)**, **Quota Radar tab (`radar.json`)** with low/full desktop notifications.
- **Capture annotation bar** (box, arrow, pen, mosaic blur), pinned screenshot viewer (`pin-shot.html`), screenshot retention cleanup, Quick Clipboard (`Ctrl+Alt+Q`), `MuseHost` `/v1/read` range support, `/v1/search`, sensitive denylist, and `invocations.jsonl` rotation.

## [0.1.0 – 0.12.0] — 2026-12-05

### Added
- Initial Windows Electron shell + `persist:muse` embedded `muse.ai` view + Global Quick Chat (`Ctrl+Alt+M`).
- Standalone read-only Go `MuseHost` (`47653`) + A/B token slots + realpath root confinement.
- Native Rust HDR capture (`muse-capture`) with sRGB LUT tone recovery.
- Live chat bubble pixel-sampled theme synchronization (`theme-probe`) and `panel.md` checklist workflow.
