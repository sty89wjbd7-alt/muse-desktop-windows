"use strict";
// UI string dictionary for Muse Desktop (zh / en / ja).
// Works as a CommonJS module (main process) and as a plain <script> (renderer pages: window.MuseLocales).
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.MuseLocales = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const LANGS = ["zh", "en", "ja"];
  const FALLBACK = "en";

  // [key, 简体中文, English, 日本語]
  const ROWS = [
    // ---- tabs / panel chrome ----
    ["tab.home", "主页", "Home", "ホーム"],
    ["tab.radar", "额度雷达", "Quota radar", "クォータレーダー"],
    ["tab.files", "文件", "Files", "ファイル"],
    ["tab.repos", "仓库", "Repos", "リポジトリ"],
    ["tab.skills", "技能", "Skills", "スキル"],
    ["tab.credentials", "凭证", "Credentials", "認証情報"],
    ["tab.journal", "日志", "Log", "ログ"],
    ["tab.settings", "设置", "Settings", "設定"],
    ["capture.btn", "框选截图给 Muse 看", "Capture a region for Muse", "範囲を選んで Muse に見せる"],
    ["panel.collapse", "收起面板", "Collapse panel", "パネルを閉じる"],
    ["panel.expandTitle", "展开面板", "Expand panel", "パネルを開く"],
    ["panel.expandHandle", "‹ 面板", "‹ Panel", "‹ パネル"],
    ["panel.onlyUndone", "仅看未完成", "Unfinished only", "未完了のみ"],
    ["panel.openExternal", "外部编辑 panel.md", "Edit panel.md externally", "panel.md を外部で編集"],
    ["panel.openExternalTip", "用系统默认编辑器打开 panel.md", "Open panel.md in the default editor", "既定のエディターで panel.md を開く"],
    ["panel.templateHint", "未检测到清单文件，当前显示示例模板。请将清单写到：{path}", "No checklist file found; showing the sample template. Write your checklist to: {path}", "チェックリストファイルが見つかりません。サンプルテンプレートを表示中です。次の場所に書き込んでください：{path}"],
    ["panel.defaultSection", "清单", "Checklist", "リスト"],
    ["panel.sampleTitle", "今日清单", "Today's checklist", "今日のリスト"],
    ["panel.templateChk", "示例模板仅作预览，创建 panel.md 后可勾选保存", "Sample template is preview-only; create panel.md to tick and save", "サンプルテンプレートはプレビューのみです。panel.md を作成するとチェックを保存できます"],
    ["panel.mainBtn", "主对话", "Main chat", "メインチャット"],
    ["panel.mainTip", "发到主对话", "Send to the main chat", "メインチャットに送信"],
    ["panel.newBtn", "新对话", "New chat", "新規チャット"],
    ["panel.newTip", "新开对话发送", "Send in a new chat", "新しいチャットで送信"],
    ["panel.warn.invalidLast", "清单格式有问题，显示的是上一版", "The checklist has a format problem; showing the previous version", "リストの形式に問題があります。前のバージョンを表示中です"],
    ["panel.warn.invalidTemplate", "清单格式有问题，暂显示模板示例", "The checklist has a format problem; showing the sample template for now", "リストの形式に問題があります。当面はサンプルテンプレートを表示します"],
    ["common.items", "{n} 项", "{n} items", "{n} 件"],
    ["common.item", "{n} 项", "{n} item", "{n} 件"],
    ["common.itemsPartial", "{v}/{n} 项", "{v}/{n} items", "{v}/{n} 件"],
    ["verdict.prompt", "裁决：{title} —— {verdict}", "Verdict: {title} — {verdict}", "裁定：{title} — {verdict}"],
    ["verdict.agree", "同意", "Approve", "承認"],
    ["verdict.defer", "暂缓", "Defer", "保留"],
    ["verdict.remove", "移除", "Remove", "削除"],

    // ---- home ----
    ["home.localStatus", "本地状态", "Local status", "ローカル状態"],
    ["home.hostLoading", "宿主状态读取中…", "Reading host status…", "ホスト状態を取得中…"],
    ["home.hostRunning", "平台宿主运行中 · 端口 47653 · 界面关了也能读文件", "Platform host running · port 47653 · files stay readable even with the UI closed", "プラットフォームホスト稼働中 · ポート 47653 · UI を閉じてもファイルを読めます"],
    ["home.hostRunningPaused", "平台宿主运行中 · 端口 47653 · ", "Platform host running · port 47653 · ", "プラットフォームホスト稼働中 · ポート 47653 · "],
    ["home.bridgePaused", "外部桥已暂停", "external bridge paused", "外部ブリッジは一時停止中"],
    ["home.hostDown", "平台宿主未运行（到设置页点“拉起宿主”）", "Platform host is not running (use “Start host” on the Settings tab)", "プラットフォームホストは停止中です（設定タブの「ホストを起動」を押してください）"],
    ["home.lastRead", "最近读取：{time} {path} {mark}", "Last read: {time} {path} {mark}", "直近の読み取り：{time} {path} {mark}"],
    ["home.noReads", "暂无读取记录", "No reads recorded yet", "読み取り記録はまだありません"],
    ["home.todayReads", "今日读取：{n} 次", "Reads today: {n}", "本日の読み取り：{n} 回"],
    ["bridge.pauseHome", "暂停桥（拦截外部桥请求，本地文件页可用）", "Pause bridge (blocks external bridge requests; the local Files tab still works)", "ブリッジを一時停止（外部リクエストを遮断、ローカルのファイルタブは利用可）"],
    ["bridge.pauseSettings", "暂停桥（拦截外部桥令牌，本地「文件」页不受影响）", "Pause bridge (rejects external bridge tokens; the local Files tab is unaffected)", "ブリッジを一時停止（外部トークンを拒否、ローカルの「ファイル」タブは影響なし）"],
    ["bridge.toastPaused", "已暂停外部桥（本地文件页可用）", "External bridge paused (local Files tab still works)", "外部ブリッジを一時停止しました（ローカルのファイルタブは利用可）"],
    ["bridge.toastResumed", "已恢复外部桥", "External bridge resumed", "外部ブリッジを再開しました"],
    ["chip.pausedLabel", "{name} · 已暂停", "{name} · Paused", "{name} · 一時停止中"],
    ["chip.resumeTip", "点击恢复授权「{name}」", "Click to resume authorization for “{name}”", "クリックで「{name}」の許可を再開"],
    ["chip.pauseTip", "点击暂停授权「{name}」", "Click to pause authorization for “{name}”", "クリックで「{name}」の許可を一時停止"],
    ["chip.toastPaused", "已暂停授权：{name}", "Authorization paused: {name}", "許可を一時停止しました：{name}"],
    ["chip.toastResumed", "已恢复授权：{name}", "Authorization resumed: {name}", "許可を再開しました：{name}"],
    ["chip.toggleFail", "切换授权失败", "Failed to toggle authorization", "許可の切り替えに失敗しました"],
    ["chip.authorizedPrefix", "已授权：", "Authorized: ", "許可済み："],
    ["chip.noneWord", "无", "none", "なし"],
    ["panel.missing", "panel.md 尚不存在，已打开数据目录", "panel.md does not exist yet; opened the data folder", "panel.md はまだ存在しません。データフォルダーを開きました"],
    ["panel.openFail", "打开失败：{msg}", "Failed to open: {msg}", "開けませんでした：{msg}"],

    // ---- radar ----
    ["radar.queryNow", "现在查询", "Query now", "今すぐ照会"],
    ["radar.parseErr", "解析异常", "Parse error", "解析エラー"],
    ["radar.noData", "暂无数据", "No data", "データなし"],
    ["radar.empty", "未检测到 radar.json，可点击上方「现在查询」让 Muse 实查刷新，或将数据写入：{path}", "radar.json not found. Click “Query now” above to have Muse refresh it, or write data to: {path}", "radar.json が見つかりません。上の「今すぐ照会」で Muse に更新させるか、次の場所にデータを書き込んでください：{path}"],
    ["radar.queryFailed", "查询失败", "Query failed", "照会失敗"],
    ["radar.refreshOne", "刷新这一条：{name}", "Refresh this one: {name}", "この項目を更新：{name}"],
    ["radar.stale", "（数据较旧）", " (stale data)", "（データが古い）"],
    ["radar.updatedAt", "更新于 {date}", "Updated {date}", "{date} に更新"],
    ["radar.ago", "{rel}更新", "Updated {rel}", "{rel}に更新"],
    ["radar.justNow", "刚刚更新", "Just updated", "たった今更新"],
    ["radar.resetPending", "已重置，待刷新", "Reset; awaiting refresh", "リセット済み、更新待ち"],
    ["radar.resetIn", "距重置还剩 {rel}", "Resets in {rel}", "リセットまで {rel}"],
    ["radar.lastFailed", "最近一次查询失败", "Last query failed", "直近の照会は失敗"],
    ["dur.min", "{m} 分", "{m} min", "{m} 分"],
    ["dur.hourMin", "{h} 小时 {m} 分", "{h} h {m} min", "{h} 時間 {m} 分"],
    ["prompt.radarRefresh", "刷新额度雷达：逐项实查各账号的最新额度，更新 radar.json", "Refresh the quota radar: check each account's latest quota one by one and update radar.json", "クォータレーダーを更新：各アカウントの最新クォータを 1 件ずつ確認し、radar.json を更新してください"],
    ["prompt.radarRefreshOne", "刷新额度雷达这一条：{name}", "Refresh this quota radar entry: {name}", "クォータレーダーのこの項目を更新：{name}"],
    ["radar.notifyLowTitle", "Muse 额度预警：{name}", "Muse quota warning: {name}", "Muse クォータ警告：{name}"],
    ["radar.notifyLowBody", "剩余额度已降至 {pct}%（低于阈值 {threshold}%）", "Remaining quota dropped to {pct}% (below the {threshold}% threshold)", "残りクォータが {pct}% に低下しました（しきい値 {threshold}% 未満）"],
    ["radar.notifyFullTitle", "Muse 额度已回满：{name}", "Muse quota restored: {name}", "Muse クォータが回復：{name}"],
    ["radar.notifyFullBody", "剩余额度已恢复至 100%", "Remaining quota is back to 100%", "残りクォータが 100% に回復しました"],

    // ---- repos ----
    ["repos.loading", "加载中…", "Loading…", "読み込み中…"],
    ["repos.refresh", "刷新清单", "Refresh list", "一覧を更新"],
    ["repos.summary", "共 {n} 个 · 合计 {size}", "{n} repos · {size} total", "{n} 件 · 合計 {size}"],
    ["repos.summaryOne", "共 1 个 · 合计 {size}", "1 repo · {size} total", "1 件 · 合計 {size}"],
    ["repos.emptyNoFile", "未检测到仓库清单文件，可点击上方「刷新清单」让 Muse 盘点沙箱克隆仓，或将 JSON 写到：{path}", "No repo list file found. Click “Refresh list” above to have Muse inventory the sandbox clones, or write the JSON to: {path}", "リポジトリ一覧ファイルが見つかりません。上の「一覧を更新」で Muse にサンドボックスのクローンを集計させるか、次の場所に JSON を書き込んでください：{path}"],
    ["repos.emptyList", "清单中暂无克隆仓记录。", "The list has no cloned repos yet.", "一覧にクローンの記録はまだありません。"],
    ["repos.ungrouped", "未分组", "Ungrouped", "未分類"],
    ["repos.groupCount", "{n} 个 · {size}", "{n} · {size}", "{n} 件 · {size}"],
    ["repos.tipPath", "路径：{v}", "Path: {v}", "パス：{v}"],
    ["repos.tipUpdated", "更新：{v}", "Updated: {v}", "更新：{v}"],
    ["repos.ghTip", "在浏览器打开仓库页面", "Open the repo page in your browser", "ブラウザーでリポジトリのページを開く"],
    ["repos.updateBtn", "更新", "Update", "更新"],
    ["repos.deleteBtn", "删除", "Delete", "削除"],
    ["prompt.repoUpdate", "更新克隆仓：{name}", "Update cloned repo: {name}", "クローンリポジトリを更新：{name}"],
    ["prompt.repoDelete", "删除克隆仓：{name}", "Delete cloned repo: {name}", "クローンリポジトリを削除：{name}"],
    ["prompt.reposRefresh", "刷新克隆仓清单：重新盘点沙箱里的第三方克隆仓，更新 repos.json", "Refresh the clone list: re-inventory the third-party clones in the sandbox and update repos.json", "クローン一覧を更新：サンドボックス内のサードパーティのクローンを再集計し、repos.json を更新してください"],
    ["warn.formatKeep", "格式异常，保留上一版", "Format problem; keeping the previous version", "形式エラーのため前のバージョンを保持しています"],
    ["warn.readFail", "读取失败", "Failed to read", "読み取りに失敗しました"],
    ["warn.format", "格式异常", "Format problem", "形式エラー"],

    // ---- skills ----
    ["skills.loading", "加载中…", "Loading…", "読み込み中…"],
    ["skills.summary", "共 {n} 个 · 系统 {sys} / 自定义 {custom}", "{n} skills · {sys} system / {custom} custom", "計 {n} 件 · システム {sys} / カスタム {custom}"],
    ["skills.summaryOne", "共 1 个 · 系统 {sys} / 自定义 {custom}", "1 skill · {sys} system / {custom} custom", "計 1 件 · システム {sys} / カスタム {custom}"],
    ["skills.updateBtn", "更新", "Update", "更新"],
    ["skills.deleteBtn", "删除", "Delete", "削除"],
    ["skills.kindSystem", "系统", "System", "システム"],
    ["skills.kindCustom", "自定义", "Custom", "カスタム"],
    ["skills.groupCount", "{n} 个", "{n}", "{n} 件"],
    ["skills.ungrouped", "未分组", "Ungrouped", "未分類"],
    ["skills.emptyNoFile", "未检测到技能清单文件，可点击上方「更新」让 Muse 扫描生成，或将 JSON 写到：{path}", "No skills list file found. Click “Update” above to have Muse scan and generate it, or write the JSON to: {path}", "スキル一覧ファイルが見つかりません。上の「更新」で Muse にスキャンさせるか、次の場所に JSON を書き込んでください：{path}"],
    ["skills.emptyList", "清单中暂无技能记录。", "The list has no skills yet.", "一覧にスキルの記録はまだありません。"],
    ["skills.tipUpdated", "更新：{v}", "Updated: {v}", "更新：{v}"],
    [
      "prompt.skillsRefresh",
      "技能体检：重新扫描系统技能与自定义技能目录，按最新结果更新 skills.json（新增的补一句话说明，消失的移除）；同时排查自定义技能里的功能重复、互相抢活和体积异常，先列优化清单等我点头，不要自动删除或合并任何技能。",
      "技能体检：重新扫描系统技能与自定义技能目录，按最新结果更新 skills.json（新增的补一句话说明，消失的移除）；同时排查自定义技能里的功能重复、互相抢活和体积异常，先列优化清单等我点头，不要自动删除或合并任何技能。",
      "技能体检：重新扫描系统技能与自定义技能目录，按最新结果更新 skills.json（新增的补一句话说明，消失的移除）；同时排查自定义技能里的功能重复、互相抢活和体积异常，先列优化清单等我点头，不要自动删除或合并任何技能。"
    ],
    [
      "prompt.skillArchive",
      "归档自定义技能 {name}：先向我确认，确认后把该技能目录移入 ~/workspace/skill-archive/ 备份并从 skills.json 移除该条，不要直接删除。",
      "归档自定义技能 {name}：先向我确认，确认后把该技能目录移入 ~/workspace/skill-archive/ 备份并从 skills.json 移除该条，不要直接删除。",
      "归档自定义技能 {name}：先向我确认，确认后把该技能目录移入 ~/workspace/skill-archive/ 备份并从 skills.json 移除该条，不要直接删除。"
    ],

    // ---- credentials ----
    ["cred.loading", "加载中…", "Loading…", "読み込み中…"],
    ["cred.summary", "共 {n} 项 · {g} 个分类", "{n} items · {g} groups", "計 {n} 件 · {g} 分類"],
    ["cred.summaryOne", "共 1 项 · 1 个分类", "1 item · 1 group", "計 1 件 · 1 分類"],
    ["cred.updateBtn", "更新", "Update", "更新"],
    ["cred.groupCount", "{n} 项", "{n}", "{n} 件"],
    ["cred.ungrouped", "未分组", "Ungrouped", "未分類"],
    ["cred.emptyNoFile", "未检测到凭证清单文件，可点击上方「更新」让 Muse 核对生成，或将 JSON 写到：{path}", "No credentials list file found. Click “Update” above to have Muse audit and generate it, or write the JSON to: {path}", "認証情報一覧ファイルが見つかりません。上の「更新」で Muse に確認・生成させるか、次の場所に JSON を書き込んでください：{path}"],
    ["cred.emptyList", "清单中暂无凭证记录。", "The list has no credentials yet.", "一覧に認証情報の記録はまだありません。"],
    ["cred.status.active", "在用", "Active", "使用中"],
    ["cred.status.connected", "已连接", "Connected", "接続済み"],
    ["cred.status.saved", "已保存", "Saved", "保存済み"],
    ["cred.status.loggedIn", "已登录", "Signed in", "ログイン済み"],
    ["cred.status.authorized", "已授权", "Authorized", "許可済み"],
    ["cred.status.expiring", "即将到期", "Expiring soon", "まもなく期限切れ"],
    ["cred.status.deprecated", "已弃用", "Deprecated", "廃止"],
    [
      "prompt.credentialsRefresh",
      "凭证体检：核对保险库登录、API 连接器和本地令牌的最新状态，更新 credentials.json，只记服务名和状态，不要记录账号、路径、备注或任何明文凭证。",
      "凭证体检：核对保险库登录、API 连接器和本地令牌的最新状态，更新 credentials.json，只记服务名和状态，不要记录账号、路径、备注或任何明文凭证。",
      "凭证体检：核对保险库登录、API 连接器和本地令牌的最新状态，更新 credentials.json，只记服务名和状态，不要记录账号、路径、备注或任何明文凭证。"
    ],

    // ---- files / journal ----
    ["common.loading", "读取中…", "Loading…", "読み込み中…"],
    ["files.rootsCrumb", "授权根目录（点开浏览）", "Authorized roots (click to browse)", "許可ルート（クリックで参照）"],
    ["files.noRoots", "还没有授权任何文件夹。", "No folders authorized yet.", "まだフォルダーが許可されていません。"],
    ["files.rootCrumb", "根目录", "Roots", "ルート"],
    ["files.up", "⬆ 上一级", "⬆ Up", "⬆ 上へ"],
    ["files.empty", "空文件夹。", "Empty folder.", "空のフォルダーです。"],
    ["files.sendBtn", "发给 Muse", "Send to Muse", "Muse に送る"],
    ["files.copyPath", "复制路径", "Copy path", "パスをコピー"],
    ["files.copyPathTip", "复制本地绝对路径", "Copy the absolute local path", "ローカルの絶対パスをコピー"],
    ["files.copied", "已复制路径", "Path copied", "パスをコピーしました"],
    ["files.copyFail", "复制失败", "Copy failed", "コピーに失敗しました"],
    ["files.locate", "定位", "Show", "表示"],
    ["files.locateTip", "在资源管理器中打开", "Show in File Explorer", "エクスプローラーで表示"],
    ["files.locateFail", "定位失败", "Could not locate", "場所を特定できません"],
    ["files.binary", "二进制文件，不预览（可点「发给 Muse」让 Muse 处理）。", "Binary file, no preview (use “Send to Muse” to let Muse handle it).", "バイナリファイルのためプレビューできません（「Muse に送る」で Muse に任せられます）。"],
    ["files.readFail", "读取失败：{msg}", "Read failed: {msg}", "読み取りに失敗しました：{msg}"],
    ["files.hostDown", "宿主没响应：{msg}（先到设置页拉起宿主）", "Host not responding: {msg} (start the host on the Settings tab first)", "ホストが応答しません：{msg}（先に設定タブでホストを起動してください）"],
    ["prompt.readFile", "请读 {path}", "Please read {path}", "{path} を読んでください"],
    ["journal.hint", "Muse 每次经宿主读文件都会记一行，最新在上。", "Every file read by Muse through the host is logged, newest first.", "Muse がホスト経由でファイルを読むたびに 1 行記録します（新しい順）。"],
    ["journal.onlyErr", "只看异常", "Errors only", "エラーのみ"],
    ["journal.allRoots", "全部目录", "All folders", "すべてのフォルダー"],
    ["journal.filterRootTip", "按授权根目录筛选", "Filter by authorized root", "許可ルートで絞り込み"],
    ["journal.filterStatusTip", "按成功/失败筛选", "Filter by success/failure", "成功・失敗で絞り込み"],
    ["journal.allStatus", "全部状态", "All statuses", "すべての状態"],
    ["journal.okOnly", "仅成功", "Success only", "成功のみ"],
    ["journal.errOnly", "仅异常", "Errors only", "エラーのみ"],
    ["journal.kwPh", "关键词过滤（工具/路径/错误）", "Filter keyword (tool/path/error)", "キーワード（ツール/パス/エラー）"],
    ["journal.noMatch", "没有匹配的记录。", "No matching entries.", "一致する記録はありません。"],
    ["journal.none", "暂无记录。", "No entries yet.", "記録はまだありません。"],
    ["journal.locate", "在资源管理器中定位", "Show in Explorer", "エクスプローラーで表示"],
    ["common.failed", "失败", "failed", "失敗"],

    // ---- settings ----
    ["set.host", "平台宿主", "Platform host", "プラットフォームホスト"],
    ["set.status", "状态：", "Status:", "状態："],
    ["set.running", "运行中", "Running", "実行中"],
    ["set.stopped", "未运行", "Not running", "停止中"],
    ["set.ensureHost", "拉起宿主", "Start host", "ホストを起動"],
    ["set.rotate", "重新生成访问令牌", "Regenerate access token", "アクセストークンを再生成"],
    ["set.rotateHint", "生成后旧令牌立即失效。新令牌只显示一次，请手动复制并妥善保管。", "The old token stops working immediately. The new token is shown once only — copy it manually and keep it safe.", "古いトークンは即座に無効になります。新しいトークンは一度だけ表示されます。手動でコピーして安全に保管してください。"],
    ["set.tokenNew", "新令牌（仅显示一次）：{token}", "New token (shown once only): {token}", "新しいトークン（一度だけ表示）：{token}"],
    ["set.tokenCopy", "复制令牌", "Copy token", "トークンをコピー"],
    ["set.tokenCopied", "令牌已复制到剪贴板", "Token copied to the clipboard", "トークンをクリップボードにコピーしました"],
    ["err.noToken", "当前没有可用令牌", "No token available", "利用可能なトークンがありません"],
    ["err.pausedRotate", "桥已暂停，请先恢复桥再重新生成令牌", "The bridge is paused — resume it before regenerating the token", "ブリッジが一時停止中です。トークンを再生成する前に再開してください"],
    ["set.semTitle", "授权 · 常用文件夹（只读）", "Authorized · common folders (read-only)", "許可 · よく使うフォルダー（読み取り専用）"],
    ["sem.desktop", "桌面", "Desktop", "デスクトップ"],
    ["sem.documents", "文档", "Documents", "ドキュメント"],
    ["sem.downloads", "下载", "Downloads", "ダウンロード"],
    ["sem.other", "主目录", "Home", "ホーム"],
    ["sem.otherLong", "用户主目录（顶层）", "User home folder (top level)", "ユーザーのホームフォルダー（最上位）"],
    ["set.customTitle", "授权 · 自定义文件夹（只读）", "Authorized · custom folders (read-only)", "許可 · カスタムフォルダー（読み取り専用）"],
    ["set.addRoot", "添加文件夹…", "Add folder…", "フォルダーを追加…"],
    ["set.noCustom", "尚未共享任何自定义文件夹。", "No custom folders shared yet.", "カスタムフォルダーはまだ共有されていません。"],
    ["set.pausedSuffix", "（已暂停）", " (paused)", "（一時停止中）"],
    ["set.remove", "移除", "Remove", "削除"],
    ["set.quickChat", "快速聊天", "Quick chat", "クイックチャット"],
    ["common.globalHotkey", "全局快捷键", "Global hotkey", "グローバルショートカット"],
    ["common.save", "保存", "Save", "保存"],
    ["set.savedHotkey", "已保存快速聊天快捷键", "Quick-chat hotkey saved", "クイックチャットのショートカットを保存しました"],
    ["set.capture", "截图", "Screenshot", "スクリーンショット"],
    ["set.savedShotHotkey", "已保存截图快捷键", "Screenshot hotkey saved", "スクリーンショットのショートカットを保存しました"],
    ["set.captureSendPrompt", "发给 Muse 提示词", "“Send to Muse” prompt", "「Muse に送る」プロンプト"],
    ["set.savedCapturePrompt", "已保存「发给 Muse」提示词", "“Send to Muse” prompt saved", "「Muse に送る」プロンプトを保存しました"],
    ["set.hideOnCapture", "截图时隐藏当前窗口", "Hide this window while capturing", "キャプチャ中はこのウィンドウを隠す"],
    ["set.hideCompat", "隐藏窗口兼容模式（若隐藏截图出现黑块请开启；关闭时使用无闪烁防捕获隐身）", "Hide-window compatibility mode (enable if hiding causes black blocks; when off, flicker-free capture exclusion is used)", "ウィンドウ非表示の互換モード（黒いブロックが出る場合はオン。オフ時はちらつきのないキャプチャ除外を使用）"],
    ["set.retentionEnable", "启动时自动清理旧截图（仅限截图目录内）", "Clean up old screenshots on startup (screenshots folder only)", "起動時に古いスクリーンショットを自動削除（スクリーンショットフォルダー内のみ）"],
    ["set.keep", "保留", "Keep", "保持"],
    ["set.daysMax", "天 / 最多", "days / at most", "日 / 最大"],
    ["set.shots", "张", "files", "枚"],
    ["set.cleanNow", "立即清理", "Clean up now", "今すぐ整理"],
    ["set.cleanSkipped", "自动清理策略已关闭或截图目录为空", "Auto-cleanup is off or the screenshots folder is empty", "自動整理がオフか、スクリーンショットフォルダーが空です"],
    ["set.cleanDone", "清理完成：删除 {del} 张，保留 {kept} 张", "Cleanup done: deleted {del}, kept {kept}", "整理完了：{del} 枚を削除、{kept} 枚を保持"],
    ["set.captureHint", "截图会存进应用的「截图」文件夹（已自动授权给 Muse 读取）并复制到剪贴板；也可以点面板顶上的相机按钮、底栏截图菜单或托盘菜单。默认 Ctrl+Alt+S。", "Screenshots are saved to the app's “Screenshots” folder (already authorized for Muse) and copied to the clipboard. You can also use the camera button on the panel, the toolbar capture menu, or the tray menu. Default: Ctrl+Alt+S.", "スクリーンショットはアプリの「スクリーンショット」フォルダー（Muse への読み取りを自動許可済み）に保存され、クリップボードにもコピーされます。パネル上のカメラボタン、下部バーのメニュー、トレイメニューからも実行できます。既定: Ctrl+Alt+S。"],
    ["set.clipboard", "剪贴板发送（一次性）", "Send clipboard (one-shot)", "クリップボード送信（1 回限り）"],
    ["set.template", "提示词模板", "Prompt template", "プロンプトテンプレート"],
    ["set.savedClipHotkey", "已保存剪贴板快捷键", "Clipboard hotkey saved", "クリップボードのショートカットを保存しました"],
    ["set.savedClipTemplate", "已保存剪贴板提示词模板", "Clipboard prompt template saved", "クリップボードのプロンプトテンプレートを保存しました"],
    ["set.clipboardHint", "快捷键（默认 Control+Alt+Q）会读取当前剪贴板、唤起主窗口并用模板发给 Muse；剪贴板为空时仅唤起窗口，不留存不经过宿主。", "The hotkey (default Control+Alt+Q) reads the current clipboard, raises the main window and sends it to Muse using the template; if the clipboard is empty it only raises the window. Nothing is stored or routed through the host.", "ショートカット（既定 Control+Alt+Q）は現在のクリップボードを読み取り、メインウィンドウを前面に出してテンプレートで Muse に送信します。クリップボードが空の場合はウィンドウを前面に出すだけで、保存もホスト経由もしません。"],
    ["set.radarTitle", "额度雷达通知", "Quota radar notifications", "クォータレーダー通知"],
    ["set.radarThreshold", "低额度阈值（%）", "Low-quota threshold (%)", "低クォータのしきい値（%）"],
    ["set.radarLow", "低额度预警（跌破阈值时弹窗一次，回升后再恢复触发）", "Low-quota alert (notifies once when it drops below the threshold; re-arms after recovery)", "低クォータ警告（しきい値を下回ると 1 回通知し、回復後に再度有効化）"],
    ["set.radarFull", "已回满通知（从 <100% 恢复到 100% 时提醒）", "Fully-restored notice (when it recovers from <100% to 100%)", "満タン通知（100% 未満から 100% に回復したとき）"],
    ["set.threshold", "低额度阈值已设为 {n}%", "Low-quota threshold set to {n}%", "低クォータのしきい値を {n}% に設定しました"],
    ["set.panelTitle", "边栏清单", "Sidebar checklist", "サイドバーのリスト"],
    ["set.autoCollapse", "内容自动隐藏（开启后分区默认全部收起，展开一个时其余自动收起；关闭后可同时展开多个并记住状态）", "Auto-hide content (when on, sections start collapsed and opening one collapses the others; when off, several can stay open and the state is remembered)", "コンテンツの自動非表示（オンでは全セクションが折りたたまれ、1 つ開くと他は自動で閉じます。オフでは複数を同時に開いたまま状態を記憶）"],
    ["set.startup", "启动", "Startup", "起動"],
    ["set.autostart", "界面开机自启（宿主由系统登录任务单独拉起）", "Launch the UI at login (the host is started separately by a login task)", "ログイン時に UI を起動（ホストはログオンタスクで別途起動）"],
    ["set.language", "语言", "Language", "言語"],
    ["lang.auto", "跟随系统", "Follow system", "システムに従う"],
    ["lang.zh", "简体中文", "简体中文", "简体中文"],
    ["lang.en", "English", "English", "English"],
    ["lang.ja", "日本語", "日本語", "日本語"],
    ["set.languageHint", "只切换应用自身界面，不影响 muse.ai 页面与你的数据文件内容。", "Only the app's own UI changes; the muse.ai page and your data files are not affected.", "アプリ自身の UI のみ切り替わります。muse.ai のページやデータファイルの内容は変わりません。"],

    // ---- toolbar / popovers ----
    ["tb.capture", "截图", "Capture", "キャプチャ"],
    ["tb.captureOptions", "截图选项", "Capture options", "キャプチャのオプション"],
    ["tb.latest", "最新截图", "Latest shot", "最新のショット"],
    ["tb.latestMenu", "最新截图操作（置顶贴图 / 复制路径）", "Latest screenshot actions (pin / copy path)", "最新スクリーンショットの操作（最前面表示 / パスをコピー）"],
    ["tb.cmds", "口令", "Prompts", "定型文"],
    ["tb.clipboard", "发送剪贴板", "Send clipboard", "クリップボード送信"],
    ["tb.clipboardTip", "发送当前剪贴板文本给 Muse（一次性，不经宿主）", "Send the current clipboard text to Muse (one-shot, not via the host)", "現在のクリップボードのテキストを Muse に送信（1 回限り、ホスト非経由）"],
    ["tb.panel", "面板", "Panel", "パネル"],
    ["tb.host", "宿主…", "Host…", "ホスト…"],
    ["tb.hostOnline", "宿主在线", "Host online", "ホスト稼働中"],
    ["tb.hostOffline", "宿主离线", "Host offline", "ホスト停止中"],
    ["tb.theme", "主题", "Theme", "テーマ"],
    ["tb.themeTip", "更换底栏与侧栏颜色", "Change toolbar and sidebar colors", "下部バーとサイドバーの色を変更"],
    ["tb.verTip", "版本列表与回滚", "Versions and rollback", "バージョン一覧とロールバック"],
    ["tb.linkDefault", "链接", "Link", "リンク"],
    ["theme.follow", "跟 Muse 保持一致", "Match Muse", "Muse に合わせる"],
    ["theme.customColor", "自定义颜色", "Custom color", "カスタムカラー"],
    ["theme.stateFollow", "当前：底栏与侧栏跟随 Muse 聊天主题", "Currently: toolbar and sidebar follow the Muse chat theme", "現在：下部バーとサイドバーは Muse のチャットテーマに追従"],
    ["theme.stateCustom", "当前：自定义颜色 {color}", "Currently: custom color {color}", "現在：カスタムカラー {color}"],
    ["ver.title", "版本与回滚", "Versions & rollback", "バージョンとロールバック"],
    ["ver.titleCur", "版本管理（当前 v{v}）", "Version management (current v{v})", "バージョン管理（現在 v{v}）"],
    ["ver.pin", "钉为稳定锚点", "Pin as stable", "安定版として固定"],
    ["ver.restartText", "已更新启动指针，下次启动生效", "Launch pointer updated; takes effect on next start", "起動ポインターを更新しました。次回起動時に反映されます"],
    ["ver.relaunch", "立即重启应用", "Restart now", "今すぐ再起動"],
    ["ver.logs", "日志目录", "Log folder", "ログフォルダー"],
    ["ver.install", "安装目录", "Install folder", "インストールフォルダー"],
    ["ver.none", "未检测到 versions 目录", "No versions folder found", "versions フォルダーが見つかりません"],
    ["ver.active", "激活", "Active", "有効"],
    ["ver.running", "运行中", "Running", "実行中"],
    ["ver.stableBadge", "稳定锚点", "Stable", "安定版"],
    ["ver.switchTo", "切到此版", "Switch to this", "このバージョンへ"],
    ["ver.confirmSwitch", "确定将下次启动版本切换为 v{v} 吗？", "Switch the next-launch version to v{v}?", "次回起動のバージョンを v{v} に切り替えますか？"],
    ["ver.switched", "已切换至 v{v}，下次启动生效", "Switched to v{v}; takes effect on next start", "v{v} に切り替えました。次回起動時に反映されます"],
    ["ver.pointed", "已指向 v{v}，重启后生效", "Now pointing at v{v}; restart to apply", "v{v} を指定しました。再起動後に反映されます"],
    ["ver.switchFail", "切换失败", "Switch failed", "切り替えに失敗しました"],
    ["ver.pinned", "已将 v{v} 钉为稳定锚点", "Pinned v{v} as the stable anchor", "v{v} を安定版として固定しました"],
    ["cmds.title", "常用口令", "Quick prompts", "よく使う定型文"],
    ["toast.copiedPaste", "已复制，粘贴即可", "Copied — just paste", "コピーしました。貼り付けてください"],

    // ---- main process: tray / menus / notifications ----
    ["tray.open", "打开 Muse", "Open Muse", "Muse を開く"],
    ["tray.quickChat", "快速聊天（{key}）", "Quick chat ({key})", "クイックチャット（{key}）"],
    ["tray.sendClipboard", "发送剪贴板给 Muse（{key}）", "Send clipboard to Muse ({key})", "クリップボードを Muse に送信（{key}）"],
    ["tray.capture", "截图（{key}）", "Screenshot ({key})", "スクリーンショット（{key}）"],
    ["tray.hideCompat", "隐藏窗口兼容模式（出现黑块时开启）", "Hide-window compatibility mode (enable if black blocks appear)", "ウィンドウ非表示の互換モード（黒いブロックが出る場合にオン）"],
    ["tray.restartHost", "重启平台宿主", "Restart platform host", "プラットフォームホストを再起動"],
    ["tray.settings", "设置…", "Settings…", "設定…"],
    ["tray.autostart", "开机自启", "Launch at login", "ログイン時に起動"],
    ["tray.quit", "退出", "Quit", "終了"],
    ["tray.hostRunning", "平台宿主：运行中（已授权 {n} 个文件夹）", "Platform host: running ({n} folders authorized)", "プラットフォームホスト：稼働中（{n} フォルダーを許可）"],
    ["tray.hostStopped", "平台宿主：未运行", "Platform host: not running", "プラットフォームホスト：停止中"],
    ["cap.selectNow", "立即框选截图（{key}）", "Capture a region now ({key})", "今すぐ範囲を選んでキャプチャ（{key}）"],
    ["latest.open", "打开最新截图", "Open latest screenshot", "最新のスクリーンショットを開く"],
    ["latest.pin", "置顶贴图", "Pin on top", "最前面に固定"],
    ["latest.copyPath", "复制路径", "Copy path", "パスをコピー"],
    ["latest.openFolder", "打开截图文件夹", "Open screenshots folder", "スクリーンショットフォルダーを開く"],
    ["shot.none", "暂无截图", "No screenshots yet", "スクリーンショットはまだありません"],
    ["shot.pathCopied", "已复制截图路径", "Screenshot path copied", "スクリーンショットのパスをコピーしました"],
    ["shot.rootName", "截图", "Screenshots", "スクリーンショット"],
    ["cap.failTitle", "截图失败", "Screenshot failed", "スクリーンショットに失敗"],
    ["cap.failToast", "截图失败：{msg}", "Screenshot failed: {msg}", "スクリーンショットに失敗しました：{msg}"],
    ["cap.savedTitle", "截图好了", "Screenshot ready", "スクリーンショットを保存しました"],
    ["cap.savedBody", "已存进「截图」文件夹并复制到剪贴板——到聊天里 Ctrl+V 就能发给 Muse，也可以直接说“看截图”。", "Saved to the Screenshots folder and copied to the clipboard — press Ctrl+V in the chat to send it to Muse, or just say “look at the screenshot”.", "「スクリーンショット」フォルダーに保存し、クリップボードにもコピーしました。チャットで Ctrl+V を押せば Muse に送れます。「スクリーンショットを見て」と伝えてもOKです。"],
    ["cap.copiedTitle", "已复制截图", "Screenshot copied", "スクリーンショットをコピーしました"],
    ["cap.copiedBody", "截图已复制到剪贴板，到聊天框 Ctrl+V 即可发送。", "The screenshot is on the clipboard; press Ctrl+V in the chat box to send it.", "スクリーンショットをクリップボードにコピーしました。チャット欄で Ctrl+V を押すと送信できます。"],
    ["cap.sentToast", "截图已保存并发送给 Muse", "Screenshot saved and sent to Muse", "スクリーンショットを保存して Muse に送信しました"],
    ["cap.sentFallbackToast", "截图已保存，提示词已复制到剪贴板（粘贴即可）", "Screenshot saved; the prompt is on the clipboard (just paste)", "スクリーンショットを保存しました。プロンプトはクリップボードにあります（貼り付けるだけ）"],
    ["cap.defaultPrompt", "看最新截图", "Look at my latest screenshot", "最新のスクリーンショットを見て"],
    ["clip.empty", "剪贴板为空，无可发送文本", "The clipboard is empty; nothing to send", "クリップボードが空のため送信するテキストがありません"],
    ["clip.sent", "已将剪贴板内容发送给 Muse", "Clipboard content sent to Muse", "クリップボードの内容を Muse に送信しました"],
    ["clip.sentTrunc", "剪贴板文本过长已截断并发送给 Muse", "Clipboard text was too long; truncated and sent to Muse", "クリップボードのテキストが長すぎたため切り詰めて Muse に送信しました"],
    ["clip.fallback", "已复制，粘贴即可", "Copied — just paste", "コピーしました。貼り付けてください"],
    ["clip.fallbackTrunc", "文本过长已截断并重新复制，粘贴即可", "Text was too long; truncated and re-copied — just paste", "テキストが長すぎたため切り詰めて再コピーしました。貼り付けてください"],
    ["clip.truncMark", "…[内容过长已截断]", "…[truncated: content too long]", "…[長すぎるため切り詰めました]"],
    ["clip.template", "请看这段内容：\n<剪贴板>", "Please look at this:\n<clipboard>", "次の内容を見てください：\n<クリップボード>"],
    ["err.noCaptureExe", "未找到原生抓屏程序 muse-capture.exe", "Native capture program muse-capture.exe was not found", "ネイティブキャプチャ プログラム muse-capture.exe が見つかりません"],
    ["err.captureTimeout", "原生抓屏超时", "Native capture timed out", "ネイティブキャプチャがタイムアウトしました"],
    ["err.captureStart", "启动原生抓屏失败：{msg}", "Failed to start native capture: {msg}", "ネイティブキャプチャの起動に失敗しました：{msg}"],
    ["err.captureAbort", "原生抓屏异常中止（{signal}）", "Native capture aborted ({signal})", "ネイティブキャプチャが異常終了しました（{signal}）"],
    ["err.captureFail", "原生抓屏失败（退出码 {code}）", "Native capture failed (exit code {code})", "ネイティブキャプチャに失敗しました（終了コード {code}）"],
    ["err.decode", "原生抓屏图像解码失败", "Failed to decode the native capture image", "ネイティブキャプチャ画像のデコードに失敗しました"],
    ["err.resolvePath", "无法解析本地路径", "Could not resolve the local path", "ローカルパスを解決できません"],
    ["err.toggleFail", "切换失败", "Toggle failed", "切り替えに失敗しました"],
    ["dlg.cancel", "取消", "Cancel", "キャンセル"],
    ["dlg.dlSendTitle", "外部链接请求发送消息", "External link wants to send a message", "外部リンクがメッセージ送信を要求しています"],
    ["dlg.dlSendMsg", "有外部程序通过 muse-desktop:// 链接要求向聊天发送以下内容，确认后才会发送。", "An external program is asking to send the following into the chat via a muse-desktop:// link. It will only be sent after you confirm.", "外部プログラムが muse-desktop:// リンク経由でチャットに以下の内容を送信しようとしています。確認後にのみ送信されます。"],
    ["dlg.dlSendOk", "发送", "Send", "送信"],
    ["err.journalNoPath", "无法定位该记录的路径", "Could not locate the path of this entry", "この記録のパスを特定できません"],
    ["err.targetMissing", "目标路径在磁盘上不存在", "The target path does not exist on disk", "対象のパスがディスク上に存在しません"],
    ["err.badVersion", "版本号无效", "Invalid version number", "バージョン番号が無効です"],
    ["err.noVersionDir", "未找到目标版本目录", "Target version folder not found", "対象のバージョンフォルダーが見つかりません"],
    ["pin.windowTitle", "Muse 置顶贴图", "Muse pinned shot", "Muse 最前面ショット"],

    // ---- capture overlay ----
    ["cap.tip", "拖动鼠标框选要截的区域，松手后可标注或按 Enter/双击确认 · 直接双击截全屏 · 右键或 Esc 取消", "Drag to select a region; release to annotate, or press Enter / double-click to confirm · double-click to capture the full screen · right-click or Esc to cancel", "ドラッグで範囲を選択し、離すと注釈できます。Enter／ダブルクリックで確定 · ダブルクリックで全画面 · 右クリックか Esc でキャンセル"],
    ["cap.tipEdit", "已框选：可用下方工具标注 · 双击选区或按 Enter 确认保存 · Ctrl+Z 撤销 · Esc 取消", "Selected: annotate with the tools below · double-click the selection or press Enter to save · Ctrl+Z to undo · Esc to cancel", "選択済み：下のツールで注釈 · 選択範囲のダブルクリックか Enter で保存 · Ctrl+Z で元に戻す · Esc でキャンセル"],
    ["cap.sizeHint", "{w} × {h}（松手标注）", "{w} × {h} (release to annotate)", "{w} × {h}（離すと注釈）"],
    ["cap.rect", "红框", "Box", "枠"],
    ["cap.rectTip", "红框标注", "Red box", "赤い枠"],
    ["cap.arrow", "箭头", "Arrow", "矢印"],
    ["cap.arrowTip", "箭头标注", "Arrow", "矢印"],
    ["cap.brush", "画笔", "Pen", "ペン"],
    ["cap.brushTip", "画笔标注", "Pen", "ペン"],
    ["cap.mosaic", "马赛克", "Blur", "モザイク"],
    ["cap.mosaicTip", "马赛克模糊打码", "Mosaic / blur", "モザイク（ぼかし）"],
    ["cap.undo", "撤销", "Undo", "元に戻す"],
    ["cap.undoTip", "撤销上一笔 (Ctrl+Z)", "Undo last stroke (Ctrl+Z)", "直前の操作を取り消す (Ctrl+Z)"],
    ["cap.save", "确认保存", "Save", "保存"],
    ["cap.saveTip", "保存并复制 (Enter / 双击)", "Save and copy (Enter / double-click)", "保存してコピー (Enter / ダブルクリック)"],
    ["cap.copy", "复制", "Copy", "コピー"],
    ["cap.copyTip", "仅复制到剪贴板", "Copy to clipboard only", "クリップボードにのみコピー"],
    ["cap.send", "发给 Muse", "Send to Muse", "Muse に送る"],
    ["cap.sendTip", "保存并发送给 Muse", "Save and send to Muse", "保存して Muse に送信"],
    ["cap.cancel", "取消", "Cancel", "キャンセル"],
    ["cap.cancelTip", "取消 (Esc)", "Cancel (Esc)", "キャンセル (Esc)"],

    // ---- pin window ----
    ["pin.title", "置顶贴图", "Pinned shot", "最前面ショット"],
    ["pin.copy", "复制", "Copy", "コピー"],
    ["pin.copyTip", "复制截图路径", "Copy screenshot path", "スクリーンショットのパスをコピー"],
    ["pin.out", "缩小窗口", "Shrink window", "ウィンドウを縮小"],
    ["pin.in", "放大窗口", "Enlarge window", "ウィンドウを拡大"],
    ["pin.close", "关闭贴图 (Esc)", "Close (Esc)", "閉じる (Esc)"],
    ["pin.copied", "已复制", "Copied", "コピー済み"],

    // ---- default commands drawer entries ----
    ["cmd.sync", "同步侧边栏", "Sync the sidebar", "サイドバーを同期"],
    ["cmd.radarLabel", "刷新额度雷达", "Refresh quota radar", "クォータレーダーを更新"],
    ["cmd.logProgress", "记录今日进展", "Log today's progress", "今日の進捗を記録"],
    ["cmd.logProgressText", "把今天的进展记一下", "Please note down today's progress", "今日の進捗を記録してください"],
    ["cmd.audit", "巡检报错与待拍板", "Audit errors & pending decisions", "エラーと保留中の判断を点検"],
    ["cmd.auditText", "检查最近报错和日志，告诉我需要我拍板的事项", "Check recent errors and logs and tell me what needs my decision", "最近のエラーとログを確認し、私の判断が必要な項目を教えてください"],
    ["cmd.warnFormat", "commands.json 格式异常，已回退默认口令", "commands.json has a format problem; fell back to the default prompts", "commands.json の形式エラーのため既定の定型文に戻しました"],
    ["cmd.warnEmpty", "commands.json 为空，已回退默认口令", "commands.json is empty; fell back to the default prompts", "commands.json が空のため既定の定型文に戻しました"],
    ["cmd.warnParse", "commands.json 解析失败，已回退默认口令", "commands.json could not be parsed; fell back to the default prompts", "commands.json を解析できないため既定の定型文に戻しました"],

    // ---- one-click connect Muse (SSH / Host mode exclusivity) ----
    ["connect.title", "连接 Muse（一键接入 SSH）", "Connect Muse (One-Click SSH)", "Muse に接続（ワンクリック SSH）"],
    ["connect.modeHost", "当前模式：宿主模式（宿主文件桥开着：只读、限目录、令牌鉴权）", "Current mode: Host mode (file bridge open: read-only, scoped folders, token auth)", "現在のモード：ホストモード（ファイルブリッジ有効：読み取り専用・指定フォルダー・トークン認証）"],
    ["connect.modeSsh", "当前模式：SSH 模式 · 当前经 SSH 接入，宿主文件桥已关闭", "Current mode: SSH mode · Connected via SSH; host file bridge is off", "現在のモード：SSH モード · 現在 SSH 経由で接続中、ホストファイルブリッジは無効です"],
    ["connect.bridgeSshLabel", "当前经 SSH 接入，宿主文件桥已关闭", "connected via SSH; host file bridge off", "SSH 接続中・ホストファイルブリッジ無効"],
    ["connect.setHostSshNote", "当前经 SSH 接入，宿主文件桥已关闭（本地「文件」页仍可用，断开 SSH 后自动恢复）", "Connected via SSH; Muse external file bridge is off (local Files tab still works and restores after disconnect)", "SSH 接続中のため Muse 向け外部ブリッジは無効です（ローカルの「ファイル」タブは利用でき、切断後に自動復旧します）"],
    ["connect.errBridgeLockedBySsh", "当前处于 SSH 模式，宿主文件桥已自动关闭；请先在「连接 Muse」断开连接后再恢复文件桥。", "In SSH mode the external file bridge stays closed; disconnect SSH in Connect Muse first.", "現在 SSH モードのため外部ファイルブリッジは無効です。先に「Muse に接続」で切断してください。"],
    ["connect.statusReady", "已就绪", "Ready", "準備完了"],
    ["connect.statusPartial", "部分就绪", "Partially ready", "一部準備済み"],
    ["connect.statusUnconnected", "未接入", "Not connected", "未接続"],
    ["connect.missingPrefix", "缺少：", "Missing: ", "不足："],
    ["connect.chkTsInstall", "Tailscale 已安装", "Tailscale installed", "Tailscale インストール済み"],
    ["connect.chkTsLogin", "Tailscale 已登录", "Tailscale signed in", "Tailscale サインイン済み"],
    ["connect.chkSshd", "sshd 运行中", "sshd running", "sshd 実行中"],
    ["connect.chkKey", "公钥已写入", "Public key authorized", "公開鍵を登録済み"],
    ["connect.chkKeyRestricted", "公钥已写入（受保护）", "Public key saved (ACL-protected)", "公開鍵を保存済み（ACL 保護）"],
    ["connect.refresh", "刷新检测", "Refresh", "再チェック"],
    ["connect.safetyNotice", "点击「一键接入」将自动安装 Tailscale、开启 SSH 远程登录服务，并授权上方公钥对应的 Muse 远程登录这台电脑。只粘贴你自己的 Muse 给你的公钥，持有对应私钥的人能登录这台电脑。应用不会上传或泄露你的公钥和账号信息；接入成功后会自动关闭宿主对 Muse 的外部文件桥（本地「文件」页保留），断开连接后自动恢复。", "Clicking One-Click Connect installs Tailscale, enables the SSH remote login service, and authorizes the Muse matching the public key above to log into this PC. Only paste the public key from your own Muse—anyone holding its private key can sign into this computer. This app never uploads your key or credentials; once connected, the external Muse file bridge closes automatically (local Files tab remains available) and restores on disconnect.", "「ワンクリック接続」を押すと Tailscale の導入、SSH リモートログインの有効化、上記公開鍵を持つ Muse からのログイン許可を自動実行します。必ずご自身の Muse が発行した公開鍵のみを貼り付けてください。対応する秘密鍵を持つ者はこの PC にログインできます。アプリが公開鍵やアカウント情報を送信することはなく、接続成功後は Muse 向け外部ファイルブリッジを自動停止し（ローカルの「ファイル」タブは継続利用可能）、切断後に復旧します。"],
    ["connect.pubkeyLabel", "Muse SSH 公钥（单行）", "Muse SSH Public Key (single line)", "Muse SSH 公開鍵（1 行）"],
    ["connect.pubkeyPh", "粘贴 ssh-ed25519 / ssh-rsa / ecdsa-sha2- 开头的单行公钥（存本地设置）", "Paste a single-line public key starting with ssh-ed25519, ssh-rsa, or ecdsa-sha2- (saved locally)", "ssh-ed25519 / ssh-rsa / ecdsa-sha2- で始まる 1 行の公開鍵を貼り付け（ローカル保存）"],
    ["connect.pubkeyValid", "公钥格式有效 · 指纹 {fp}", "Valid public key · Fingerprint {fp}", "有効な公開鍵 · フィンガープリント {fp}"],
    ["connect.errKeyEmpty", "请先粘贴 Muse 给你的 SSH 公钥", "Paste your Muse SSH public key first", "先に Muse の SSH 公開鍵を貼り付けてください"],
    ["connect.errKeyMultiline", "公钥必须是单行，不能包含换行", "Public key must be a single line with no line breaks", "公開鍵は改行を含まない 1 行である必要があります"],
    ["connect.errKeyType", "公钥须以 ssh-ed25519、ssh-rsa 或 ecdsa-sha2- 开头", "Public key must start with ssh-ed25519, ssh-rsa, or ecdsa-sha2-", "公開鍵は ssh-ed25519 / ssh-rsa / ecdsa-sha2- のいずれかで始まる必要があります"],
    ["connect.errKeyBlob", "公钥主体编码无效，请确认完整复制了整行公钥", "Invalid base64 key data; make sure you copied the full key line", "公開鍵のデータ部が不正です。1 行全体をコピーしたか確認してください"],
    ["connect.errKeyChars", "公钥包含非法控制字符", "Public key contains invalid control characters", "公開鍵に不正な制御文字が含まれています"],
    ["connect.startBtn", "一键接入", "One-Click Connect", "ワンクリック接続"],
    ["connect.runningBtn", "接入中…", "Connecting…", "接続処理中…"],
    ["connect.disconnectBtn", "断开连接", "Disconnect", "接続を解除"],
    ["connect.disconnectConfirmTitle", "确认断开 SSH 连接", "Confirm SSH Disconnect", "SSH 接続解除の確認"],
    ["connect.disconnectConfirmMsg", "将从管理员授权文件中移除本应用写入的那把公钥并停止 sshd 服务，不会卸载 Tailscale 或改动其他文件；断开后宿主对 Muse 的文件桥将自动恢复开启。确定继续？", "This removes only the SSH public key written by this app and stops the sshd service. Tailscale and your other data stay untouched, and the host file bridge for Muse will re-open. Continue?", "このアプリが書き込んだ公開鍵のみを削除し sshd サービスを停止します。Tailscale や他のデータは変更されず、Muse 向けホストファイルブリッジが再び有効になります。続行しますか？"],
    ["connect.disconnectConfirmOk", "确定断开", "Disconnect", "解除する"],
    ["connect.disconnectedToast", "已断开 SSH 并恢复宿主文件桥", "SSH disconnected and host file bridge restored", "SSH を切断しホストファイルブリッジを復旧しました"],
    ["connect.connectedToast", "一键接入成功，已切换为 SSH 模式并关闭外部文件桥", "Connected via SSH; switched to SSH mode and closed external bridge", "接続に成功しました。SSH モードに切り替え外部ブリッジを停止しました"],
    ["connect.copyCardBtn", "复制接入信息卡", "Copy Connect Card", "接続カードをコピー"],
    ["connect.cardCopied", "接入信息已复制到剪贴板，请发送给你的 Muse", "Connect info copied to clipboard; send it to your Muse", "接続情報をクリップボードにコピーしました。Muse に送信してください"],
    ["connect.cardTitle", "Muse SSH 接入信息卡", "Muse SSH Connection Info", "Muse SSH 接続情報カード"],
    ["connect.cardHint", "请将以上信息发送给你的 Muse，让它加入同一 tailnet 并测试 SSH 连通。", "Send this info to your Muse so it can test SSH over your tailnet.", "この情報を Muse に送信し、同じ tailnet からの SSH 接続テストを依頼してください。"],
    ["connect.cardDevice", "设备名", "Device", "デバイス名"],
    ["connect.cardIp", "Tailnet IP", "Tailnet IP", "Tailnet IP"],
    ["connect.cardUser", "SSH 用户名", "SSH User", "SSH ユーザー"],
    ["connect.cardSshd", "sshd 状态", "sshd Status", "sshd 状態"],
    ["connect.cardFp", "公钥指纹", "Key Fingerprint", "鍵フィンガープリント"],
    ["connect.cardRunning", "运行中（端口 22 监听中）", "Running (port 22 listening)", "実行中（ポート 22 待ち受け中）"],
    ["connect.cardStopped", "未运行", "Stopped", "停止中"],
    ["connect.step1", "1. 检测并安装 Tailscale", "1. Check & install Tailscale", "1. Tailscale の検出・インストール"],
    ["connect.step2", "2. 登录 Tailscale（浏览器）", "2. Sign in to Tailscale (browser)", "2. Tailscale サインイン（ブラウザ）"],
    ["connect.step3", "3. 启用 OpenSSH Server", "3. Enable OpenSSH Server", "3. OpenSSH Server の有効化"],
    ["connect.step4", "4. 写入公钥并修正权限 ACL", "4. Write key & harden ACL", "4. 公開鍵の書き込みと ACL 設定"],
    ["connect.step5", "5. 启动 sshd 并设开机自启", "5. Start sshd & set auto-start", "5. sshd の起動と自動開始設定"],
    ["connect.step6", "6. 自检并切换为 SSH 模式", "6. Self-check & switch to SSH mode", "6. 自己診断と SSH モード切替"],
    ["connect.stPending", "待执行", "Pending", "待機中"],
    ["connect.stRunning", "进行中", "Running", "実行中"],
    ["connect.stDone", "完成", "Done", "完了"],
    ["connect.stSkipped", "跳过（已就绪）", "Skipped (ready)", "スキップ（準備済み）"],
    ["connect.stFailed", "失败", "Failed", "失敗"],
    ["connect.errUacCancelled", "你取消了系统管理员（UAC）授权弹窗，请重试并点击「是」", "Administrator permission (UAC) was cancelled; please retry and choose Yes", "管理者権限（UAC）の確認がキャンセルされました。「はい」を選んで再試行してください"],
    ["connect.errTsDownload", "下载 Tailscale 官方安装包失败，请检查网络连接", "Failed to download the official Tailscale installer; check your internet connection", "Tailscale 公式インストーラーのダウンロードに失敗しました。通信状況を確認してください"],
    ["connect.errTsInstall", "Tailscale 安装未完成，请确认安装向导已结束", "Tailscale installation did not finish; please check the installer", "Tailscale のインストールが完了しませんでした"],
    ["connect.errTsLoginTimeout", "等待浏览器完成 Tailscale 登录超时，请在浏览器登录后重试", "Timed out waiting for browser Tailscale sign-in; complete login and retry", "ブラウザでの Tailscale サインイン待機がタイムアウトしました。ログイン後に再試行してください"],
    ["connect.errOpenSsh", "启用 Windows OpenSSH Server 失败，请确认管理员权限与系统更新服务可用", "Failed to enable Windows OpenSSH Server; check admin permission and Windows Update service", "Windows OpenSSH Server の有効化に失敗しました。管理者権限と更新サービスを確認してください"],
    ["connect.errWriteKey", "写入公钥或设置文件 ACL 权限失败", "Failed to write authorized key or configure file ACL permissions", "公開鍵の書き込みまたは ACL 権限の設定に失敗しました"],
    ["connect.errSshdStart", "启动 sshd 服务失败", "Failed to start sshd service", "sshd サービスの起動に失敗しました"],
    ["connect.errPort22", "sshd 已运行但未检测到 TCP 22 端口监听", "sshd started, but TCP port 22 is not listening yet", "sshd は起動していますが TCP ポート 22 の待ち受けを確認できません"],
    ["connect.errSelfCheck", "接入自检未通过（请确认 Tailscale 100.x 地址、sshd 与 22 端口正常）", "Self-check incomplete (confirm Tailscale 100.x IP, sshd, and port 22)", "自己診断に失敗しました（Tailscale 100.x アドレス・sshd・ポート 22 を確認してください）"],
    ["connect.errBusy", "一键接入正在执行中，请稍候", "One-Click Connect is already running", "ワンクリック接続が実行中です。しばらくお待ちください"],
    ["connect.errDisconnect", "断开 SSH 连接失败，请确认授予管理员权限后重试", "Failed to disconnect SSH; please allow admin permission and retry", "SSH 接続の解除に失敗しました。管理者権限を許可して再試行してください"],
    ["tb.authz", "授权访问", "Authorized", "許可フォルダ"],
    ["tb.authzTip", "查看或暂停/恢复已授权访问的文件夹", "View or pause/resume authorized folders", "アクセス許可フォルダーの確認・一時停止／再開"],
    ["rootsPop.title", "授权访问文件夹", "Authorized Folders", "アクセス許可フォルダー"],
    ["rootsPop.hint", "点击任意文件夹可临时暂停或恢复 Muse 读取权限", "Click any folder to pause or resume Muse read access", "フォルダーをクリックして Muse の読み取り許可を一時停止／再開できます"],
    ["tb.tsChecking", "Tailscale…", "Tailscale…", "Tailscale…"],
    ["tb.tsConnected", "Tailscale 已连接", "Tailscale online", "Tailscale 接続済み"],
    ["tb.tsLoggedOut", "Tailscale 未登录", "Tailscale signed out", "Tailscale 未ログイン"],
    ["tb.tsNotInstalled", "Tailscale 未安装", "Tailscale not installed", "Tailscale 未導入"],
    ["tb.tsConnectedTip", "Tailscale 已连接 · {ip}（{device}）", "Tailscale connected · {ip} ({device})", "Tailscale 接続済み · {ip}（{device}）"],
    ["tb.tsLoggedOutTip", "Tailscale 已安装但未登录，可在「设置 → 连接 Muse」登录", "Tailscale is installed but signed out; sign in via Settings → Connect Muse", "Tailscale は導入済みですが未ログインです。「設定 → Muse に接続」からログインできます"],
    ["tb.tsNotInstalledTip", "本机未安装 Tailscale，可在「设置 → 连接 Muse」一键安装", "Tailscale is not installed; install via Settings → Connect Muse", "Tailscale が未インストールです。「設定 → Muse に接続」から導入できます"],
  ];

  const DICT = { zh: {}, en: {}, ja: {} };
  for (const [key, zh, en, ja] of ROWS) {
    DICT.zh[key] = zh;
    DICT.en[key] = en;
    DICT.ja[key] = ja;
  }

  // Titles in user data files that the UI treats specially (matching, not display).
  const SECTION_ALIASES = {
    radar: ["额度雷达", "Quota Radar", "クォータレーダー"],
    verdict: ["待裁决", "Pending Decisions", "裁定待ち"],
  };

  function normalizeLang(v) {
    return LANGS.includes(v) ? v : "";
  }

  // setting: "auto" | "zh" | "en" | "ja"; systemLocale: e.g. "zh-CN", "ja", "en-US"
  function resolveLang(setting, systemLocale) {
    const forced = normalizeLang(setting);
    if (forced) return forced;
    const sys = String(systemLocale || "").toLowerCase();
    if (sys.startsWith("zh")) return "zh";
    if (sys.startsWith("ja")) return "ja";
    if (sys.startsWith("en")) return "en";
    return FALLBACK;
  }

  function t(lang, key, params) {
    const table = DICT[lang];
    let s = table && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
    if (s === undefined) s = DICT[FALLBACK][key];
    if (s === undefined) return key;
    if (!params) return s;
    return s.replace(/\{(\w+)\}/g, (m, k) => (params[k] !== undefined && params[k] !== null ? String(params[k]) : m));
  }

  function makeT(lang) {
    return (key, params) => t(lang, key, params);
  }

  // Every language's text for a key (used to tell "default" values from user-customized ones).
  function allValues(key) {
    return LANGS.map((l) => DICT[l][key]).filter((v) => typeof v === "string");
  }

  function localeTag(lang) {
    if (lang === "ja") return "ja-JP";
    if (lang === "en") return "en-US";
    return "zh-CN";
  }

  function formatMonthDayWeekday(lang, date) {
    try {
      return new Intl.DateTimeFormat(localeTag(lang), { month: "long", day: "numeric", weekday: "long" }).format(date);
    } catch (_) {
      return date.toDateString();
    }
  }

  function formatDateTime(lang, ms) {
    try {
      return new Intl.DateTimeFormat(localeTag(lang), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ms));
    } catch (_) {
      return new Date(ms).toLocaleString();
    }
  }

  // minutesAgo >= 0 -> "5 minutes ago" in the requested language
  function relativePast(lang, minutesAgo) {
    const m = Math.max(0, Math.floor(minutesAgo));
    try {
      const rtf = new Intl.RelativeTimeFormat(localeTag(lang), { numeric: "always" });
      if (m < 60) return rtf.format(-m, "minute");
      if (m < 1440) return rtf.format(-Math.floor(m / 60), "hour");
      return rtf.format(-Math.floor(m / 1440), "day");
    } catch (_) {
      return m + " min";
    }
  }

  function formatDuration(lang, totalMins) {
    const mins = Math.max(1, Math.floor(totalMins));
    if (mins < 60) return t(lang, "dur.min", { m: mins });
    return t(lang, "dur.hourMin", { h: Math.floor(mins / 60), m: mins % 60 });
  }

  return {
    LANGS, FALLBACK, DICT, SECTION_ALIASES,
    resolveLang, normalizeLang, t, makeT, allValues, localeTag,
    formatMonthDayWeekday, formatDateTime, relativePast, formatDuration,
  };
});
