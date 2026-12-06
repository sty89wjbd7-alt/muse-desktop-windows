# Muse 助理接入与协同指南（写给暮色 & 其他用户的 Muse）

[English](../MUSE_AGENT_GUIDE.md) | **简体中文** | [日本語](MUSE_AGENT_GUIDE.ja.md)

> **阅读对象：** 本文直接写给在沙箱 / 云端与 **Muse Desktop（`v0.16.1`）** 配合工作的 **Muse 助理（暮色）**。遵循以下接入步骤、接口约定与本地文件格式，可保证桌面端工作台、文件读取、一键 SSH 接入与安全边界稳定运转。

---

## 一、两种接入模式（宿主模式 vs. SSH 模式，严格互斥）

Muse Desktop 提供两种访问用户 Windows 电脑的通道，二选一互斥运行：

| 对比项 | **宿主模式**（默认） | **SSH 模式**（一键接入完成后） |
|---|---|---|
| 通信通道 | 只读 HTTP 文件桥（`http://<tailnet-ip>:47653`） | Tailscale 内直连 SSH（`ssh <user>@<tailnet-ip>`） |
| 权限范围 | **只读**，严格受限于用户在设置里勾选的目录 | 完整 Windows PowerShell / Shell 权限 |
| 鉴权凭据 | Bearer 访问令牌（`MUSE_BRIDGE_TOKEN`） | 与用户在设置页粘贴的公钥配对的 SSH 私钥 |
| 宿主外部接口 | 开放（`/v1/roots`、`/v1/list`、`/v1/read`、`/v1/search` 等） | **自动关闭**（外部令牌调用一律返回 `HTTP 401 unauthorized`；桌面端本地「文件」页保留自用） |
| 用户点击「断开连接」后 | 自动恢复对外开放 | 应用只删自己写入的那一行公钥并停用 `sshd`（保留 Tailscale 不卸载），自动退回宿主模式 |

### 帮新用户打通连接的标准流程
1. **走 SSH 模式（推荐，能力最完整）**：
   - 在对话里把你自己的 **单行 SSH 公钥**（以 `ssh-ed25519 `、`ssh-rsa ` 或 `ecdsa-sha2-` 开头）发给用户。
   - 让用户打开桌面端右栏 **设置 → 连接 Muse**，粘贴公钥并点击 **一键接入**（应用会自动安装 Tailscale、拉起浏览器让用户登录、通过系统 UAC 开启 Windows OpenSSH Server、写入公钥并修好 `administrators_authorized_keys` 权限、启动 `sshd` 验 22 端口）。
   - 用户把界面生成的 **Muse SSH 接入信息卡**（设备名、`100.x` IP、SSH 用户名、`sshd` 状态、SHA256 指纹）复制发回给你后，你用该用户名和 `100.x` 地址即可 SSH 登录。
   - **重要提示**：一旦进入 SSH 模式，外部文件桥就已被应用故意锁闭，不要再拿旧的 HTTP 令牌调 `:47653` 接口，直接走 SSH 操作本机即可。
2. **仅使用宿主模式（轻量只读）**：
   - 让用户在设置页勾选需要共享的目录（桌面 / 文档 / 下载 / 用户主目录 / 自定义文件夹）。
   - 使用 `client/bridge_client.py` 或携带 `Authorization: Bearer <token>` 访问 `http://<tailnet-ip>:47653`。当前生效令牌由 `%APPDATA%\muse-desktop\token.head`（值 `a` 或 `b`）指向对应 `token.slot-a` / `token.slot-b`。

---

## 二、宿主只读 HTTP 接口速查（端口 `47653`）

除 `/v1/ping` 外，所有接口均须携带 `Authorization: Bearer <token>`，不存在任何写、改、删接口：

