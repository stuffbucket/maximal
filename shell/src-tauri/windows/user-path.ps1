# Keeps Maximal's install directory on the user's PATH so `maximal` works in
# any terminal. The NSIS installer hooks (hooks.nsh) run it with -Action Add
# after every install or update and with -Action Remove before an uninstall.
#
# It edits HKCU\Environment\Path directly, keeping entries such as
# %USERPROFILE%\bin unexpanded, then broadcasts WM_SETTINGCHANGE so terminals
# started afterwards see the change without signing out.
#
# Add also retires the CLI-only install the PowerShell installer used to make
# under %LOCALAPPDATA%\Programs\maximal: its PATH entry and files. It does not
# run that copy's `maximal uninstall`, which would turn off app integrations
# the app now serves. The Add/Remove Programs key it wrote is the same key the
# app's installer now owns (registry keys ignore case), so only the uninstall
# command that pointed at the old helper is removed from it.

#Requires -Version 5.1

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('Add', 'Remove')]
  [string]$Action,
  [Parameter(Mandatory = $true)]
  [string]$InstallDir
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$LegacyDir = Join-Path $env:LOCALAPPDATA 'Programs\maximal'
$ArpKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Maximal'

function ConvertTo-ComparablePath {
  param([string]$Dir)
  return [Environment]::ExpandEnvironmentVariables($Dir).Trim().TrimEnd([char[]]'\')
}

function Send-EnvironmentChanged {
  if (-not ('Maximal.EnvironmentBroadcast' -as [type])) {
    Add-Type -Namespace Maximal -Name EnvironmentBroadcast -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll", SetLastError = true, CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
public static extern System.IntPtr SendMessageTimeout(
  System.IntPtr hWnd, uint Msg, System.UIntPtr wParam, string lParam,
  uint fuFlags, uint uTimeout, out System.UIntPtr lpdwResult);
'@
  }
  $HWND_BROADCAST = [IntPtr]0xffff
  $WM_SETTINGCHANGE = 0x1A
  $SMTO_ABORTIFHUNG = 0x2
  $result = [UIntPtr]::Zero
  [void][Maximal.EnvironmentBroadcast]::SendMessageTimeout(
    $HWND_BROADCAST, $WM_SETTINGCHANGE, [UIntPtr]::Zero, 'Environment',
    $SMTO_ABORTIFHUNG, 5000, [ref]$result)
}

$target = ConvertTo-ComparablePath $InstallDir
$legacy = ConvertTo-ComparablePath $LegacyDir

# Rewrite the user PATH: drop every copy of the install dir and the legacy
# dir, then append the install dir once when adding.
$environment = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
try {
  $current = [string]$environment.GetValue(
    'Path', '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
  $entries = @($current -split ';' | Where-Object { $_.Trim() -ne '' })
  $kept = @($entries | Where-Object {
    $entry = ConvertTo-ComparablePath $_
    $entry -ine $target -and $entry -ine $legacy
  })
  if ($Action -eq 'Add') { $kept += $InstallDir.TrimEnd([char[]]'\') }
  $updated = $kept -join ';'
  if ($updated -ne $current) {
    if ($updated) {
      $environment.SetValue('Path', $updated, [Microsoft.Win32.RegistryValueKind]::ExpandString)
    } else {
      $environment.DeleteValue('Path', $false)
    }
    Send-EnvironmentChanged
    Write-Host "Updated the user PATH ($Action $InstallDir)."
  }
} finally {
  $environment.Close()
}

if ($Action -ne 'Add' -or $legacy -ieq $target) { exit 0 }

# Retire the old CLI-only install. Stop only processes running from it.
if (Test-Path -LiteralPath $LegacyDir) {
  Get-Process -Name 'maximal', 'maximal-mcp-broker' -ErrorAction SilentlyContinue |
    Where-Object {
      $_.Path -and (ConvertTo-ComparablePath (Split-Path -Parent $_.Path)) -ieq $legacy
    } |
    Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 500
  Remove-Item -LiteralPath $LegacyDir -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host "Removed the CLI-only install at $LegacyDir."
}
$quiet = Get-ItemProperty -LiteralPath $ArpKey -Name 'QuietUninstallString' -ErrorAction SilentlyContinue
if ($quiet -and $quiet.QuietUninstallString -like '*uninstall.ps1*') {
  Remove-ItemProperty -LiteralPath $ArpKey -Name 'QuietUninstallString' -ErrorAction SilentlyContinue
}
