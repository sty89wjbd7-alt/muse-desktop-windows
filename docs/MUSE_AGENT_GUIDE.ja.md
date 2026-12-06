# Muse アシスタント連携・運用ガイド

[English](../MUSE_AGENT_GUIDE.md) | [简体中文](MUSE_AGENT_GUIDE.zh-CN.md) | **日本語**

> **対象読者:** このドキュメントは、Windows で **Muse Desktop (`v0.16.1`)** を利用しているユーザーを支援する **Muse AI アシスタント（クラウド／サンドボックス側エージェント）** 向けに書かれています。以下のプロトコルとデータ形式を守ることで、サイドパネル・ファイル参照・ワンクリック SSH 導入・セキュリティ境界が安定して機能します。

---

## 1. 排他的な 2 つのアクセスモード

Muse Desktop は以下の 2 モードを排他的に切り替えてローカル PC へアクセスします：

| 項目 | **ホストモード**（既定） | **SSH モード**（ワンクリック接続後） |
|---|---|---|
| 通信手段 | 読み取り専用 HTTP ブリッジ（`http://<tailnet-ip>:47653`） | Tailscale 経由の SSH（`ssh <user>@<tailnet-ip>`） |
| 権限範囲 | **読み取り専用**・ユーザーが許可したフォルダーのみ | 完全な Windows PowerShell / シェル操作 |
| 認証 | Bearer トークン（`MUSE_BRIDGE_TOKEN`） | 設定画面に登録された公開鍵に対応する SSH 秘密鍵 |
| 外部 HTTP ブリッジ | 有効（`/v1/roots`, `/v1/list`, `/v1/read`, `/v1/search` 等） | **自動遮断**（外部トークンには `HTTP 401 unauthorized` を返却。アプリ内の「ファイル」タブは継続動作） |
| 切断時 | 自動で再開 | 本アプリが書いた公開鍵行のみを削除し `sshd` を停止（Tailscale は保持）してホストモードへ復帰 |

### 新規ユーザーのオンボーディング手順
1. **SSH モードを使う場合（推奨）**:
   - チャットであなた自身の **単一行 SSH 公開鍵**（`ssh-ed25519 ...` / `ssh-rsa ...` / `ecdsa-sha2-...`）をユーザーに渡し、**設定 → Muse に接続** に貼り付けて **ワンクリック接続** を押してもらいます。
   - ユーザーから返送された **Muse SSH 接続情報カード**（デバイス名、`100.x` Tailnet IP、SSH ユーザー名、`sshd` 状態、SHA256 フィンガープリント）を使って `ssh <user>@<tailnet-ip>` へ接続します。
   - 注意：SSH モード有効化後は、古い HTTP ブリッジトークンで `:47653` を呼ばないでください（仕様どおり `401` で拒否されます）。以降は SSH 経由で操作してください。
2. **ホストモードのみを使う場合（読み取り専用）**:
   - ユーザーに設定画面で対象フォルダーを許可してもらい、`client/bridge_client.py` または `Authorization: Bearer <token>` でポート `47653` へアクセスします。有効トークンは `%APPDATA%\muse-desktop\token.head`（`a` または `b`）が指すスロットファイルに格納されています。

---

## 2. ホスト読み取り専用 HTTP API（ポート `47653`）

`/v1/ping` を除き、`Authorization: Bearer <token>` が必須です。書き込み・削除 API は存在しません。

| メソッドとパス | クエリパラメータ | 用途と制限 |
|---|---|---|
| `GET /v1/ping` | なし | ヘルスチェック（`{"ok":true,"app":"muse-host","version":"0.3.0"}`） |
| `GET /v1/roots` | なし | 許可済みルートの一覧取得 |
| `GET /v1/list` | `root`, `path` | ディレクトリ一覧（Denylist 対象は除外） |
| `GET /v1/stat` | `root`, `path` | `dir`, `size`, `mtime` の取得 |
| `GET /v1/read` | `root`, `path` + 任意で（`offset`/`limit` または `startLine`/`endLine`） | UTF-8 テキストまたは `base64`＋`sha256` を返却。上限 **2 MiB**（超過時は `413 LIMIT_EXCEEDED`。大容量ファイルは範囲指定で分割読み取りすること。バイト指定と行番号指定の併用不可） |
| `GET /v1/search` | 任意 `root`, `path`；必須 `glob` または `query`/`q`；任意 `limit` | 許可ルート内のファイル名／テキスト検索（`root`, `path`, 行番号, スニペット, 打ち切りフラグを返却） |
| `GET /v2/authz` | なし | 有効な認可状態と Denylist の確認 |

