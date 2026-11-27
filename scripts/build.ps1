# Build script: frontend (pnpm) + backend publish (dotnet)
# Default distribution: single-file exe WITHOUT bundled runtime (needs
# .NET 10 Desktop Runtime + WebView2 Runtime on the target machine).
# Usage:
#   powershell -File scripts/build.ps1                 # default: framework-dependent single exe (~25MB)
#   powershell -File scripts/build.ps1 -SelfContained  # trimmed single exe with bundled runtime (~28MB)
param(
    [switch]$SelfContained
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot

# Accounts module lives in a private submodule; without it the build still
# succeeds but the exe ships without account.* support.
$AccountsProject = Join-Path $Root 'MeetStar-Launcher.Accounts\src\MeetStar.Launcher.Accounts\MeetStar.Launcher.Accounts.csproj'
if (-not (Test-Path $AccountsProject)) {
    Write-Warning 'Accounts submodule not initialized: the build will NOT include account support. Run "git submodule update --init MeetStar-Launcher.Accounts" first.'
}

Write-Host '==> [1/2] Build frontend (pnpm)'
Push-Location (Join-Path $Root 'MeetStar-Launcher.Frontend')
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
$Project = Join-Path $Root 'MeetStar-Launcher.Backend\MeetStar-Launcher.Backend.csproj'
$SelfContainedValue = 'false'
if ($SelfContained) { $SelfContainedValue = 'true' }

$PublishArgs = @(
    $Project,
    '-c', 'Release',
    '-r', 'win-x64',
    '--self-contained', $SelfContainedValue,
    '-p:PublishSingleFile=true',
    '-p:IncludeNativeLibrariesForSelfExtract=true'
)

# Trimmed ILLink size optimization works only for self-contained apps:
#  - NETSDK1102 blocks trimming for framework-dependent publish
#  - NETSDK1176 blocks compression for framework-dependent single-file
# Both are enabled here only for -SelfContained (~28MB, needs only WebView2).
if ($SelfContained) {
    $PublishArgs += @(
        '-p:PublishTrimmed=true',
        '-p:EnableCompressionInSingleFile=true'
    )
}

# Publish the project, not the solution: solution-level --output mixes all project
# outputs into one directory and is not supported (NETSDK1194)
dotnet publish @PublishArgs -o $OutDir
if ($LASTEXITCODE -ne 0) { throw 'dotnet publish failed' }

# Drop doc files shipped by packages; the exe itself is all users need
Get-ChildItem $OutDir -Filter *.xml -ErrorAction SilentlyContinue | Remove-Item -Force

Write-Host ''
Write-Host "Done. Output: $OutDir\MeetStar-Launcher.Backend.exe"
