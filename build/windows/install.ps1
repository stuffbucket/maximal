# maximal Windows installer.
#
# Installs the full Maximal app — the tray app, the `maximal` CLI it runs as
# its proxy, and the sealed plugin generation — by downloading the release's
# NSIS installer (maximal-<tag>-windows-x64-setup.exe), verifying its SHA-256
# and running it silently. The app installs per-user under
# %LOCALAPPDATA%\Maximal with no admin prompt, starts afterwards, and keeps
# itself updated.
#
# The installer puts its directory on the user PATH (shell/src-tauri/windows/
# user-path.ps1) and retires the CLI-only install this script used to make
# under %LOCALAPPDATA%\Programs\maximal. This script then refreshes the
# current session's PATH, so `maximal` works in this terminal right away.
#
# Windows Authenticode signing remains deferred. On first launch,
# Windows SmartScreen will warn; the Pages site carries the
# "More info → Run anyway" instructions.
#
# Usage:
#   # Latest:
#   iex (irm https://github.com/stuffbucket/maximal/releases/latest/download/install.ps1)
#   # Specific version:
#   $env:MAXIMAL_INSTALL_VERSION = 'v0.6.0'; iex (irm ...)
#   # The old COPILOT_API_VERSION / _REPO / _BASE_URL names still work, with
#   # a warning, when the MAXIMAL_INSTALL_* name is unset.
#   # Uninstall: Settings → Apps → Installed apps → Maximal.

#Requires -Version 5.1

[CmdletBinding()]
param(
  [string]$Version = $env:MAXIMAL_INSTALL_VERSION,
  [string]$Repo = $env:MAXIMAL_INSTALL_REPO,
  # Override the download origin. When set, the installer + sha256 are fetched
  # from "<BaseUrl>/<setupName>" instead of the GitHub Releases URL. Lets the
  # Windows smoke workflow (.github/workflows/windows-shell-dev.yml) point the
  # script at an unreleased build. Empty = the normal GitHub Releases path.
  [string]$BaseUrl = $env:MAXIMAL_INSTALL_BASE_URL,
  # Install without starting the app afterwards (automation).
  [switch]$NoStart = ($env:MAXIMAL_INSTALL_NO_START -eq '1')
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

# A parameter left unset falls back to the deprecated name of its variable.
function Resolve-DeprecatedEnv {
  param([string]$Value, [string]$Name, [string]$OldName)
  if ($Value) { return $Value }
  $old = [Environment]::GetEnvironmentVariable($OldName)
  if ($old) { Write-Warning "$OldName is deprecated; set $Name instead." }
  return $old
}
$Version = Resolve-DeprecatedEnv $Version 'MAXIMAL_INSTALL_VERSION' 'COPILOT_API_VERSION'
$Repo = Resolve-DeprecatedEnv $Repo 'MAXIMAL_INSTALL_REPO' 'COPILOT_API_REPO'
$BaseUrl = Resolve-DeprecatedEnv $BaseUrl 'MAXIMAL_INSTALL_BASE_URL' 'COPILOT_API_BASE_URL'

if (-not $Repo) {
  # Default to the repo this script ships from. Override with
  # MAXIMAL_INSTALL_REPO=<owner>/<name> when staging from a fork.
  $Repo = 'stuffbucket/maximal'
}

$DownloadDir = Join-Path $env:TEMP "maximal-install-$(Get-Random)"

function Resolve-LatestVersion {
  param([string]$Repo)
  $api = "https://api.github.com/repos/$Repo/releases/latest"
  Write-Host "Resolving latest release from $api ..." -ForegroundColor Cyan
  $headers = @{ 'Accept' = 'application/vnd.github+json' }
  if ($env:GITHUB_TOKEN) { $headers['Authorization'] = "Bearer $env:GITHUB_TOKEN" }
  $rel = Invoke-RestMethod -Uri $api -Headers $headers -UseBasicParsing
  return $rel.tag_name
}

function Download-File {
  param([string]$Url, [string]$Dest)
  Write-Host "  ↓ $Url" -ForegroundColor DarkGray
  Invoke-WebRequest -Uri $Url -OutFile $Dest -UseBasicParsing -MaximumRedirection 10
}

function Verify-Sha256 {
  param([string]$File, [string]$ExpectedSha256File)
  # The .sha256 file ships as `<sha>  <filename>` (sha256sum output).
  $expectedLine = (Get-Content -LiteralPath $ExpectedSha256File -Raw).Trim()
  $expected = ($expectedLine -split '\s+')[0]
  $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $File).Hash.ToLower()
  if ($expected.ToLower() -ne $actual) {
    throw "SHA-256 mismatch for $File`n  expected: $expected`n  got:      $actual"
  }
  Write-Host "  ✓ SHA-256 verified" -ForegroundColor Green
}

