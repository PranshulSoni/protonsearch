#Requires -Version 5.1
# Objective 17 benchmark: memory and CPU of the whole ProtonSearch process tree
# (ProtonSearch.exe plus its WebView2, OCR, agent and helper children).
#
# Memory is the private working set per process (RAM only this process uses), so
# shared DLL pages are not double counted; private bytes (commit) is shown too.
#
# Usage (after run-release.ps1 has started the build to measure):
#   powershell -NoProfile -File scripts/perf-baseline.ps1 -Label "idle" [-Seconds 30]
# Prints one table per process and a total line; -Json appends a record to
# scripts/perf-results.jsonl for before/after comparison.
param(
    [string]$Label = 'snapshot',
    [int]$Seconds = 20,
    [switch]$Json
)
$ErrorActionPreference = 'Stop'

function Get-Tree {
    $all = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CommandLine
    $root = $all | Where-Object { $_.Name -eq 'ProtonSearch.exe' } | Select-Object -First 1
    if (-not $root) { throw 'ProtonSearch is not running.' }
    $ids = @($root.ProcessId)
    do {
        $more = @($all | Where-Object { $ids -contains $_.ParentProcessId -and $ids -notcontains $_.ProcessId } | ForEach-Object ProcessId)
        $ids += $more
    } while ($more.Count)
    $all | Where-Object { $ids -contains $_.ProcessId }
}

function Kind($proc) {
    $cmd = [string]$proc.CommandLine
    if ($proc.Name -ne 'msedgewebview2.exe') { return $proc.Name }
    if ($cmd -match '--type=renderer') { return 'webview renderer' }
    if ($cmd -match '--type=gpu-process') { return 'webview gpu' }
    if ($cmd -match '--utility-sub-type=([\w.]+)') { return 'webview util ' + $Matches[1].Split('.')[-1] }
    if ($cmd -match '--type=crashpad') { return 'webview crashpad' }
    if ($cmd -notmatch '--type=') { return 'webview browser' }
    return 'webview other'
}

$tree = @(Get-Tree)
$ids = $tree | ForEach-Object ProcessId
$cpu0 = @{}
foreach ($p in Get-Process -Id $ids -ErrorAction SilentlyContinue) { $cpu0[$p.Id] = $p.TotalProcessorTime.TotalMilliseconds }
$t0 = Get-Date
Start-Sleep -Seconds $Seconds
$elapsed = ((Get-Date) - $t0).TotalMilliseconds
$cores = [Environment]::ProcessorCount

$private = @{}
Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -Property IDProcess, WorkingSetPrivate |
    Where-Object { $ids -contains $_.IDProcess } |
    ForEach-Object { $private[[int]$_.IDProcess] = [double]$_.WorkingSetPrivate }

$rows = foreach ($proc in $tree) {
    $p = Get-Process -Id $proc.ProcessId -ErrorAction SilentlyContinue
    if (-not $p) { continue }
    $cpu = if ($cpu0.ContainsKey($p.Id)) { ($p.TotalProcessorTime.TotalMilliseconds - $cpu0[$p.Id]) / $elapsed / $cores * 100 } else { 0 }
    [pscustomobject]@{
        Pid       = $p.Id
        Kind      = Kind $proc
        PrivateWS = [math]::Round($private[[int]$p.Id] / 1MB, 1)
        Commit    = [math]::Round($p.PrivateMemorySize64 / 1MB, 1)
        PeakWS    = [math]::Round($p.PeakWorkingSet64 / 1MB, 1)
        CpuPct    = [math]::Round($cpu, 2)
    }
}
$rows | Sort-Object PrivateWS -Descending | Format-Table -AutoSize | Out-String | Write-Host
$total = [pscustomobject]@{
    Label     = $Label
    Time      = (Get-Date).ToString('s')
    Commit    = (git -C (Split-Path -Parent $PSScriptRoot) rev-parse --short HEAD)
    Processes = $rows.Count
    PrivateWS = [math]::Round(($rows | Measure-Object PrivateWS -Sum).Sum, 1)
    CommitMB  = [math]::Round(($rows | Measure-Object Commit -Sum).Sum, 1)
    CpuPct    = [math]::Round(($rows | Measure-Object CpuPct -Sum).Sum, 2)
}
Write-Host ('TOTAL {0}: {1} processes, private WS {2} MB, commit {3} MB, CPU {4}% of all cores over {5}s' -f `
    $Label, $total.Processes, $total.PrivateWS, $total.CommitMB, $total.CpuPct, $Seconds)
if ($Json) {
    ($total | ConvertTo-Json -Compress) | Add-Content -Path (Join-Path $PSScriptRoot 'perf-results.jsonl')
}