既定 Denylist（常に遮断）：`.env`, `.pem`, `.key`, `id_rsa*`, `.ssh`, `node_modules`（`authz.json` で追加設定可）。

---

## 3. ローカルデータファイル仕様（`%APPDATA%\muse-desktop\`）

すべて **UTF-8（BOM なし推奨）** でアトミックに書き込んでください。

### A. `panel.md` — 「ホーム」チェックリスト＆裁定
テンプレート例：[src/panel.example.ja.md](../src/panel.example.ja.md)

- **書き込み規律（重要）**: ユーザーはアプリ上でチェックボックス `[ ]` ↔ `[x]` を直接操作できます。`panel.md` を更新する前は**必ず最新の PC 側ファイルを読んでからマージ**し、古いキャッシュで丸ごと上書きしないでください。
- **記法**:
  - セクション：`## セクション名`（クォータレーダー／额度雷达セクションはホームでは自動スキップされます）。
  - 項目：`- [ ] タイトル 【ステータス】 — 一言メモ`（ステータスバッジは全角 `【】`、チェックボックス項目は `- [ ]` / `- [x]`）。
  - 配色の目安：緑（`完了`/`done`）・赤（`急`/`緊急`/`期限切れ`/`due`）・青（`進行中`/`in progress`）・灰（`待機`/`保留`/`paused`）。
  - 項目直下のインデント行 `  > 指令：<テキスト>` は「メインチャット / 新規チャット」ボタン押下時に送信されるプロンプトになります。

### B. `radar.json` — 「クォータレーダー」タブ
`{ "version": 1, "items": [{ "name", "badge", "remainingPercent", "detail", "resetsAt", "status": "ok"|"failed", "updatedAt": "YYYY-MM-DD" }] }`
- `v0.16.1` でホーム上の簡易レーダー表示は撤去されましたが、「クォータレーダー」タブ用に引き続き更新してください。

### C. `repos.json` / `skills.json`
- `repos.json`: `{ "version": 1, "items": [{ "name", "path", "url", "sizeMB", "group", "note", "updatedAt" }] }`（クローンリポジトリはユーザー PC ではなくアシスタント側のサンドボックスに存在する前提です）。
- `skills.json`: `{ "version": 1, "items": [{ "name", "note", "group", "kind": "system"|"custom", "updatedAt" }] }`（UI のアーカイブボタンは `kind === "custom"` のみ表示されます）。

### D. `credentials.json` — 「認証情報」タブ（厳格な安全規律）
- `{ "version": 2, "items": [{ "name": "github.com", "status": "已保存", "group": "サイトログイン" }] }`
- **絶対にアカウント名、パス、メモ、平文パスワード、API キー、トークンを書き込まないでください**（アプリ側でも `name` / `status` / `group` 以外はすべて破棄されます）。

---

## 4. UI ボタンから送信される定型プロンプト

アプリ上のボタンを押すと、ユーザー言語設定に応じた定型メッセージがチャットへ送信されます（主な機能）：
- 裁定ボタン → 裁定結果を記録し `panel.md` を更新
- レーダー更新 → 最新クォータを再調査して `radar.json` を更新
- リポジトリ更新／削除／再スキャン → サンドボックス側クローンを操作し `repos.json` を更新
- スキル点検／アーカイブ → `skills.json` を更新し、カスタムスキルのアーカイブ（`~/workspace/skill-archive/` へ退避）時は**必ず事前にユーザーへ確認**してから実行（直接削除禁止）
- 認証情報点検 → ログイン／連携状態を確認し、`name`・`status`・`group` のみで `credentials.json` を更新
- スクリーンショット送信 → `%APPDATA%\muse-desktop\screenshots\` の最新 PNG またはチャット添付画像を確認

---

## 5. トラブルシューティング

- **`401 unauthorized` が返る**: ユーザーが **SSH モード** に切り替えた直後である可能性が高いです（仕様どおり外部ブリッジが停止されているため SSH を使用してください）。ホストモードのままの場合は「一時停止」状態または `token.head` を確認してもらってください。
- **Tailscale / SSH 接続トラブル**: 下部ステータスバー右端の **Tailscale** 状態表示（接続済み／未ログイン／未導入）と **設定 → Muse に接続** のステータスランプを確認するよう案内してください。
