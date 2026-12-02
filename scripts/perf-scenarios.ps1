#Requires -Version 5.1
# Objective 17: the standard scenarios, measured with perf-baseline.ps1.
# Restarts the release copy (run-release.ps1), so run it after a build.
#   powershell -NoProfile -File scripts/perf-scenarios.ps1
param([int]$Settle = 60, [int]$Seconds = 15)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$measure = { param($label) & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'perf-baseline.ps1') -Label $label -Seconds $Seconds -Json }
$shell = New-Object -ComObject WScript.Shell

$t0 = Get-Date
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'run-release.ps1') | Out-Null
Start-Sleep -Seconds $Settle
& $measure 'cold start + settle'

# Launcher (default Alt+Space), shown and then hidden again.
$shell.SendKeys('% ')
Start-Sleep -Seconds 3
& $measure 'launcher open'
$shell.SendKeys('{ESC}')
Start-Sleep -Seconds 5
& $measure 'launcher hidden again'

# Main window: starting the exe again shows the running instance's main window.
Start-Process explorer.exe -ArgumentList (Join-Path $env:USERPROFILE 'ProtonSearch-Release\dev\ProtonSearch.exe')
Start-Sleep -Seconds 6
& $measure 'main window open'
