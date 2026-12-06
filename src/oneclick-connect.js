"use strict";

const crypto = require("crypto");
const fs = require("fs");
const https = require("https");
const os = require("os");
const path = require("path");
const { execFile, spawn } = require("child_process");

const TAILSCALE_INSTALLER_URL = "https://pkgs.tailscale.com/stable/tailscale-setup-latest.exe";
const ADMIN_AUTH_KEYS_PATH = "C:\\ProgramData\\ssh\\administrators_authorized_keys";
const CONNECT_STEP_IDS = [
  "tailscaleInstall",
  "tailscaleLogin",
  "opensshInstall",
  "writeKeyAndAcl",
  "startSshd",
  "selfCheck",
];

function psSingleQuote(value) {
  return "'" + String(value == null ? "" : value).replace(/'/g, "''") + "'";
}

function defaultWriteFileAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = filePath + ".tmp-" + process.pid + "-" + Date.now();
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, filePath);
}

/**
 * Validate single-line OpenSSH public key (ssh-ed25519 / ssh-rsa / ecdsa-sha2-*)
 * and compute its SHA256 fingerprint locally. No hardcoded keys live in source.
 */
function validateSshPublicKey(raw) {
  if (typeof raw !== "string") {
    return { ok: false, code: "EMPTY" };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, code: "EMPTY" };
  }
  if (/[\r\n]/.test(trimmed)) {
    return { ok: false, code: "MULTILINE" };
  }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, code: "INVALID_CHARS" };
  }
  const parts = trimmed.split(/\s+/);
  const type = parts[0] || "";
  if (!/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-[a-z0-9-]+)$/.test(type)) {
    return { ok: false, code: "INVALID_TYPE" };
  }
  const blob = parts[1] || "";
  if (!blob || blob.length < 24 || blob.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(blob)) {
    return { ok: false, code: "INVALID_BLOB" };
  }
  let keyBytes;
  try {
    keyBytes = Buffer.from(blob, "base64");
  } catch (_) {
    return { ok: false, code: "INVALID_BLOB" };
  }
  if (keyBytes.length < 16 || keyBytes.toString("base64") !== blob) {
    return { ok: false, code: "INVALID_BLOB" };
  }
  const fingerprint = "SHA256:" + crypto.createHash("sha256").update(keyBytes).digest("base64").replace(/=+$/, "");
  const comment = parts.slice(2).join(" ");
  const normalized = comment ? `${type} ${blob} ${comment}` : `${type} ${blob}`;
  return {
    ok: true,
    normalized,
    type,
    keyData: blob,
    comment,
    fingerprint,
  };
}

/**
 * Remove only lines matching the app-managed public key's (type, keyData) tuple
 * while preserving every other key and comment line intact.
 */
function filterOutManagedKey(fileContent, managedKey) {
  if (typeof fileContent !== "string") {
    return { content: "", removedCount: 0 };
  }
  const parsed = validateSshPublicKey(managedKey);
  if (!parsed.ok) {
    return { content: fileContent, removedCount: 0 };
  }
  const eol = /\r\n/.test(fileContent) ? "\r\n" : "\n";
  const hadTrailingNewline = /(?:\r\n|\n)$/.test(fileContent);
  const rawLines = fileContent.split(/\r?\n/);
  if (hadTrailingNewline && rawLines.length && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }
  let removedCount = 0;
  const kept = [];
  for (const line of rawLines) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("#")) {
      const toks = trimmed.split(/\s+/);
      if (toks[0] === parsed.type && toks[1] === parsed.keyData) {
        removedCount += 1;
        continue;
      }
    }
    kept.push(line);
  }
  const joined = kept.length ? kept.join(eol) + (hadTrailingNewline ? eol : "") : "";
  return { content: joined, removedCount };
}

function buildInstallOpenSshScript(resultPath) {
  const resQ = psSingleQuote(resultPath);
  return [
    "$ErrorActionPreference = 'Stop'",
    `$resPath = ${resQ}`,
    "$utf8NoBom = New-Object System.Text.UTF8Encoding($false)",
    "function Write-Result($ok, $skipped, $code, $detail) {",
    "  $json = @{ ok = [bool]$ok; skipped = [bool]$skipped; code = [string]$code; detail = [string]$detail } | ConvertTo-Json -Compress",
    "  [System.IO.File]::WriteAllText($resPath, $json, $utf8NoBom)",
    "}",
    "try {",
    "  $cap = Get-WindowsCapability -Online -Name 'OpenSSH.Server*' | Select-Object -First 1",
    "  if (-not $cap) { throw 'OpenSSH.Server capability not found' }",
    "  $skipped = $false",
    "  if ($cap.State -eq 'Installed') {",
    "    $skipped = $true",
    "  } else {",
    "    $addRes = Add-WindowsCapability -Online -Name $cap.Name",
    "    if ($addRes -and $addRes.RestartNeeded) {",
    "      Write-Result $true $false 'OK' 'restart_recommended'",
    "      exit 0",
    "    }",
    "  }",
    "  $svc = Get-Service -Name 'sshd' -ErrorAction SilentlyContinue",
    "  if (-not $svc) { throw 'sshd service not present after install' }",
    "  Write-Result $true $skipped 'OK' ''",
    "} catch {",
    "  Write-Result $false $false 'OPENSSH_INSTALL_FAILED' $_.Exception.Message",
    "  exit 1",
    "}",
    "",
  ].join("\r\n");
}

