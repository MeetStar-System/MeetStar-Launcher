# Build script: frontend (pnpm) + backend publish (dotnet)
# Usage:
#   powershell -File scripts/build.ps1                                # framework-dependent -> out/publish
#   powershell -File scripts/build.ps1 -SingleFile                    # single exe (needs WebView2 Runtime on target)
#   powershell -File scripts/build.ps1 -SelfContained                 # portable folder with bundled runtime
#   powershell -File scripts/build.ps1 -SelfContained -SingleFile     # recommended for distribution
param(
    [switch]$SelfContained,
    [switch]$SingleFile
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot

Write-Host '==> [1/2] Build frontend (pnpm)'
Push-Location (Join-Path $Root 'frontend')
try {
    pnpm install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) { throw 'pnpm install failed' }
    pnpm run build
    if ($LASTEXITCODE -ne 0) { throw 'frontend build failed' }
}
finally {
    Pop-Location
}

Write-Host '==> [2/2] Publish backend (dotnet)'
$OutDir = Join-Path $Root 'out\publish'
$PublishArgs = @(
    (Join-Path $Root 'MeetStar-Launcher.slnx'),
    '-c', 'Release',
    '-r', 'win-x64',
    '--self-contained', $(if ($SelfContained) { 'true' } else { 'false' })
)
if ($SingleFile) {
    $PublishArgs += @(
        '-p:PublishSingleFile=true',
        '-p:IncludeNativeLibrariesForSelfExtract=true',
        '-p:EnableCompressionInSingleFile=true'
    )
}
dotnet publish @PublishArgs -o $OutDir
if ($LASTEXITCODE -ne 0) { throw 'dotnet publish failed' }

Write-Host ""
Write-Host "Done. Output: $OutDir"
