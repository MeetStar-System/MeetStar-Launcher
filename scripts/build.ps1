# Build script: frontend (pnpm) + backend publish (dotnet)
# Default distribution: single-file exe WITHOUT bundled runtime (needs
# .NET 10 Desktop Runtime + WebView2 Runtime on the target machine).
# Usage:
#   powershell -File scripts/build.ps1                 # default: framework-dependent single exe (~25MB)
#   powershell -File scripts/build.ps1 -SelfContained  # trimmed single exe with bundled runtime (~28MB)
#
# Keep this file ASCII-only. Windows PowerShell reads BOM-less .ps1 files with
# the ANSI code page, so a multi-byte comment can eat the newline behind it and
# silently swallow the next line of code.
param(
    [switch]$SelfContained
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot

# Native tools routinely report progress on stderr (pnpm echoes every script it
# runs). With ErrorActionPreference = Stop, PowerShell turns that stderr into a
# terminating error before the command returns, so native calls go through this
# helper: stderr lines print as plain text and the exit code is the verdict.
# Output must go to the host, not the pipeline: callers compare the return value
# with 0, and piped command output would turn it into an array.
function Invoke-Native {
    param([string]$Command, [string[]]$Arguments)
    $previousEap = $ErrorActionPreference
    $previousEncoding = [Console]::OutputEncoding
    $ErrorActionPreference = 'Continue'
    # Children write UTF-8; the zh-CN console decodes with code page 936 and turns
    # every check mark and Chinese log line into mojibake. Scoped to the call so
    # the shell the user returns to keeps its own code page.
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    try {
        # & on a missing executable raises a non-terminating error and leaves
        # $LASTEXITCODE at its previous value, so a missing tool would read as 0.
        if ($null -eq (Get-Command $Command -ErrorAction SilentlyContinue)) {
            throw "$Command is not on PATH"
        }
        # 2>&1 hands the native stderr back as ErrorRecord objects inside the
        # pipeline; printing them with Write-Host keeps them plain text instead of
        # the red NativeCommandError block Out-Host produces.
        & $Command @Arguments 2>&1 | ForEach-Object {
            if ($_ -isnot [System.Management.Automation.ErrorRecord]) {
                Write-Host ([string]$_)
            }
            elseif ([string]::IsNullOrEmpty($_.Exception.Message)) {
                # An empty stderr line arrives as a record whose message is empty
                # and whose ToString() is the exception type name.
                Write-Host ''
            }
            else {
                Write-Host $_.Exception.Message
            }
        }
        return $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousEap
        [Console]::OutputEncoding = $previousEncoding
    }
}

# Accounts module lives in a private submodule; without it the build still
# succeeds but the exe ships without account.* support.
$AccountsProject = Join-Path $Root 'MeetStar-Launcher.Accounts\src\MeetStar.Launcher.Accounts\MeetStar.Launcher.Accounts.csproj'
if (-not (Test-Path $AccountsProject)) {
    Write-Warning 'Accounts submodule not initialized: the build will NOT include account support. Run "git submodule update --init MeetStar-Launcher.Accounts" first.'
}

Write-Host '==> [1/3] Stamp version (GitVersion)'
# Version first: __APP_VERSION__ in the frontend and the assembly version have to
# come from the same generated file, otherwise the About row and the exe
# properties disagree.
& (Join-Path $PSScriptRoot 'version.ps1')
if (-not (Test-Path (Join-Path $Root 'build\version.g.props'))) { throw 'version stamp failed' }

Write-Host '==> [2/3] Build frontend (pnpm)'
Push-Location (Join-Path $Root 'MeetStar-Launcher.Frontend')
try {
    if ((Invoke-Native pnpm @('install', '--frozen-lockfile')) -ne 0) { throw 'pnpm install failed' }
    if ((Invoke-Native pnpm @('run', 'build')) -ne 0) { throw 'frontend build failed' }
}
finally {
    Pop-Location
}

Write-Host '==> [3/3] Publish backend (dotnet)'
$OutDir = Join-Path $Root 'out\publish'
$Project = Join-Path $Root 'MeetStar-Launcher.Backend\MeetStar-Launcher.Backend.csproj'
$SelfContainedValue = 'false'
if ($SelfContained) { $SelfContainedValue = 'true' }

$PublishArgs = @(
    'publish',
    $Project,
    '-c', 'Release',
    '-r', 'win-x64',
    '--self-contained', $SelfContainedValue,
    '-p:PublishSingleFile=true',
    '-p:IncludeNativeLibrariesForSelfExtract=true',
    '-o', $OutDir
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
if ((Invoke-Native dotnet $PublishArgs) -ne 0) { throw 'dotnet publish failed' }

# Drop doc files shipped by packages; the exe itself is all users need
Get-ChildItem $OutDir -Filter *.xml -ErrorAction SilentlyContinue | Remove-Item -Force

Write-Host ''
Write-Host "Done. Output: $OutDir\MeetStar-Launcher.exe"
