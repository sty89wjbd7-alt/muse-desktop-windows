# 参与贡献（Muse Desktop）

[English](../CONTRIBUTING.md) | **简体中文** | [日本語](CONTRIBUTING.ja.md)

欢迎参与 Muse Desktop 的开发与改进！

## 开发环境准备

- **Node.js** 18+（执行 `npm install`）
- **Go** 1.22+（可选，用于修改并重编 `native/host`）
- **Rust / Cargo**（可选，用于在 Windows 下重编 `native/muse-capture`）

提交 PR 前请先跑通全部自动化测试：

```powershell
npm test
# 等价于：node test/run-all.js
```

## 开发与界面规范

1. **三语国际化（`src/locales.js`）**：
   - 所有新增或修改的界面文案必须同时写入 `src/locales.js` 的 **简体中文（`zh`）**、**英文（`en`）** 和 **日文（`ja`）**，且 `{占位符}` 必须三语一致。
   - HTML 内联 `<script>`（`src/shell.html`、`src/capture.html`、`src/pin-shot.html`）中**严禁出现硬编码中文字符**（包括注释，`test/v015-i18n.test.js` 会自动拦截）；请统一使用 `T("key")` 与 `data-i18n*`。
2. **隐私与密钥红线**：
   - 切勿提交任何个人运行数据（`settings.json`、`authz.json`、`panel.md`、`radar.json`、`repos.json`、`skills.json`、`credentials.json`、`commands.json`、`src/build-config.json`）。
   - 切勿在 `src/` 或 `test/` 中硬编码个人私有仓库 URL、Tailscale IP、本机用户名、访问令牌或真实 SSH 公钥。仓库地址统一通过 `src/app-config.js`（环境变量 `MUSE_REPO_URL` 或 `.gitignore` 忽略的 `src/build-config.json`）注入。
3. **架构与安全边界**：
   - 尽量把纯业务逻辑抽成独立可测试模块（如 `src/oneclick-connect.js`、`src/toolbar-chips.js`、`src/app-config.js`、`src/radar.js`），通过依赖注入编写单元测试，不新增无关网络请求。
   - 不抓包、不拦截或改写 `muse.ai` 页面逻辑，不采集任何用户数据。
   - 应用内禁止出现 `<input type="password">` 或明文密码/密钥存储。
4. **界面几何约束**：
   - 调整 `src/shell.html` 样式时，请勿破坏 `#chat-area`、`#mainrow`、`#toolbar` 与 `#panel` 的布局几何，因为主进程会根据 `#chat-area` 实测坐标定位左侧原生对话视图。

## 提交检查清单

- [ ] `npm test`（`node test/run-all.js`）全部测试套件通过
- [ ] `src/locales.js` 通过中/英/日三语词条与占位符一致性检查
- [ ] 修改过的 JS 文件均通过 `node -c` 语法检查
- [ ] 无任何个人路径、Tailscale IP、令牌或真实 SSH 公钥残留