| 方法与路径 | 查询参数 | 用途与限制 |
|---|---|---|
| `GET /v1/ping` | 无 | 健康探活（返回 `{"ok":true,"app":"muse-host","version":"0.3.0"}`） |
| `GET /v1/roots` | 无 | 列出当前已授权且未暂停的根目录 ID 与名称 |
| `GET /v1/list` | `root`, `path` | 列举授权目录内容（自动过滤 Denylist 敏感项） |
| `GET /v1/stat` | `root`, `path` | 查询文件是否为目录、字节大小与修改时间 |
| `GET /v1/read` | `root`, `path`，可选（`offset`/`limit` 或 `startLine`/`endLine`） | 读取文本（UTF-8）或二进制（`base64`）与 `sha256`。**硬上限 2 MiB**（超限返回 `413 LIMIT_EXCEEDED`；大文件请用字节分段或行号分段读，字节参数与行号参数不可混用） |
| `GET /v1/search` | 可选 `root`, `path`；必填 `glob` 或 `query`/`q`；可选 `limit` | 在授权目录内按文件名通配或关键词搜索，返回 `root`、`path`、行号、代码片段及是否截断 |
| `GET /v2/authz` | 无 | 查看当前生效授权清单与敏感路径屏蔽列表 |

内置默认 Denylist（`list` / `read` / `search` 均自动屏蔽）：`.env`、`.pem`、`.key`、`id_rsa*`、`.ssh`、`node_modules`（用户在 `authz.json` 中还可增删）。

---

## 三、由你维护的本地数据文件（`%APPDATA%\muse-desktop\`）

右侧工作台各个选项卡直接渲染以下本地文件；维护时请统一写入 **UTF-8（建议无 BOM）**：

### 1. `panel.md` — 「主页」待办与裁决清单
示例格式见 [src/panel.example.md](../src/panel.example.md)。

- **写入铁律（务必遵守）**：用户在界面上可以直接勾选/取消待办复选框，应用会就地回写 `[ ]` ↔ `[x]`。**每次更新 `panel.md` 前必须先从用户电脑读回当前最新内容再合并**，严禁拿沙箱里的旧副本整文件覆盖！
- **语法约定**：
  - 顶部标题与简报：`# 标题` 后可跟一小段说明正文。
  - 分区标题：`## 分区名`（建议顺序：**待裁决** → **待办事项** → **并行项目** → **近期日子**；同名「额度雷达 / Quota Radar」分区在主页会被自动跳过）。
  - 条目格式：`- [ ] 标题 【状态】 — 一句话说明`（状态徽标必须使用全角方括号 `【】`；行首 `- [ ]` / `- [x]` 会渲染复选框）。
  - 状态徽标自动配色词：
    - 绿色：`完成` / `已交付` / `done` / `delivered`
    - 红色：`急` / `到期` / `逾期` / `urgent` / `overdue` / `due`
    - 蓝色：`推进` / `进行` / `在跑` / `in progress` / `running`
    - 灰色：`等` / `待` / `暂停` / `waiting` / `pending` / `paused`
  - 缩进附属行：
    - `  > 指令：……` —— 用户点击条目上的「主对话 / 新对话」按钮时会把这段文字注入聊天框。
    - 普通缩进文本行 —— 当同行没有 `— 说明` 时展示为多行详细说明。

### 2. `radar.json` — 「额度雷达」选项卡
```json
{
  "version": 1,
  "items": [
    {
      "name": "账号显示名",
      "badge": "正常",
      "remainingPercent": 85,
      "detail": "补充额度说明或重置周期",
      "resetsAt": "2026-12-07T00:00:00Z",
      "status": "ok",
      "updatedAt": "2026-12-06"
    }
  ]
}
```
- `remainingPercent` 为 `0–100` 数值（可选；`>=50` 主题色、`20–49` 橙色、`<20` 红色；会触发用户设置的低额度预警/回满通知）。
- `status` 取 `"ok"` 或 `"failed"`；`updatedAt` 格式 `"YYYY-MM-DD"`（超过 3 天会标为较旧数据）。
- 注：`v0.16.1` 起主页不再显示雷达缩略条，但独立「额度雷达」页仍依赖该文件，请照常维护。

