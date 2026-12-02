#Requires -Version 5.1
# Objective 17: ProtonSearch.exe committed memory over the first seconds after launch,
# next to the indexing phases (PS_PHASE_LOG), to find what a startup spike belongs to.
# Copies the release build like run-release.ps1, then starts it with the log enabled.
#   powershell -NoProfile -File scripts/perf-startup.ps1 [-Seconds 75]
param([int]$Seconds = 75)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$dir = Join-Path $env:USERPROFILE 'ProtonSearch-Release\dev'
$run = Join-Path $dir 'ProtonSearch.exe'
Get-Process -Name 'ProtonSearch' -ErrorAction SilentlyContinue | Stop-Process -Force -PassThru | Wait-Process -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Path $dir -Force | Out-Null
for ($try = 0; ; $try++) {
    try { Copy-Item -LiteralPath (Join-Path $repo 'target\release\ProtonSearch.exe') -Destination $run -Force; break }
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
    $samples.Add([pscustomobject]@{ ms = [DateTimeOffset]::Now.ToUnixTimeMilliseconds(); commit = [int]($p.PrivateMemorySize64 / 1MB); threads = $p.Threads.Count })
    Start-Sleep -Milliseconds 250
}
$phases = if (Test-Path $log) { Get-Content $log | ForEach-Object { $ms, $name = $_ -split ' ', 2; [pscustomobject]@{ ms = [int64]$ms; phase = $name } } } else { @() }
$phaseAt = { param($ms) ($phases | Where-Object { $_.ms -le $ms } | Select-Object -Last 1).phase }
$last = -100
foreach ($s in $samples) {
    if ([math]::Abs($s.commit - $last) -ge 15) {
        '{0,5:N1}s  commit {1,4} MB  threads {2,3}  phase: {3}' -f (($s.ms - $start) / 1000), $s.commit, $s.threads, (& $phaseAt $s.ms)
        $last = $s.commit
    }
}
$peak = $samples | Sort-Object commit -Descending | Select-Object -First 1
'peak commit {0} MB at {1:N1}s during "{2}"; end {3} MB' -f $peak.commit, (($peak.ms - $start) / 1000), (& $phaseAt $peak.ms), $samples[-1].commit
'phases:'; $phases | ForEach-Object { '  {0,5:N1}s {1}' -f (($_.ms - $start) / 1000), $_.phase }
