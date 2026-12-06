$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
if (Test-Path "F:\rust\cargo\bin\cargo.exe") {
  $env:CARGO_HOME = "F:\rust\cargo"
  $env:RUSTUP_HOME = "F:\rust\rustup"
  $env:PATH = "F:\rust\cargo\bin;" + $env:PATH
}
$env:RUSTFLAGS = "-C target-feature=+crt-static"
Push-Location $here
try {
  & cargo build --release
  if ($LASTEXITCODE -ne 0) {
    throw "cargo build failed with exit code $LASTEXITCODE"
  }
  $exe = Join-Path $here "target\release\muse-capture.exe"
  if (-not (Test-Path $exe)) {
    throw "muse-capture.exe not found at $exe"
  }
  $info = Get-Item $exe
  Write-Host ("Built {0} ({1} bytes)" -f $info.FullName, $info.Length)
} finally {
  Pop-Location
}
