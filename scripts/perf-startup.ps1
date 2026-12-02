#Requires -Version 5.1
# Objective 17: ProtonSearch.exe committed memory over the first seconds after launch,
# next to the indexing phases (PS_PHASE_LOG), to find what a startup spike belongs to.
# Copies the release build like run-release.ps1, then starts it with the log enabled.
#   powershell -NoProfile -File scripts/perf-startup.ps1 [-Seconds 75]
param([int]$Seconds = 75, [string]$Exe = '')
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$dir = Join-Path $env:USERPROFILE 'ProtonSearch-Release\dev'
$run = Join-Path $dir 'ProtonSearch.exe'
Get-Process -Name 'ProtonSearch' -ErrorAction SilentlyContinue | Stop-Process -Force -PassThru | Wait-Process -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path $dir -Force | Out-Null
for ($try = 0; ; $try++) {
    try { Copy-Item -LiteralPath $(if ($Exe) { $Exe } else { Join-Path $repo 'target\release\ProtonSearch.exe' }) -Destination $run -Force; break }
    catch { if ($try -ge 20) { throw }; Start-Sleep -Milliseconds 250 }
}
$log = Join-Path $env:TEMP 'ps-phases.log'
Remove-Item $log -ErrorAction SilentlyContinue
$env:PS_PHASE_LOG = $log
$p = Start-Process -FilePath $run -PassThru
$start = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()
$samples = New-Object System.Collections.Generic.List[object]
while (([DateTimeOffset]::Now.ToUnixTimeMilliseconds() - $start) -lt $Seconds * 1000) {
    $p.Refresh()
    # git.exe children (Git source scan) count too; any git.exe running at the time is included.
    $git = [int]((Get-Process git -ErrorAction SilentlyContinue | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB)
    $samples.Add([pscustomobject]@{ ms = [DateTimeOffset]::Now.ToUnixTimeMilliseconds(); commit = [int]($p.PrivateMemorySize64 / 1MB); threads = $p.Threads.Count; git = $git })
    Start-Sleep -Milliseconds 250
}
$lines = if (Test-Path $log) { Get-Content $log | ForEach-Object { $ms, $name = $_ -split ' ', 2; [pscustomobject]@{ ms = [int64]$ms; phase = $name } } } else { @() }
# 'ocr <result> <path>' lines name each image the OCR pass read; the rest are phases.
$ocr = @($lines | Where-Object { $_.phase -like 'ocr *' })
$phases = @($lines | Where-Object { $_.phase -notlike 'ocr *' })
$phaseAt = { param($ms) ($phases | Where-Object { $_.ms -le $ms } | Select-Object -Last 1).phase }
$last = -100
foreach ($s in $samples) {
    if ([math]::Abs($s.commit - $last) -ge 15) {
        '{0,5:N1}s  commit {1,4} MB  git.exe {4,3} MB  threads {2,3}  phase: {3}' -f (($s.ms - $start) / 1000), $s.commit, $s.threads, (& $phaseAt $s.ms), $s.git
        $last = $s.commit
    }
}
$peak = $samples | Sort-Object commit -Descending | Select-Object -First 1
$src = @($samples | Where-Object { (& $phaseAt $_.ms) -eq 'sources' })
if ($src.Count) { 'sources phase: {0:N1}s, peak commit {1} MB, peak commit + git.exe {2} MB' -f (($src[-1].ms - $src[0].ms) / 1000), ($src | Measure-Object commit -Maximum).Maximum, ($src | ForEach-Object { $_.commit + $_.git } | Measure-Object -Maximum).Maximum }
'peak commit {0} MB at {1:N1}s during "{2}"; end {3} MB' -f $peak.commit, (($peak.ms - $start) / 1000), (& $phaseAt $peak.ms), $samples[-1].commit
'phases:'; $phases | ForEach-Object { '  {0,5:N1}s {1}' -f (($_.ms - $start) / 1000), $_.phase }
'OCR''d this run: {0} image(s)' -f $ocr.Count; $ocr | ForEach-Object { '  ' + $_.phase.Substring(4) }