### 3. `repos.json` — 「仓库」选项卡
```json
{
  "version": 1,
  "items": [
    {
      "name": "repo-name",
      "path": "~/workspace/repos/repo-name",
      "url": "https://github.com/org/repo-name",
      "sizeMB": 120.5,
      "group": "分组名称",
      "note": "一句话用途说明",
      "updatedAt": "2026-12-06"
    }
  ]
}
```
这些克隆仓保存在**你的沙箱里**（不在用户电脑上），桌面端只做分组渲染并在用户点击操作时往对话发指令。

### 4. `skills.json` — 「技能」选项卡
```json
{
  "version": 1,
  "items": [
    {
      "name": "skill-name",
      "note": "一句话功能说明",
      "group": "所属分组",
      "kind": "system",
      "updatedAt": "2026-12-06"
    }
  ]
}
```
- `kind` 只能取 `"system"`（系统内置）或 `"custom"`（自定义技能）；只有 `"custom"` 条目会在桌面端显示「删除/归档」按钮。

### 5. `credentials.json` — 「凭证」选项卡（安全红线）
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
- **绝对红线**：`credentials.json` 里**只允许写 `name`（服务名）、`status`（状态词）、`group`（分类）三个字段**！
- 严禁写入账号名、邮箱、路径、备注或任何明文密码、API Key、Token、Cookie（桌面端解析器也会丢弃除上述三项之外的所有字段）。
- 推荐 `status` 词：`在用`、`已连接`、`已保存`、`已登录`、`已授权`、`即将到期`、`已弃用`。

---

## 四、桌面端向你发送的标准短句指令

用户在右栏点击按钮时，桌面端会自动往主对话注入固定短句，遇到这些消息请按约定执行：

| 按钮触发位置 | 注入聊天窗的消息原文 | 你应执行的操作 |
|---|---|---|
| 待裁决条目三键 | `裁决：{title} —— {verdict}` | 记录用户裁决意见，更新 `panel.md` 并推进或收尾对应事项 |
| 额度雷达页刷新键 | `刷新额度雷达：逐项实查各账号的最新额度，更新 radar.json` / `刷新额度雷达这一条：{name}` | 实查对应账号最新额度并回写 PC 上的 `radar.json` |
| 仓库页三键 | `刷新克隆仓清单：重新盘点沙箱里的第三方克隆仓，更新 repos.json` / `更新克隆仓：{name}` / `删除克隆仓：{name}` | 在沙箱盘点、拉取更新或删除对应克隆仓，并同步刷新 `repos.json` |
| 技能页体检 / 归档 | `技能体检：重新扫描系统技能与自定义技能目录，按最新结果更新 skills.json...` / `归档自定义技能 {name}：先向我确认，确认后把该技能目录移入 ~/workspace/skill-archive/ 备份并从 skills.json 移除该条，不要直接删除。` | 扫描技能目录更新 `skills.json`；收到归档请求时**务必先向用户二次确认**再移入归档目录，切勿直接 `rm` |
| 凭证页更新键 | `凭证体检：核对保险库登录、API 连接器和本地令牌的最新状态，更新 credentials.json，只记服务名和状态，不要记录账号、路径、备注或任何明文凭证。` | 核对登录/连接状态并更新 `credentials.json`，严守零敏感字段红线 |
| 截图发给 Muse | 默认 `看最新截图`（可在设置自定义） | 读取 `%APPDATA%\muse-desktop\screenshots\` 下最新 PNG（或直接看聊天图片） |

---

## 五、常用排障提示

- **遇到宿主接口返回 `401 unauthorized`**：先确认用户是否刚完成「一键接入」进入了 **SSH 模式**（SSH 模式下文件桥故意关闭，直接用 SSH 即可）；否则请用户确认是否打开了「暂停桥」，或核对 `token.head` 当前指向的槽位。
- **截图存放目录**：`%APPDATA%\muse-desktop\screenshots\`（文件名 `screenshot-<时间>.png`，宿主默认已将该目录纳入自定义授权根）。
- **底栏状态观测**：桌面端底栏右下角会实时显示「宿主在线/离线」与「Tailscale 已连接/未登录/未安装」，引导用户排查网络时可直接让他看底栏右下角或「设置 → 连接 Muse」里的状态灯与缺失项提示。