function buildWriteKeyAndAclScript(keyFilePath, resultPath, authFilePath = ADMIN_AUTH_KEYS_PATH) {
  const keyQ = psSingleQuote(keyFilePath);
  const resQ = psSingleQuote(resultPath);
  const authQ = psSingleQuote(authFilePath);
  return [
    "$ErrorActionPreference = 'Stop'",
    `$keyFile = ${keyQ}`,
    `$resPath = ${resQ}`,
    `$authFile = ${authQ}`,
    "$utf8NoBom = New-Object System.Text.UTF8Encoding($false)",
    "function Write-Result($ok, $skipped, $code, $detail) {",
    "  $json = @{ ok = [bool]$ok; skipped = [bool]$skipped; code = [string]$code; detail = [string]$detail } | ConvertTo-Json -Compress",
    "  [System.IO.File]::WriteAllText($resPath, $json, $utf8NoBom)",
    "}",
    "try {",
    "  $keyLine = ([System.IO.File]::ReadAllText($keyFile, $utf8NoBom)).Trim()",
    "  if ([string]::IsNullOrWhiteSpace($keyLine)) { throw 'empty key file' }",
    "  $parts = $keyLine -split '\\s+'",
    "  if ($parts.Length -lt 2) { throw 'invalid key format' }",
    "  $kType = $parts[0]",
    "  $kBlob = $parts[1]",
    "  $sshDir = Split-Path -Parent $authFile",
    "  if (-not (Test-Path $sshDir)) { New-Item -ItemType Directory -Force -Path $sshDir | Out-Null }",
    "  $lines = New-Object System.Collections.Generic.List[string]",
    "  $already = $false",
    "  if (Test-Path $authFile) {",
    "    foreach ($ln in [System.IO.File]::ReadAllLines($authFile, $utf8NoBom)) {",
    "      $t = $ln.Trim()",
    "      if ($t -and -not $t.StartsWith('#')) {",
    "        $lp = $t -split '\\s+'",
    "        if ($lp.Length -ge 2 -and $lp[0] -eq $kType -and $lp[1] -eq $kBlob) {",
    "          $already = $true",
    "        }",
    "      }",
    "      $lines.Add($ln)",
    "    }",
    "  }",
    "  if (-not $already) {",
    "    $lines.Add($keyLine)",
    "    [System.IO.File]::WriteAllLines($authFile, $lines.ToArray(), $utf8NoBom)",
    "  }",
    "  & icacls.exe $authFile /reset | Out-Null",
    "  if ($LASTEXITCODE -ne 0) { throw \"icacls /reset failed ($LASTEXITCODE)\" }",
    "  & icacls.exe $authFile /inheritance:r /grant:r '*S-1-5-32-544:(F)' /grant:r '*S-1-5-18:(F)' | Out-Null",
    "  if ($LASTEXITCODE -ne 0) { throw \"icacls ACL setup failed ($LASTEXITCODE)\" }",
    "  Write-Result $true $already 'OK' ''",
    "} catch {",
    "  Write-Result $false $false 'WRITE_KEY_ACL_FAILED' $_.Exception.Message",
    "  exit 1",
    "}",
    "",
  ].join("\r\n");
}

function buildStartSshdScript(resultPath) {
  const resQ = psSingleQuote(resultPath);
  return [
    "$ErrorActionPreference = 'Stop'",
    `$resPath = ${resQ}`,
    "$utf8NoBom = New-Object System.Text.UTF8Encoding($false)",
    "function Write-Result($ok, $skipped, $code, $detail) {",
    "  $json = @{ ok = [bool]$ok; skipped = [bool]$skipped; code = [string]$code; detail = [string]$detail } | ConvertTo-Json -Compress",
    "  [System.IO.File]::WriteAllText($resPath, $json, $utf8NoBom)",
    "}",
    "try {",
    "  Set-Service -Name 'sshd' -StartupType Automatic",
    "  $svc = Get-Service -Name 'sshd'",
    "  $alreadyRunning = ($svc.Status -eq 'Running')",
    "  if (-not $alreadyRunning) {",
    "    Start-Service -Name 'sshd'",
    "  }",
    "  $fw = Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue",
    "  if (-not $fw) {",
    "    New-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -DisplayName 'OpenSSH Server (sshd)' -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 | Out-Null",
    "  } elseif ($fw.Enabled -ne 'True') {",
    "    Enable-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' | Out-Null",
    "  }",
    "  $svcAfter = Get-Service -Name 'sshd'",
    "  if ($svcAfter.Status -ne 'Running') { throw ('sshd status: ' + $svcAfter.Status) }",
    "  Write-Result $true $alreadyRunning 'OK' ''",
    "} catch {",
    "  Write-Result $false $false 'SSHD_START_FAILED' $_.Exception.Message",
    "  exit 1",
    "}",
    "",
  ].join("\r\n");
}

