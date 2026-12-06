# Contributing to Muse Desktop

**English** | [简体中文](docs/CONTRIBUTING.zh-CN.md) | [日本語](docs/CONTRIBUTING.ja.md)

Thank you for your interest in contributing to Muse Desktop!

## Development Setup

- **Node.js** 18+ (`npm install`)
- **Go** 1.22+ (optional, for `native/host`)
- **Rust / Cargo** (optional, for `native/muse-capture` on Windows)

Run the full automated test suite before opening a pull request:

```powershell
npm test
# Equivalent to: node test/run-all.js
```

## Code & UI Guidelines

1. **Internationalization (`src/locales.js`)**:
   - Every visible UI string must live in `src/locales.js` with complete **Simplified Chinese (`zh`)**, **English (`en`)**, and **Japanese (`ja`)** translations and identical `{placeholder}` tokens.
   - Inline `<script>` blocks in HTML pages (`src/shell.html`, `src/capture.html`, `src/pin-shot.html`) must contain **zero hardcoded Chinese characters** (`test/v015-i18n.test.js` enforces this automatically). Use `T("key")` and `data-i18n*`.
2. **Privacy & Secret Hygiene**:
   - Never commit personal data files (`settings.json`, `authz.json`, `panel.md`, `radar.json`, `repos.json`, `skills.json`, `credentials.json`, `commands.json`, `src/build-config.json`).
   - Never hardcode personal GitHub repository URLs, tailnet IPs, usernames, tokens, or real SSH public keys in `src/` or `test/`. Use `src/app-config.js` (`MUSE_REPO_URL` or gitignored `src/build-config.json`) for build-specific repository links.
3. **Architecture Boundaries**:
   - Keep pure business logic in testable standalone modules (`src/oneclick-connect.js`, `src/toolbar-chips.js`, `src/app-config.js`, `src/radar.js`, etc.) with dependency injection and zero unintended network calls.
   - Do not modify `muse.ai` web behavior or introduce telemetry.
   - Never add `<input type="password">` or plaintext credential storage.
4. **Geometry Safety**:
   - When styling `src/shell.html`, preserve the measured layout structure of `#chat-area`, `#mainrow`, `#toolbar`, and `#panel` because the main process positions the native chat `WebContentsView` from `#chat-area`'s bounding rectangle.

## Pull Request Checklist

- [ ] `npm test` (`node test/run-all.js`) passes all suites cleanly
- [ ] `src/locales.js` passes trilingual key and placeholder alignment checks
- [ ] Syntax checks pass (`node -c` on modified JS files)
- [ ] No private paths, tailnet IPs, tokens, or SSH keys added