# Bring this session's PATH in line with the user PATH the installer just
# updated, keeping anything else this session added: append user entries the
# session lacks and drop the retired CLI-only directory. New terminals read the
# registry themselves.
function Update-SessionPath {
  $legacy = (Join-Path $env:LOCALAPPDATA 'Programs\maximal').TrimEnd([char[]]'\')
  $session = @($env:Path -split ';' | Where-Object {
    $_ -and $_.Trim().TrimEnd([char[]]'\') -ine $legacy
  })
  $user = [Environment]::GetEnvironmentVariable('Path', 'User')
  foreach ($entry in @($user -split ';' | Where-Object { $_ })) {
    $known = $session | Where-Object {
      $_.Trim().TrimEnd([char[]]'\') -ieq $entry.Trim().TrimEnd([char[]]'\')
    }
    if (-not $known) { $session += $entry }
  }
  $env:Path = $session -join ';'
}

# ─────────────────────────────────────────────────────────────────────
# Main flow
# ─────────────────────────────────────────────────────────────────────

if (-not $Version) { $Version = Resolve-LatestVersion -Repo $Repo }
if (-not $Version.StartsWith('v')) { $Version = "v$Version" }

Write-Host "Installing Maximal $Version from $Repo" -ForegroundColor Cyan

# 1. Download the installer + sha256 ─────────────────────────────────
New-Item -ItemType Directory -Force -Path $DownloadDir | Out-Null
$setupName = "maximal-$Version-windows-x64-setup.exe"
$shaName = "$setupName.sha256"
if ($BaseUrl) {
  $origin = $BaseUrl.TrimEnd('/')
} else {
  $origin = "https://github.com/$Repo/releases/download/$Version"
}
$setupPath = Join-Path $DownloadDir $setupName
$shaPath = Join-Path $DownloadDir $shaName

Write-Host 'Downloading...' -ForegroundColor Cyan
Download-File -Url "$origin/$setupName" -Dest $setupPath
Download-File -Url "$origin/$shaName" -Dest $shaPath
Verify-Sha256 -File $setupPath -ExpectedSha256File $shaPath

# 2. Run the installer silently; /R starts the app when it finishes ──
Write-Host 'Running the installer...' -ForegroundColor Cyan
$installerArgs = @('/S')
if (-not $NoStart) { $installerArgs += '/R' }
$installer = Start-Process -FilePath $setupPath -ArgumentList $installerArgs -PassThru
if (-not $installer.WaitForExit(300000)) {
  Stop-Process -Id $installer.Id -Force -ErrorAction SilentlyContinue
  throw 'The Maximal installer did not finish within 5 minutes.'
}
if ($installer.ExitCode -ne 0) {
  throw "The Maximal installer failed with exit code $($installer.ExitCode)."
}
Write-Host '  ✓ Installed Maximal' -ForegroundColor Green

# 3. Make `maximal` available in this terminal ──────────────────────
Update-SessionPath
$cli = Get-Command maximal -CommandType Application -ErrorAction SilentlyContinue |
  Select-Object -First 1
if (-not $cli) {
  throw 'Maximal installed, but `maximal` is not on PATH. Open a new terminal, or reinstall from the Maximal installer.'
}
Write-Host "  ✓ ``maximal`` is on PATH ($($cli.Source))" -ForegroundColor Green

# 4. Cleanup tempdir ────────────────────────────────────────────────
Remove-Item -LiteralPath $DownloadDir -Recurse -Force -ErrorAction SilentlyContinue

Write-Host ''
Write-Host 'Install complete.' -ForegroundColor Green
if (-not $NoStart) {
  Write-Host '  Maximal is running in the system tray; it finishes setup there.'
}
Write-Host '  `maximal` works in this terminal and in any new one.'