function buildDisconnectScript(keyFilePath, resultPath, authFilePath = ADMIN_AUTH_KEYS_PATH) {
  const keyQ = psSingleQuote(keyFilePath);
  const resQ = psSingleQuote(resultPath);
  const authQ = psSingleQuote(authFilePath);
  return [
    "$ErrorActionPreference = 'Stop'",
    `$keyFile = ${keyQ}`,
    `$resPath = ${resQ}`,
    `$authFile = ${authQ}`,
    "$utf8NoBom = New-Object System.Text.UTF8Encoding($false)",
    "function Write-Result($ok, $removedCount, $sshdStopped, $code, $detail) {",
    "  $json = @{ ok = [bool]$ok; removedCount = [int]$removedCount; sshdStopped = [bool]$sshdStopped; code = [string]$code; detail = [string]$detail } | ConvertTo-Json -Compress",
    "  [System.IO.File]::WriteAllText($resPath, $json, $utf8NoBom)",
    "}",
    "try {",
    "  $removed = 0",
    "  $keyLine = ''",
    "  if ($keyFile -and (Test-Path $keyFile)) {",
    "    $keyLine = ([System.IO.File]::ReadAllText($keyFile, $utf8NoBom)).Trim()",
    "  }",
    "  if ($keyLine -and (Test-Path $authFile)) {",
    "    $parts = $keyLine -split '\\s+'",
    "    if ($parts.Length -ge 2) {",
    "      $kType = $parts[0]",
    "      $kBlob = $parts[1]",
    "      $kept = New-Object System.Collections.Generic.List[string]",
    "      foreach ($ln in [System.IO.File]::ReadAllLines($authFile, $utf8NoBom)) {",
    "        $t = $ln.Trim()",
    "        $isMatch = $false",
    "        if ($t -and -not $t.StartsWith('#')) {",
    "          $lp = $t -split '\\s+'",
    "          if ($lp.Length -ge 2 -and $lp[0] -eq $kType -and $lp[1] -eq $kBlob) {",
    "            $isMatch = $true",
    "          }",
    "        }",
    "        if ($isMatch) { $removed += 1 } else { $kept.Add($ln) }",
    "      }",
    "      if ($removed -gt 0) {",
    "        [System.IO.File]::WriteAllLines($authFile, $kept.ToArray(), $utf8NoBom)",
    "      }",
    "    }",
    "  }",
    "  $sshdStopped = $false",
    "  $svc = Get-Service -Name 'sshd' -ErrorAction SilentlyContinue",
    "  if ($svc) {",
    "    if ($svc.Status -ne 'Stopped') { Stop-Service -Name 'sshd' -Force }",
    "    Set-Service -Name 'sshd' -StartupType Manual -ErrorAction SilentlyContinue",
    "    $svcAfter = Get-Service -Name 'sshd' -ErrorAction SilentlyContinue",
    "    $sshdStopped = ($null -eq $svcAfter -or $svcAfter.Status -eq 'Stopped')",
    "  } else {",
    "    $sshdStopped = $true",
    "  }",
    "  Write-Result $true $removed $sshdStopped 'OK' ''",
    "} catch {",
    "  Write-Result $false 0 $false 'DISCONNECT_FAILED' $_.Exception.Message",
    "  exit 1",
    "}",
    "",
  ].join("\r\n");
}

/**
 * Mode-exclusivity A/B token swap:
 * - wantPaused = true  -> rotates active token.head to an internal local-only slot & marks authz.paused = true
 *                         so Muse's external bridge token gets 401 while the desktop app continues using MuseHost.
 * - wantPaused = false -> restores previous token.head & clears authz.paused so Muse's external bridge resumes.
 */
function applyExternalBridgePause({ userDataDir, settings, authz, wantPaused, writeFileAtomic }) {
  const atomicWrite = typeof writeFileAtomic === "function" ? writeFileAtomic : defaultWriteFileAtomic;
  const dir = userDataDir;
  const headPath = path.join(dir, "token.head");
  let curHead = "a";
  try {
    const h = fs.readFileSync(headPath, "utf8").trim();
    if (h === "b") curHead = "b";
  } catch (_) {}

  if (wantPaused) {
    if (!settings.bridgePaused) {
      settings.bridgePausedPrevHead = curHead;
      const localSlot = curHead === "b" ? "a" : "b";
      const localTok = crypto.randomBytes(32).toString("hex");
      atomicWrite(path.join(dir, `token.slot-${localSlot}`), localTok);
      atomicWrite(headPath, localSlot);
    }
    settings.bridgePaused = true;
    if (authz && typeof authz === "object") authz.paused = true;
  } else {
    const restoreHead =
      settings.bridgePausedPrevHead === "a" || settings.bridgePausedPrevHead === "b"
        ? settings.bridgePausedPrevHead
        : curHead;
    const restoreSlotPath = path.join(dir, `token.slot-${restoreHead}`);
    if (restoreHead !== curHead && fs.existsSync(restoreSlotPath)) {
      atomicWrite(headPath, restoreHead);
    }
    settings.bridgePaused = false;
    settings.bridgePausedPrevHead = "";
    if (authz && typeof authz === "object") delete authz.paused;
  }
  return { ok: true, bridgePaused: !!settings.bridgePaused };
}

