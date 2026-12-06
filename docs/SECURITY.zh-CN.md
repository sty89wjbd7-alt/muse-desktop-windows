# 安全策略

[English](../SECURITY.md) | **简体中文** | [日本語](SECURITY.ja.md)

## 安全模型与信任边界

Muse Desktop 在为 AI 助理提供本机上下文的同时，尽量收窄本地攻击面：

1. **隔离的 `muse.ai` 视图**：内嵌 `muse.ai` 运行在独立的 `WebContentsView` 中，未开启 Node 集成，也无法访问桌面端内部 IPC 接口。
2. **只读宿主文件桥（`MuseHost`，端口 `47653`）**：
   - **网络监听范围**：`MuseHost` 绑定 `0.0.0.0:47653`（监听所有网络接口、同一局域网内可达），安全边界依赖常量时间 Bearer 令牌校验、显式授权根目录限定与敏感路径 Denylist。
   - **无写入 / 删除接口**：HTTP 接口仅提供列表、分段读取、搜索、文件状态与授权查询，令牌轮换由本机侧触发维护。
   - **Bearer 令牌鉴权（A/B 双槽位）**：每次文件访问都需要经过常量时间校验的 Bearer 令牌（`token.head` → `token.slot-a` / `token.slot-b`）。
   - **严格目录越界拦截**：所有路径经 `filepath.EvalSymlinks` 解析并比对显式授权的根目录，拒绝 `..` 穿越与符号链接逃逸。
   - **敏感路径默认 Denylist**：内置屏蔽 `.env`、`.pem`、`.key`、`id_rsa*`、`.ssh` 与 `node_modules`（可在 `authz.json` 追加规则）。
   - **单次上限与审计日志**：单次响应硬上限 `2 MiB`，所有访问均记入 `%APPDATA%\muse-desktop\invocations.jsonl`（超过 `5 MiB` 自动轮转，保留 `3` 个归档）。

## 模式互斥（宿主模式 vs. SSH 模式）

当「一键接入 Muse」成功切入 **SSH 模式** 后：

- **对外部桥令牌关闭（`401 unauthorized`）**：`/v1/roots`、`/v1/list`、`/v1/read`、`/v1/search`、`/v1/stat` 与 `/v2/authz` 对原外部桥令牌一律返回 `401`（且界面在 SSH 模式下锁定禁止轮换外部令牌）。
- **保留应用自用**：宿主进程继续驻留并由主进程持有新切换的本地槽位令牌，桌面端「文件」页与 `/v1/ping` 探活正常可用。
- **界面联锁**：SSH 模式下禁止在界面单独关闭「暂停桥」，必须通过「断开连接」退出 SSH 模式。
- **断开恢复**：经用户二次确认断开后，仅移除本应用写入的那一行公钥并停用 `sshd`（保留 Tailscale 不卸载），自动恢复 **宿主模式**。

## 一键接入 SSH 安全承诺

- **仓库零预置密钥**：源码仓不预置任何真实公钥或私钥；用户粘贴的 `ssh-ed25519` / `ssh-rsa` / `ecdsa-sha2-*` 单行公钥仅保存在本地 `settings.json`，并以**无 BOM UTF-8** 写入 `%ProgramData%\ssh\administrators_authorized_keys`。
- **严格 ACL 收紧**：使用与系统语言无关的 Well-Known SID 执行：
  `icacls <file> /inheritance:r /grant:r "*S-1-5-32-544:(F)" /grant:r "*S-1-5-18:(F)"`（仅 Administrators 与 SYSTEM 完全控制，关闭继承）。
- **UAC 明示提权与浏览器自主登录**：管理员操作（OpenSSH 安装、写公钥设 ACL、启停 `sshd`）一律走系统 UAC；Tailscale 安装包仅从 `https://pkgs.tailscale.com/stable/tailscale-setup-latest.exe`（且重定向严格限定 `https:` + `tailscale.com` 域名）下载，登录仅拉起用户浏览器，应用从不接触密码。

## 「凭证」选项卡安全红线

- 仅只读解析并展示本地 `credentials.json` 中的白名单字段（`name`、`status`、`group`）。
- 绝不存储、显示、打印或读取账号、路径、备注或任何明文密码、密钥、Token，应用内无任何 `type="password"` 输入框。

## 漏洞反馈

如发现安全隐患或疑似漏洞，**请勿**在公开 Issue 中附带真实令牌或可利用细节，请通过 GitHub Security Advisories 私下提交复现步骤与影响说明。
