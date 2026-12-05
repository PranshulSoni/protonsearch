# Builds the Microsoft Store package (target\msix\ProtonSearch_<version>_x64.msix) from the
# release exe. Run `npm run tauri build -- --no-bundle` in apps\desktop first.
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
$version = (Get-Content "$root\apps\desktop\src-tauri\tauri.conf.json" -Raw | ConvertFrom-Json).version
$stage = "$root\target\msix\stage"
Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory "$stage\Assets" | Out-Null
Copy-Item "$root\target\release\ProtonSearch.exe" $stage
$icons = "$root\apps\desktop\src-tauri\icons"
foreach ($name in "StoreLogo.png", "Square150x150Logo.png", "Square44x44Logo.png") { Copy-Item "$icons\$name" "$stage\Assets" }
(Get-Content "$root\packaging\msix\AppxManifest.xml" -Raw).Replace("__VERSION__", $version) |
    Set-Content "$stage\AppxManifest.xml" -Encoding utf8
$makeappx = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\makeappx.exe" | Sort-Object FullName | Select-Object -Last 1
$out = "$root\target\msix\ProtonSearch_${version}_x64.msix"
& $makeappx.FullName pack /d $stage /p $out /o | Out-Null
if ($LASTEXITCODE -ne 0) { throw "makeappx failed ($LASTEXITCODE)" }
Write-Host "Built $out"