function computeConnectReadiness(probe) {
  const missing = [];
  if (!probe || !probe.tailscaleInstalled) missing.push("tailscaleInstall");
  if (!probe || !probe.tailscaleLoggedIn) missing.push("tailscaleLogin");
  if (!probe || !probe.sshdRunning) missing.push("sshd");
  if (!probe || !probe.authorizedKeyPresent) missing.push("authorizedKey");

  if (missing.length === 0) {
    return { state: "ready", missing };
  }
  const hasAny =
    Boolean(probe && probe.tailscaleInstalled) ||
    Boolean(probe && probe.tailscaleLoggedIn) ||
    Boolean(probe && probe.sshdRunning) ||
    Boolean(probe && probe.authorizedKeyPresent);
  return { state: hasAny ? "partial" : "unconnected", missing };
}

function formatConnectionCard(info, labels = {}) {
  const L = Object.assign(
    {
      title: "Muse SSH Connect Info",
      device: "Device",
      ip: "Tailnet IP",
      user: "SSH User",
      sshd: "sshd",
      fingerprint: "Key Fingerprint",
      running: "running",
      stopped: "stopped",
      hint: "Send this block to your Muse in chat to test SSH connection.",
    },
    labels
  );
  const lines = [
    `[${L.title}]`,
    `${L.device}: ${info.deviceName || "-"}`,
    `${L.ip}: ${info.tailnetIp || "-"}`,
    `${L.user}: ${info.sshUser || "-"}`,
    `${L.sshd}: ${info.sshdRunning ? L.running : L.stopped}`,
    `${L.fingerprint}: ${info.fingerprint || "-"}`,
    L.hint,
  ];
  return lines.join("\n");
}

function execFileAsync(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, Object.assign({ windowsHide: true }, opts), (err, stdout, stderr) => {
      resolve({
        err: err || null,
        code: err && typeof err.code === "number" ? err.code : 0,
        stdout: String(stdout || ""),
        stderr: String(stderr || ""),
      });
    });
  });
}

function findTailscaleExe(fsMod = fs) {
  const candidates = [
    "C:\\Program Files\\Tailscale\\tailscale.exe",
    "C:\\Program Files (x86)\\Tailscale\\tailscale.exe",
  ];
  for (const p of candidates) {
    try {
      if (fsMod.existsSync(p)) return p;
    } catch (_) {}
  }
  return "";
}

async function resolveTailscaleExe() {
  const direct = findTailscaleExe();
  if (direct) return direct;
  const r = await execFileAsync("where.exe", ["tailscale.exe"], { timeout: 3000 });
  if (!r.err && r.stdout.trim()) {
    const first = r.stdout.trim().split(/\r?\n/)[0].trim();
    if (first && fs.existsSync(first)) return first;
  }
  return "";
}

async function getTailscaleStatus(exePath) {
  if (!exePath) {
    return { installed: false, loggedIn: false, backendState: "", deviceName: "", dnsName: "", tailnetIp: "" };
  }
  const r = await execFileAsync(exePath, ["status", "--json"], { timeout: 6000 });
  if (!r.stdout.trim()) {
    return { installed: true, loggedIn: false, backendState: "", deviceName: "", dnsName: "", tailnetIp: "" };
  }
  let parsed = null;
  try {
    parsed = JSON.parse(r.stdout);
  } catch (_) {
    return { installed: true, loggedIn: false, backendState: "", deviceName: "", dnsName: "", tailnetIp: "" };
  }
  const backendState = String((parsed && parsed.BackendState) || "");
  const selfNode = (parsed && parsed.Self) || {};
  const ips = Array.isArray(selfNode.TailscaleIPs) ? selfNode.TailscaleIPs : [];
  const ipv4 = ips.find((ip) => typeof ip === "string" && /^100\./.test(ip)) || ips[0] || "";
  const dnsName = typeof selfNode.DNSName === "string" ? selfNode.DNSName.replace(/\.$/, "") : "";
  const deviceName = String(selfNode.HostName || dnsName || os.hostname() || "");
  const loggedIn = backendState === "Running" && Boolean(ipv4);
  return {
    installed: true,
    loggedIn,
    backendState,
    deviceName,
    dnsName,
    tailnetIp: ipv4,
  };
}

function isAllowedTailscaleUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    return host === "tailscale.com" || host.endsWith(".tailscale.com");
  } catch (_) {
    return false;
  }
}

