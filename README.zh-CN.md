<div align="center">

# Muse Desktop

**面向 Muse（`muse.ai`）的非官方 Windows 桌面伴侣 —— 侧边工作台、原生 HDR 截图标注、只读本地文件桥，以及一键接入 Tailscale + OpenSSH。**

[English](README.md) | **简体中文** | [日本語](README.ja.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](#-运行与构建)
[![Version](https://img.shields.io/badge/Version-0.16.1-d97757.svg)](docs/CHANGELOG.zh-CN.md)

</div>

---

> **声明：** Muse Desktop 是社区独立构建的 Windows 桌面外壳与本地伴侣工具，仅通过隔离视图嵌入官方 `muse.ai` 网页（不篡改网页接口、不采集账号凭证），与 Muse 官方无从属或背书关系。

## 功能概览

Muse Desktop 将 `muse.ai` 主对话窗与可跟随主题色的可折叠右侧面板、本地只读 Go 宿主（`MuseHost`）结合，为 Windows 环境下的 AI 协作提供安全可控的本地上下文：

- **嵌入对话与全局小窗**：内嵌 `muse.ai` 并保持独立登录态（`persist:muse`），支持托盘常驻、全局快聊热键（`Ctrl+Alt+M`）以及随聊天气泡动态跟随的主题色（`theme-probe`）。
- **双模式互斥访问**：
  - **宿主模式（默认）**：基于只读 HTTP 文件桥（监听 `0.0.0.0:47653` 全网卡、局域网内可达），安全边界由轮换 Bearer 令牌鉴权、显式授权根目录限定、符号链接逃逸校验与敏感路径 Denylist 共同保障。
  - **SSH 模式（设置页「一键接入 Muse」）**：6 步向导自动完成 Tailscale 检测/官网安装与浏览器自助登录、Windows `OpenSSH.Server` 启用（系统 UAC）、写入单行公钥至 `%ProgramData%\ssh\administrators_authorized_keys`（无 BOM UTF-8 + Administrators / SYSTEM 严格 ACL）、启 `sshd` 放行 22 端口并生成可复制接入信息卡。接入成功后自动关闭宿主对 Muse 开放的外部文件桥；断开后仅清理本应用写入的公钥并停用 `sshd`（不卸载 Tailscale），自动恢复宿主模式。
- **原生 HDR 截图标注**：基于 Rust 原生抓屏组件（`muse-capture`），自动校正 HDR 过曝偏色，框选后支持红框、箭头、画笔、马赛克打码，另有置顶贴图窗与按天数/数量自动清理策略。
- **可折叠右侧工作台**：
  - **主页**：由本地 Markdown 清单（`panel.md`）驱动的总结、待裁决、待办与并行项目卡片，支持向主对话/新对话注入短句及本地宿主状态控制。
  - **额度雷达**：读取 `radar.json` 展示多账号剩余额度与低额度/回满桌面提醒。
  - **文件**：经本地宿主浏览授权目录，支持文本代码与 PNG/JPG/WebP 图片内嵌预览。
  - **仓库 / 技能 / 凭证**：分别只读渲染 `repos.json`、`skills.json` 与 `credentials.json`（凭证页仅展示服务名与状态，严禁展示或存储明文密码/密钥）。
  - **日志**：展示 `invocations.jsonl` 宿主读取审计流水，支持按目录/状态/关键词筛选与定位。
  - **设置**：一键接入 Muse、目录授权、快捷键、截图保留策略与多语言切换。
- **居中底部工具栏**：集中放置截图、最新截图、常用口令抽屉（`commands.json`）、一键发剪贴板（`Ctrl+Alt+Q`）、快捷入口、「授权访问」弹出浮层（自动去重 + 今日读取计数）、宿主与三态 **Tailscale** 状态灯、主题色切换与版本管理弹窗。
- **中 / 英 / 日三语界面**：支持跟随系统语言或即时无重启热切换（`src/locales.js`）。

## 界面截图

**主页** —— Markdown 清单面板（`panel.md`）与本地状态：

![主页清单](docs/screenshots/home-panel.png)

**额度雷达** —— 账号额度总览：

![额度雷达](docs/screenshots/quota-radar.png)

**仓库清单** —— 本地仓库一览：

![仓库清单](docs/screenshots/repos.png)

**技能页** —— 已装技能一览：

![技能页](docs/screenshots/skills.png)

## 架构简图

```text
+-------------------------------------------------------------------+
| Electron 外壳 (src/main.js + src/shell.html)                      |
|  +---------------------------+  +------------------------------+  |
|  | 内嵌 muse.ai 对话视图     |  | 右侧可调工作台 (300-680px)   |  |
|  | (隔离 WebContentsView)    |  | 主页 / 雷达 / 文件 / 仓库    |  |
|  |                           |  | 技能 / 凭证 / 日志 / 设置    |  |
|  +---------------------------+  +------------------------------+  |
|  居中底栏 (截图 | 口令 | 授权访问浮层 | 宿主 & Tailscale 状态)    |
+------------------------------------+------------------------------+
                                     | 本地 IPC + A/B 槽位令牌
                                     v
+-------------------------------------------------------------------+
| MuseHost (native/host/main.go, 端口 47653)                        |
| - 只读 HTTP 接口：/v1/roots, /v1/list, /v1/read, /v1/search       |
| - 严格 realpath 根目录约束 + 敏感路径 Denylist                    |
| - 自动轮转审计日志 invocations.jsonl（5 MiB 切分，保留 3 份归档） |
+-------------------------------------------------------------------+
```

## 运行与构建

### 环境依赖

- **Windows 10 / 11 (x64)**
- **Node.js** 18+（运行应用、打包及执行全量测试）
- **Go** 1.22+（可选，仅重编 `native/host` 时需要）
- **Rust / Cargo**（可选，仅重编 `native/muse-capture` 原生抓屏组件时需要）

### 本地开发与测试

```powershell
git clone <your-repo-url>
cd muse-desktop
npm install
npm test      # 运行全部 13 套自动化测试（纯 Node，无需启动打包器）
npm start     # 启动本地开发版 Muse Desktop
```

### 打包构建

```powershell
# 可选：重编原生 HDR 抓屏程序
npm run build:capture

# 可选：重编本地 Go 宿主
go build -C native -o ../MuseHost.exe ./host

# 打包 Windows NSIS 安装包与便携版至 dist/
npm run dist
```

### 可选仓库链接配置

源码与公开构建默认不写入任何硬编码仓库地址（`src/app-config.js`），未配置时自动隐藏底栏 GitHub 图标。可按以下优先级自行指定：

1. `%APPDATA%\muse-desktop\settings.json` 中的 `repoUrl` 字段
2. 环境变量 `MUSE_REPO_URL`
3. 已被 `.gitignore` 忽略的 `src/build-config.json`：
   ```json
   {
     "repoUrl": "https://github.com/your-org/muse-desktop"
   }
   ```

## 本地数据目录

应用配置与各工作台只读数据源默认存放于 `%APPDATA%\muse-desktop\`（均留存本地，不入库 Git）：

| 文件 | 用途 |
|---|---|
| `settings.json` | 偏好设置、快捷键、语言、截图保留策略与自定义目录清单 |
| `authz.json` | 与 `MuseHost` 共享的只读授权清单 |
| `panel.md` | 「主页」待办与裁决 Markdown 清单 |
| `radar.json` | 「额度雷达」账号配额数据 |
| `repos.json` | 「仓库」只读清单 |
| `skills.json` | 「技能」只读清单 |
| `credentials.json` | 「凭证」只读状态摘要（不含密码/密钥原文） |
| `commands.json` | 常用口令抽屉条目 |
| `invocations.jsonl` | 文件桥全部访问请求审计日志 |

## 模式互斥说明（宿主模式 vs. SSH 模式）

1. **宿主模式**：`MuseHost` 通过 Bearer 令牌鉴权向对侧开放只读文件接口（`client/bridge_client.py` 提供 Python 参考客户端，读取环境变量 `MUSE_BRIDGE_URL=http://<tailnet-ip>:47653` 与 `MUSE_BRIDGE_TOKEN`）。
2. **SSH 模式**：一键接入成功后自动轮换主进程私有槽位并标记 `authz.paused = true`，对外部桥令牌访问返回 `401 unauthorized`；桌面应用自身的「文件」页仍经本地槽位正常可用。
3. **断开恢复**：二次确认断开 SSH 后，仅移除本应用写入的那把公钥并停用 `sshd`（不卸载 Tailscale），同时自动切回宿主模式恢复外部文件桥。

完整的安全边界与接口控制矩阵请查阅 [中文安全说明](docs/SECURITY.zh-CN.md)。

## 相关文档

- **使用说明**：[English](USER_MANUAL.en.md) | [简体中文](USER_MANUAL.md) | [日本語](USER_MANUAL.ja.md)
- **给暮色 / Muse 助理的使用指南**：[English](MUSE_AGENT_GUIDE.md) | [简体中文](docs/MUSE_AGENT_GUIDE.zh-CN.md) | [日本語](docs/MUSE_AGENT_GUIDE.ja.md)
- **安全策略**：[English](SECURITY.md) | [简体中文](docs/SECURITY.zh-CN.md) | [日本語](docs/SECURITY.ja.md)
- **贡献指南**：[English](CONTRIBUTING.md) | [简体中文](docs/CONTRIBUTING.zh-CN.md) | [日本語](docs/CONTRIBUTING.ja.md)
- **更新日志**：[English](CHANGELOG.md) | [简体中文](docs/CHANGELOG.zh-CN.md) | [日本語](docs/CHANGELOG.ja.md)

## 开源协议

基于 [MIT License](LICENSE) 开源。
