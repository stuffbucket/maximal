; Maximal's NSIS installer hooks (bundle.windows.nsis.installerHooks in
; tauri.conf.json).
;
; These hooks run before Tauri's CheckIfAppIsRunning. Stop the shell first so
; that check cannot wait indefinitely for a tray-only process. Do not use /T on
; maximal-shell.exe: during an in-place update the installer is its descendant,
; and killing the shell's process tree would kill the installer too. Stop the
; proxy sidecar tree explicitly afterward so its binary can be replaced or
; removed. The maximal-mcp-broker.exe kill stays for upgrades from older
; versions that shipped it (this version doesn't). taskkill fails when nothing
; matches; that's fine.
;
; user-path.ps1 (a bundle resource, see tauri.windows.conf.json) keeps the
; install directory on the user PATH so the `maximal` CLI works in any
; terminal. It runs after every install and update, and before an uninstall
; that isn't part of an update. A failure is logged and doesn't fail the
; install.

!define MAXIMAL_USER_PATH_PS1 '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\windows\user-path.ps1"'

!macro NSIS_HOOK_PREINSTALL
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM maximal-shell.exe'
  Pop $0
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM maximal.exe /T'
  Pop $0
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM maximal-mcp-broker.exe /T'
  Pop $0
!macroend

!macro NSIS_HOOK_POSTINSTALL
  nsExec::ExecToLog '${MAXIMAL_USER_PATH_PS1} -Action Add -InstallDir "$INSTDIR"'
  Pop $0
  ${If} $0 != 0
    DetailPrint "Could not add $INSTDIR to the user PATH ($0)."
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM maximal-shell.exe'
  Pop $0
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM maximal.exe /T'
  Pop $0
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /IM maximal-mcp-broker.exe /T'
  Pop $0
  ${If} $UpdateMode <> 1
    nsExec::ExecToLog '${MAXIMAL_USER_PATH_PS1} -Action Remove -InstallDir "$INSTDIR"'
    Pop $0
  ${EndIf}
!macroend