function downloadTailscaleInstaller(destPath, url = TAILSCALE_INSTALLER_URL, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    if (!isAllowedTailscaleUrl(url)) {
      return reject(new Error("TS_DOWNLOAD_UNTRUSTED_URL"));
    }
    const req = https.get(url, { timeout: 30000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) return reject(new Error("TS_DOWNLOAD_TOO_MANY_REDIRECTS"));
        const nextUrl = new URL(res.headers.location, url).toString();
        return downloadTailscaleInstaller(destPath, nextUrl, redirectsLeft - 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP_${res.statusCode}`));
      }
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      const file = fs.createWriteStream(destPath);
      res.pipe(file);
      file.on("finish", () => file.close(() => resolve(destPath)));
      file.on("error", (err) => {
        try { fs.unlinkSync(destPath); } catch (_) {}
        reject(err);
      });
    });
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("TS_DOWNLOAD_TIMEOUT"));
    });
  });
}

async function runTailscaleInstaller(installerPath) {
  const cmd = `$p = Start-Process -FilePath ${psSingleQuote(installerPath)} -Wait -PassThru; exit $p.ExitCode`;
  const r = await execFileAsync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", cmd], {
    timeout: 300000,
  });
  if (r.err) {
    const msg = `${r.stderr}\n${r.stdout}\n${r.err.message}`;
    if (/cancel|1223|取消/i.test(msg)) {
      return { ok: false, code: "UAC_CANCELLED", detail: msg.trim() };
    }
    return { ok: false, code: "TS_INSTALL_FAILED", detail: msg.trim() };
  }
  return { ok: true };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function triggerTailscaleLogin(exePath, { openExternal, pollStatus, timeoutMs = 180000, pollIntervalMs = 2000 } = {}) {
  let openedUrl = "";
  let child = null;
  try {
    child = spawn(exePath, ["login"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const onChunk = (chunk) => {
      const m = String(chunk || "").match(/https:\/\/[^\s"'<>]+tailscale\.com[^\s"'<>]*/i);
      if (m && !openedUrl) {
        openedUrl = m[0];
        if (typeof openExternal === "function") {
          Promise.resolve(openExternal(openedUrl)).catch(() => {});
        }
      }
    };
    if (child.stdout) child.stdout.on("data", onChunk);
    if (child.stderr) child.stderr.on("data", onChunk);
  } catch (_) {}

  const startedAt = Date.now();
  try {
    while (Date.now() - startedAt < timeoutMs) {
      const st = await (typeof pollStatus === "function" ? pollStatus() : getTailscaleStatus(exePath));
      if (st && st.loggedIn) {
        return { ok: true, status: st };
      }
      await sleep(pollIntervalMs);
    }
    return { ok: false, code: "TS_LOGIN_TIMEOUT" };
  } finally {
    if (child && !child.killed) {
      try { child.kill(); } catch (_) {}
    }
  }
}

async function querySshdService() {
  const r = await execFileAsync("sc.exe", ["query", "sshd"], { timeout: 5000 });
  const text = `${r.stdout}\n${r.stderr}`;
  if (r.err && (/1060/.test(text) || /not exist|不存在/i.test(text))) {
    return { installed: false, running: false };
  }
  if (/STATE\s*:\s*\d+\s+RUNNING/i.test(text) || /RUNNING/i.test(r.stdout)) {
    return { installed: true, running: true };
  }
  return { installed: true, running: !r.err && /4\s+RUNNING/.test(text) };
}

async function checkPort22Listening() {
  const r = await execFileAsync("netstat.exe", ["-ano", "-p", "TCP"], { timeout: 5000 });
  if (r.err) return false;
  return r.stdout
    .split(/\r?\n/)
    .some((line) => /^\s*TCP\s+\S+:22\s+\S+\s+LISTENING/i.test(line));
}

function probeAuthorizedKeys(authFilePath = ADMIN_AUTH_KEYS_PATH, managedKey = "", configuredKey = "") {
  const targetKey = managedKey || configuredKey || "";
  const parsed = validateSshPublicKey(targetKey);
  try {
    if (!fs.existsSync(authFilePath)) {
      return { present: false, accessRestricted: false };
    }
    const content = fs.readFileSync(authFilePath, "utf8");
    const lines = content.split(/\r?\n/);
    if (!parsed.ok) {
      const hasAnyKey = lines.some((l) => /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-)/.test(l.trim()));
      return { present: hasAnyKey, accessRestricted: false };
    }
    const found = lines.some((line) => {
      const t = line.trim();
      if (!t || t.startsWith("#")) return false;
      const toks = t.split(/\s+/);
      return toks[0] === parsed.type && toks[1] === parsed.keyData;
    });
    return { present: found, accessRestricted: false };
  } catch (err) {
    // Once ACL is locked to Administrators + SYSTEM, non-elevated reads hit EACCES/EPERM.
    if (err && (err.code === "EACCES" || err.code === "EPERM")) {
      return { present: Boolean(managedKey && parsed.ok), accessRestricted: true };
    }
    return { present: false, accessRestricted: false };
  }
}

async function runElevatedPowerShell(scriptContent, resultPath) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-uac-"));
  const ps1Path = path.join(tmpDir, "run.ps1");
  try {
    fs.writeFileSync(ps1Path, scriptContent, "utf8");
    const launchCmd = [
      `$argList = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ${psSingleQuote(ps1Path)})`,
      "$p = Start-Process -FilePath 'powershell.exe' -ArgumentList $argList -Verb RunAs -WindowStyle Hidden -Wait -PassThru",
      "exit $p.ExitCode",
    ].join("; ");
    const r = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", launchCmd],
      { timeout: 300000 }
    );
    if (resultPath && fs.existsSync(resultPath)) {
      try {
        return JSON.parse(fs.readFileSync(resultPath, "utf8").replace(/^\uFEFF/, ""));
      } catch (_) {}
    }
    if (r.err) {
      const msg = `${r.stderr}\n${r.stdout}\n${r.err.message}`;
      if (/cancel|1223|取消/i.test(msg)) {
        return { ok: false, skipped: false, code: "UAC_CANCELLED", detail: msg.trim() };
      }
      return { ok: false, skipped: false, code: "ELEVATED_EXEC_FAILED", detail: msg.trim() };
    }
    return { ok: true, skipped: false, code: "OK", detail: "" };
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}

function defaultRuntimeDeps() {
  return {
    resolveTailscaleExe,
    getTailscaleStatus,
    downloadTailscaleInstaller: async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-ts-"));
      const exe = path.join(tmpDir, "tailscale-setup-latest.exe");
      await downloadTailscaleInstaller(exe);
      return {
        installerPath: exe,
        cleanup: () => { try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {} },
      };
    },
    runTailscaleInstaller,
    triggerTailscaleLogin,
    querySshdService,
    checkPort22Listening,
    probeAuthorizedKeys: (managedKey, configuredKey) =>
      probeAuthorizedKeys(ADMIN_AUTH_KEYS_PATH, managedKey, configuredKey),
    installOpenSshElevated: async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-ssh-"));
      const resPath = path.join(tmpDir, "result.json");
      try {
        return await runElevatedPowerShell(buildInstallOpenSshScript(resPath), resPath);
      } finally {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
      }
    },
    writeKeyAndAclElevated: async (normalizedKey) => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-key-"));
      const keyPath = path.join(tmpDir, "key.pub");
      const resPath = path.join(tmpDir, "result.json");
      try {
        fs.writeFileSync(keyPath, normalizedKey + "\n", "utf8");
        return await runElevatedPowerShell(buildWriteKeyAndAclScript(keyPath, resPath), resPath);
      } finally {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
      }
    },
    startSshdElevated: async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-sshd-"));
      const resPath = path.join(tmpDir, "result.json");
      try {
        return await runElevatedPowerShell(buildStartSshdScript(resPath), resPath);
      } finally {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
      }
    },
    disconnectElevated: async (managedKey) => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "muse-disc-"));
      const keyPath = path.join(tmpDir, "key.pub");
      const resPath = path.join(tmpDir, "result.json");
      try {
        fs.writeFileSync(keyPath, (managedKey || "") + (managedKey ? "\n" : ""), "utf8");
        return await runElevatedPowerShell(buildDisconnectScript(keyPath, resPath), resPath);
      } finally {
        try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
      }
    },
    openExternal: () => Promise.resolve(),
    sshUser: () => {
      try { return os.userInfo().username || ""; } catch (_) { return process.env.USERNAME || ""; }
    },
  };
}

async function probeConnectStatus({ settings = {}, deps = {} } = {}) {
  const d = Object.assign(defaultRuntimeDeps(), deps);
  const tsExe = await d.resolveTailscaleExe();
  const tsStatus = tsExe
    ? await d.getTailscaleStatus(tsExe)
    : { installed: false, loggedIn: false, backendState: "", deviceName: "", dnsName: "", tailnetIp: "" };
  const sshd = await d.querySshdService();
  const port22Listening = sshd.running ? await d.checkPort22Listening() : false;
  const managedKey = String(settings.sshManagedKey || "");
  const configuredKey = String(settings.sshPublicKey || "");
  const keyProbe = await Promise.resolve(d.probeAuthorizedKeys(managedKey, configuredKey));
  const parsedKey = validateSshPublicKey(managedKey || configuredKey);
  const readinessInfo = computeConnectReadiness({
    tailscaleInstalled: Boolean(tsExe || tsStatus.installed),
    tailscaleLoggedIn: Boolean(tsStatus.loggedIn),
    sshdRunning: Boolean(sshd.running),
    authorizedKeyPresent: Boolean(keyProbe && keyProbe.present),
  });
  const accessMode = settings.accessMode === "ssh" ? "ssh" : "host";
  const sshUser = typeof d.sshUser === "function" ? d.sshUser() : String(d.sshUser || "");
  const deviceName = tsStatus.dnsName || tsStatus.deviceName || os.hostname() || "";
  const fingerprint = parsedKey.ok ? parsedKey.fingerprint : "";
  const card =
    readinessInfo.state === "ready"
      ? formatConnectionCard(
          {
            deviceName,
            tailnetIp: tsStatus.tailnetIp,
            sshUser,
            sshdRunning: sshd.running,
            fingerprint,
          },
          d.cardLabels
        )
      : "";

  return {
    tailscaleInstalled: Boolean(tsExe || tsStatus.installed),
    tailscaleLoggedIn: Boolean(tsStatus.loggedIn),
    tailscaleExe: tsExe || "",
    deviceName,
    dnsName: tsStatus.dnsName || "",
    tailnetIp: tsStatus.tailnetIp || "",
    sshdInstalled: Boolean(sshd.installed),
    sshdRunning: Boolean(sshd.running),
    port22Listening: Boolean(port22Listening),
    authorizedKeyPresent: Boolean(keyProbe && keyProbe.present),
    authorizedKeyAccessRestricted: Boolean(keyProbe && keyProbe.accessRestricted),
    readiness: readinessInfo.state,
    missing: readinessInfo.missing,
    accessMode,
    bridgePaused: !!settings.bridgePaused,
    sshUser,
    fingerprint,
    card,
  };
}

function initialSteps() {
  return CONNECT_STEP_IDS.map((id) => ({ id, status: "pending", reason: "" }));
}

async function runOneClickConnectFlow({
  publicKey,
  onProgress,
  enterSshMode,
  deps = {},
  translateError,
} = {}) {
  const errText = (code, fallback) => {
    if (typeof translateError === "function") return translateError(code, fallback);
    return fallback || code;
  };
  const keyCheck = validateSshPublicKey(publicKey);
  if (!keyCheck.ok) {
    return {
      ok: false,
      code: keyCheck.code,
      error: errText(keyCheck.code, keyCheck.code),
      steps: initialSteps(),
    };
  }

  const d = Object.assign(defaultRuntimeDeps(), deps);
  const steps = initialSteps();
  const emit = (currentStep, running) => {
    if (typeof onProgress === "function") {
      onProgress({
        running: !!running,
        currentStep: currentStep || "",
        steps: steps.map((s) => Object.assign({}, s)),
      });
    }
  };
  const failAt = (idx, code, detail) => {
    const reason = errText(code, detail || code);
    steps[idx].status = "failed";
    steps[idx].reason = reason;
    emit(steps[idx].id, false);
    return { ok: false, failedStep: steps[idx].id, code, error: reason, steps };
  };

  // Step 1: Detect & install Tailscale
  steps[0].status = "running";
  emit(steps[0].id, true);
  let tsExe = "";
  try {
    tsExe = await d.resolveTailscaleExe();
    if (tsExe) {
      steps[0].status = "skipped";
    } else {
      let dl;
      try {
        dl = await d.downloadTailscaleInstaller();
      } catch (err) {
        return failAt(0, "TS_DOWNLOAD_FAILED", err && err.message);
      }
      try {
        const installRes = await d.runTailscaleInstaller(dl.installerPath);
        if (!installRes || !installRes.ok) {
          return failAt(0, (installRes && installRes.code) || "TS_INSTALL_FAILED", installRes && installRes.detail);
        }
      } finally {
        if (dl && typeof dl.cleanup === "function") dl.cleanup();
      }
      tsExe = await d.resolveTailscaleExe();
      if (!tsExe) {
        return failAt(0, "TS_INSTALL_FAILED", "tailscale.exe not found after install");
      }
      steps[0].status = "done";
    }
  } catch (err) {
    return failAt(0, "TS_INSTALL_FAILED", err && err.message);
  }
  emit(steps[0].id, true);

  // Step 2: Check / launch Tailscale login (browser-only, no password touched)
  steps[1].status = "running";
  emit(steps[1].id, true);
  let tsStatus;
  try {
    tsStatus = await d.getTailscaleStatus(tsExe);
    if (tsStatus && tsStatus.loggedIn) {
      steps[1].status = "skipped";
    } else {
      const loginRes = await d.triggerTailscaleLogin(tsExe, {
        openExternal: d.openExternal,
        pollStatus: () => d.getTailscaleStatus(tsExe),
      });
      if (!loginRes || !loginRes.ok) {
        return failAt(1, (loginRes && loginRes.code) || "TS_LOGIN_TIMEOUT", loginRes && loginRes.detail);
      }
      tsStatus = loginRes.status || (await d.getTailscaleStatus(tsExe));
      steps[1].status = "done";
    }
  } catch (err) {
    return failAt(1, "TS_LOGIN_TIMEOUT", err && err.message);
  }
  emit(steps[1].id, true);

  // Step 3: Enable Windows OpenSSH.Server via UAC-elevated script
  steps[2].status = "running";
  emit(steps[2].id, true);
  try {
    const sshdBefore = await d.querySshdService();
    if (sshdBefore && sshdBefore.installed) {
      steps[2].status = "skipped";
    } else {
      const res = await d.installOpenSshElevated();
      if (!res || !res.ok) {
        return failAt(2, (res && res.code) || "OPENSSH_INSTALL_FAILED", res && res.detail);
      }
      steps[2].status = res.skipped ? "skipped" : "done";
    }
  } catch (err) {
    return failAt(2, "OPENSSH_INSTALL_FAILED", err && err.message);
  }
  emit(steps[2].id, true);

  // Step 4: Write public key to administrators_authorized_keys + fix ACL
  steps[3].status = "running";
  emit(steps[3].id, true);
  try {
    const res = await d.writeKeyAndAclElevated(keyCheck.normalized);
    if (!res || !res.ok) {
      return failAt(3, (res && res.code) || "WRITE_KEY_ACL_FAILED", res && res.detail);
    }
    steps[3].status = "done";
  } catch (err) {
    return failAt(3, "WRITE_KEY_ACL_FAILED", err && err.message);
  }
  emit(steps[3].id, true);

  // Step 5: Start sshd & set Automatic + confirm port 22 listening
  steps[4].status = "running";
  emit(steps[4].id, true);
  try {
    const res = await d.startSshdElevated();
    if (!res || !res.ok) {
      return failAt(4, (res && res.code) || "SSHD_START_FAILED", res && res.detail);
    }
    const listening = await d.checkPort22Listening();
    if (!listening) {
      return failAt(4, "PORT_22_NOT_LISTENING", "TCP :22 not listening");
    }
    steps[4].status = "done";
  } catch (err) {
    return failAt(4, "SSHD_START_FAILED", err && err.message);
  }
  emit(steps[4].id, true);

  // Step 6: Self-check, transition to SSH mode (closes external MuseHost bridge), build card
  steps[5].status = "running";
  emit(steps[5].id, true);
  try {
    tsStatus = await d.getTailscaleStatus(tsExe);
    const sshdNow = await d.querySshdService();
    const listeningNow = await d.checkPort22Listening();
    if (!tsStatus || !tsStatus.loggedIn || !tsStatus.tailnetIp || !sshdNow.running || !listeningNow) {
      return failAt(5, "SELF_CHECK_FAILED", "tailscale/sshd/port22 self-check incomplete");
    }
    if (typeof enterSshMode === "function") {
      await enterSshMode({ normalizedKey: keyCheck.normalized });
    }
    const sshUser = typeof d.sshUser === "function" ? d.sshUser() : String(d.sshUser || "");
    const deviceName = tsStatus.dnsName || tsStatus.deviceName || os.hostname() || "";
    const card = formatConnectionCard(
      {
        deviceName,
        tailnetIp: tsStatus.tailnetIp,
        sshUser,
        sshdRunning: true,
        fingerprint: keyCheck.fingerprint,
      },
      d.cardLabels
    );
    steps[5].status = "done";
    emit(steps[5].id, false);
    return {
      ok: true,
      steps,
      normalizedKey: keyCheck.normalized,
      fingerprint: keyCheck.fingerprint,
      deviceName,
      tailnetIp: tsStatus.tailnetIp,
      sshUser,
      card,
    };
  } catch (err) {
    return failAt(5, "SELF_CHECK_FAILED", err && err.message);
  }
}

async function runDisconnectFlow({ managedKey, fallbackKey, exitSshMode, deps = {}, translateError } = {}) {
  const errText = (code, fallback) => {
    if (typeof translateError === "function") return translateError(code, fallback);
    return fallback || code;
  };
  const d = Object.assign(defaultRuntimeDeps(), deps);
  const targetKey = managedKey || fallbackKey || "";
  const res = await d.disconnectElevated(targetKey);
  if (!res || !res.ok) {
    const code = (res && res.code) || "DISCONNECT_FAILED";
    return {
      ok: false,
      code,
      error: errText(code, (res && res.detail) || code),
    };
  }
  if (typeof exitSshMode === "function") {
    await exitSshMode();
  }
  return {
    ok: true,
    removedCount: Number(res.removedCount || 0),
    sshdStopped: Boolean(res.sshdStopped),
  };
}

function classifyTailscaleState(status) {
  if (!status || !status.installed) return "not_installed";
  return status.loggedIn ? "connected" : "logged_out";
}

async function getTailscaleQuickStatus(deps = {}) {
  const resolveFn = typeof deps.resolveTailscaleExe === "function" ? deps.resolveTailscaleExe : resolveTailscaleExe;
  const statusFn = typeof deps.getTailscaleStatus === "function" ? deps.getTailscaleStatus : getTailscaleStatus;
  try {
    const exe = await resolveFn();
    if (!exe) {
      return {
        state: "not_installed",
        installed: false,
        loggedIn: false,
        deviceName: "",
        dnsName: "",
        tailnetIp: "",
      };
    }
    const st = await statusFn(exe);
    const normalized = Object.assign(
      { installed: true, loggedIn: false, deviceName: "", dnsName: "", tailnetIp: "" },
      st || {}
    );
    return {
      state: classifyTailscaleState(normalized),
      installed: Boolean(normalized.installed),
      loggedIn: Boolean(normalized.loggedIn),
      deviceName: normalized.dnsName || normalized.deviceName || "",
      dnsName: normalized.dnsName || "",
      tailnetIp: normalized.tailnetIp || "",
    };
  } catch (_) {
    return {
      state: "not_installed",
      installed: false,
      loggedIn: false,
      deviceName: "",
      dnsName: "",
      tailnetIp: "",
    };
  }
}

module.exports = {
  TAILSCALE_INSTALLER_URL,
  ADMIN_AUTH_KEYS_PATH,
  CONNECT_STEP_IDS,
  psSingleQuote,
  validateSshPublicKey,
  filterOutManagedKey,
  buildInstallOpenSshScript,
  buildWriteKeyAndAclScript,
  buildStartSshdScript,
  buildDisconnectScript,
  applyExternalBridgePause,
  computeConnectReadiness,
  formatConnectionCard,
  isAllowedTailscaleUrl,
  findTailscaleExe,
  getTailscaleStatus,
  classifyTailscaleState,
  getTailscaleQuickStatus,
  downloadTailscaleInstaller,
  triggerTailscaleLogin,
  querySshdService,
  checkPort22Listening,
  probeAuthorizedKeys,
  probeConnectStatus,
  runOneClickConnectFlow,
  runDisconnectFlow,
};
