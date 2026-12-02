; Replaces ProtonSearch v1 (Inno Setup, %LOCALAPPDATA%\Programs\protonsearch) on install.
; v1's own uninstaller is NOT run: it deletes %APPDATA%\protonsearch, which holds the v1
; data v2 migrates from and v2's own data (v2 subfolder). Only v1's program files,
; shortcuts, login entry and uninstall entry are removed; user data stays.
!macro NSIS_HOOK_PREINSTALL
  IfFileExists "$LOCALAPPDATA\Programs\protonsearch\protonsearch.exe" 0 v1_done
    nsExec::Exec 'taskkill /F /IM protonsearch.exe'
    nsExec::Exec 'taskkill /F /IM hermes.exe'
    Sleep 500
    RMDir /r "$LOCALAPPDATA\Programs\protonsearch"
    RMDir /r "$SMPROGRAMS\protonsearch"
    Delete "$DESKTOP\protonsearch.lnk"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "protonsearch"
    DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\protonsearch_is1"
  v1_done:
!macroend
