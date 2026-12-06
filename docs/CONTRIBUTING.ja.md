# コントリビューションガイド（Muse Desktop）

[English](../CONTRIBUTING.md) | [简体中文](CONTRIBUTING.zh-CN.md) | **日本語**

Muse Desktop への貢献を歓迎します！

## 開発環境のセットアップ

- **Node.js** 18 以上（`npm install`）
- **Go** 1.22 以上（任意：`native/host` の変更時のみ）
- **Rust / Cargo**（任意：Windows で `native/muse-capture` をビルドする場合のみ）

プルリクエストを作成する前に、必ず全テストスイートを実行してください：

```powershell
npm test
# node test/run-all.js と同等です
```

## コーディング＆UI ガイドライン

1. **3 言語ローカライズ（`src/locales.js`）**:
   - UI に表示されるすべての文言は `src/locales.js` に登録し、**中国語（`zh`）**・**英語（`en`）**・**日本語（`ja`）** の 3 言語および `{プレースホルダー}` を完全に揃えてください。
   - HTML 内のインライン `<script>`（`src/shell.html`、`src/capture.html`、`src/pin-shot.html`）には**中国語文字をハードコードしないでください**（コメント含む。`test/v015-i18n.test.js` が検証します）。必ず `T("key")` または `data-i18n*` を使用してください。
2. **プライバシー・機密情報管理**:
   - 個人用ランタイムデータ（`settings.json`、`authz.json`、`panel.md`、`radar.json`、`repos.json`、`skills.json`、`credentials.json`、`commands.json`、`src/build-config.json`）は絶対にコミットしないでください。
   - プライベートリポジトリ URL、Tailscale IP、ローカルユーザー名、トークン、実 SSH 公開鍵を `src/` や `test/` にハードコードしないでください。リポジトリリンクは `src/app-config.js`（`MUSE_REPO_URL` または追跡対象外の `src/build-config.json`）で設定します。
3. **アーキテクチャ境界**:
   - 純粋なロジックは独立モジュール（`src/oneclick-connect.js`、`src/toolbar-chips.js`、`src/app-config.js`、`src/radar.js` など）に分離し、依存性注入で単体テスト可能に保ってください。
   - `muse.ai` の Web API 改変やテレメトリー送信は行わないでください。
   - `<input type="password">` や平文の認証情報保存を追加しないでください。
4. **レイアウトジオメトリの保護**:
   - メインプロセスが `#chat-area` の実測矩形からネイティブチャットビューの位置を計算しているため、`src/shell.html` の `#chat-area`・`#mainrow`・`#toolbar`・`#panel` のレイアウト構造は維持してください。

## PR チェックリスト

- [ ] `npm test`（`node test/run-all.js`）で全テストが成功する
- [ ] `src/locales.js` の 3 言語キーおよびプレースホルダーが一致している
- [ ] 変更した JS ファイルが `node -c` 構文チェックを通過する
- [ ] 個人パス・プライベート IP・トークン・実 SSH 鍵が含まれていない
