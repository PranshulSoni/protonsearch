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
  ; ProtonSearch 2.x is this app under its old name. Its silent uninstaller removes only the
  ; program; the data folder, WebView2 profile and sign-in entry are shared with Swoop and stay.
  IfFileExists "$LOCALAPPDATA\ProtonSearch\uninstall.exe" 0 v2_done
    nsExec::Exec 'taskkill /F /IM ProtonSearch.exe'
    Sleep 500
    ExecWait '"$LOCALAPPDATA\ProtonSearch\uninstall.exe" /S _?=$LOCALAPPDATA\ProtonSearch'
    Delete "$LOCALAPPDATA\ProtonSearch\uninstall.exe"
    RMDir "$LOCALAPPDATA\ProtonSearch"
  v2_done:
!macroend

; Takes the `swoop` command out of the user's PATH (an update puts it back at the next start).
!macro NSIS_HOOK_PREUNINSTALL
  nsExec::Exec '"$INSTDIR\Swoop.exe" --remove-cli'
!macroend
