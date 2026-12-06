<div align="center">

# Muse Desktop

**`muse.ai` のための非公式 Windows デスクトップコンパニオン — サイドワークスペース、ネイティブ HDR スクリーンショット＆注釈、読み取り専用ローカルファイルブリッジ、ワンクリック Tailscale + OpenSSH 接続。**

[English](README.md) | [简体中文](README.zh-CN.md) | **日本語**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform: Windows](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6.svg)](#-ビルドと実行)
[![Version](https://img.shields.io/badge/Version-0.16.1-d97757.svg)](docs/CHANGELOG.ja.md)

</div>

---

> **免責事項:** Muse Desktop はコミュニティによる非公式の Windows デスクトップラッパー兼ローカルコンパニオンです。公式 `muse.ai` Web UI を独立したビュー内に表示するだけであり、API の改変や認証情報の収集は行いません。Muse 公式とは一切関係ありません。

## 主な機能

Muse Desktop は、埋め込み `muse.ai` チャットビュー、テーマ連動型サイドパネル、およびローカル専用 Go ホスト（`MuseHost`）を組み合わせ、Windows 上で安全なローカル作業環境を提供します。

- **埋め込みチャット＆クイックチャット**: `muse.ai` を永続ログイン状態（`persist:muse`）で組み込み、トレイ常駐、グローバルホットキー（`Ctrl+Alt+M`）、チャットテーマ色への自動追従（`theme-probe`）に対応。
- **排他的な 2 つのアクセスモード**:
  - **ホストモード（既定）**: すべてのネットワークインターフェース（`0.0.0.0:47653`、同一 LAN および Tailnet から到達可能）で待ち受ける読み取り専用 HTTP ブリッジ。ローテーション Bearer トークン認証、明示的な許可ルート制限、シンボリックリンク脱出検証、機密ファイル Denylist によって保護されます。
  - **SSH モード（設定の「ワンクリック接続」）**: 6 ステップのガイド付きセットアップ（Tailscale 検出・公式インストーラー導入、ブラウザ経由のログイン、UAC 経由の Windows `OpenSSH.Server` 有効化、BOM なし UTF-8 での公開鍵書き込み＋`icacls` 厳格 ACL 設定、`sshd` 自動起動＆ポート 22 確認、接続情報カード生成）。接続完了後は外部向けファイルブリッジを自動で停止し、切断時に自動復旧します。
- **ネイティブ HDR スクリーンショット＆注釈**: Rust 製ネイティブキャプチャ（`muse-capture`）により HDR の白飛びを sRGB 補正し、枠線・矢印・ペン・モザイク注釈、最前面固定ビューア、自動クリーンアップを備えます。
- **折りたたみ式サイドパネル**:
  - **ホーム**: Markdown 駆動のチェックリスト（`panel.md`）による進捗・裁定管理、メイン／新規チャットへのプロンプト送信、ローカルホスト制御。
  - **クォータレーダー**: `radar.json` を用いた複数アカウントの残量可視化と通知。
  - **ファイル**: ローカルホスト経由のディレクトリ参照とテキスト／画像（PNG・JPG・WebP）プレビュー。
  - **リポジトリ / スキル / 認証情報**: `repos.json`、`skills.json`、ステータス専用の `credentials.json`（パスワード等の平文は一切保存・表示しません）の読み取り専用ビュー。
  - **ログ**: `invocations.jsonl` に記録されたファイルアクセス監査ログの閲覧とフィルタリング。
  - **設定**: ワンクリック SSH 接続、フォルダー許可、ホットキー、クリーンアップ方針、表示言語の切り替え。
- **中央配置の下部ツールバー**: キャプチャ、最新ショット、定型文ドロワー（`commands.json`）、ワンショットクリップボード送信（`Ctrl+Alt+Q`）、クイックリンク、**許可フォルダー** ポップオーバー（重複排除チップ＋本日の読み取り回数）、ホスト＆3 状態 **Tailscale** インジケーター、テーマピッカー、バージョンロールバック。
- **3 言語 UI（日本語 / 简体中文 / English）**: システム言語の自動判定および再起動不要の即時切り替えに対応（`src/locales.js`）。

## スクリーンショット

**ホーム** — Markdown チェックリストパネル（`panel.md`）とローカル状態：

![ホームパネル](docs/screenshots/home-panel.png)

**クォータレーダー** — アカウントクォータの概要：

![クォータレーダー](docs/screenshots/quota-radar.png)

**リポジトリ一覧** — ローカルリポジトリのインベントリ：

![リポジトリ](docs/screenshots/repos.png)

**スキル** — インストール済みスキル一覧：

![スキル](docs/screenshots/skills.png)

## アーキテクチャ

```text
+-------------------------------------------------------------------+
| Electron シェル (src/main.js + src/shell.html)                    |
|  +---------------------------+  +------------------------------+  |
|  | 埋め込み muse.ai ビュー   |  | サイドパネル (300-680px)     |  |
|  | (分離 WebContentsView)    |  | ホーム/レーダー/ファイル/    |  |
|  |                           |  | リポジトリ/スキル/認証/ログ  |  |
|  +---------------------------+  +------------------------------+  |
|  中央下部ツールバー (キャプチャ | 定型文 | 許可ポップ | 状態)     |
+------------------------------------+------------------------------+
                                     | ローカル IPC + A/B トークン
                                     v
+-------------------------------------------------------------------+
| MuseHost (native/host/main.go, ポート 47653)                      |
| - 読み取り専用 HTTP API: /v1/roots, /v1/list, /v1/read, /v1/search|
| - realpath ルート制限 + 機密パス Denylist                         |
| - invocations.jsonl 監査ログローテーション (5 MiB, 3 アーカイブ)  |
+-------------------------------------------------------------------+
```

## ビルドと実行

### 動作要件

- **Windows 10 / 11 (x64)**
- **Node.js** 18 以上（実行・パッケージング・テスト用）
- **Go** 1.22 以上（`native/host` を再ビルドする場合のみ）
- **Rust / Cargo**（`native/muse-capture` を再ビルドする場合のみ）

### 開発とテスト

```powershell
git clone <your-repo-url>
cd muse-desktop
npm install
npm test      # 全 13 スイートの自動テストを実行（純粋な Node.js）
npm start     # Electron で Muse Desktop を起動
```

### パッケージビルド

```powershell
# 任意: ネイティブ HDR キャプチャヘルパーを再ビルド
npm run build:capture

# 任意: Go 製ファイルホストを再ビルド
go build -C native -o ../MuseHost.exe ./host

# dist/ に Windows NSIS インストーラーおよびポータブル版をビルド
npm run dist
```

### 任意のリポジトリ URL 設定

公開ビルドでは、リポジトリ URL が未設定の場合に下部ツールバーの GitHub アイコンを自動的に非表示にします（`src/app-config.js`）。以下の優先順で指定できます。

1. `%APPDATA%\muse-desktop\settings.json` 内の `repoUrl`
2. 環境変数 `MUSE_REPO_URL`
3. Git 追跡対象外の `src/build-config.json`:
   ```json
   {
     "repoUrl": "https://github.com/your-org/muse-desktop"
   }
   ```

## ローカルデータディレクトリ

設定や各種ローカルデータは `%APPDATA%\muse-desktop\` に保存されます（すべてローカル専用であり Git には含まれません）。

| ファイル | 用途 |
|---|---|
| `settings.json` | アプリ設定、ホットキー、言語、保持ポリシー、カスタムルート設定 |
| `authz.json` | `MuseHost` と共有される有効な読み取り専用フォルダー許可設定 |
| `panel.md` | 「ホーム」タブに表示される Markdown チェックリスト |
| `radar.json` | 「クォータレーダー」タブの残量データ |
| `repos.json` | 「リポジトリ」タブの一覧データ |
| `skills.json` | 「スキル」タブの一覧データ |
| `credentials.json` | 「認証情報」タブのステータス概要（機密の平文は含みません） |
| `commands.json` | 定型文ドロワーのコマンド一覧 |
| `invocations.jsonl` | ファイルブリッジの全アクセス監査ログ |

## ホストモードと SSH モードの排他制御

1. **ホストモード**: `MuseHost` は Bearer トークン認証付きで読み取り専用 API を提供します（`client/bridge_client.py` は `MUSE_BRIDGE_URL=http://<tailnet-ip>:47653` および `MUSE_BRIDGE_TOKEN` を用いる Python サンプルクライアントです）。
2. **SSH モード**: ワンクリック接続が完了すると、外部向けトークンスロットが切り離され `authz.paused = true` が設定されるため、外部ブリッジリクエストは `401 unauthorized` となります。一方、デスクトップアプリ自身の「ファイル」タブは引き続き `MuseHost` を利用できます。
3. **切断時**: 確認ダイアログ後に本アプリが書き込んだ公開鍵行のみを削除し、`sshd` を停止して **ホストモード** に自動復帰します（Tailscale 本体は削除しません）。

詳細なセキュリティ境界とエンドポイント制御については [日本語セキュリティポリシー](docs/SECURITY.ja.md) をご参照ください。

## ドキュメント

- **ユーザーマニュアル**: [English](USER_MANUAL.en.md) | [简体中文](USER_MANUAL.md) | [日本語](USER_MANUAL.ja.md)
- **Muse アシスタント向け連携ガイド**: [English](MUSE_AGENT_GUIDE.md) | [简体中文](docs/MUSE_AGENT_GUIDE.zh-CN.md) | [日本語](docs/MUSE_AGENT_GUIDE.ja.md)
- **セキュリティポリシー**: [English](SECURITY.md) | [简体中文](docs/SECURITY.zh-CN.md) | [日本語](docs/SECURITY.ja.md)
- **コントリビューションガイド**: [English](CONTRIBUTING.md) | [简体中文](docs/CONTRIBUTING.zh-CN.md) | [日本語](docs/CONTRIBUTING.ja.md)
- **変更履歴**: [English](CHANGELOG.md) | [简体中文](docs/CHANGELOG.zh-CN.md) | [日本語](docs/CHANGELOG.ja.md)

## ライセンス

[MIT License](LICENSE) の下で公開されています。
