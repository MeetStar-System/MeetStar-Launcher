# Dev helper: run the WPF host in debug mode.
# Keep this file ASCII-only (ANSI decoding eats multi-byte comment newlines).
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot

# The About row reads the stamped version; without a stamp it stays at the
# placeholder from GitVersion.
& (Join-Path $PSScriptRoot 'version.ps1')

Write-Host '==> Running backend (Debug)'
dotnet run --project (Join-Path $Root 'MeetStar-Launcher.Backend')
