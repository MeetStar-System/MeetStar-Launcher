# Dev helper: start Vite dev server (new console window) + run backend in debug mode
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot

# Dev runs need a version too: the Settings row reads __APP_VERSION__, and without
# a stamp it stays at the placeholder. Keep this file ASCII-only (ANSI decoding).
& (Join-Path $PSScriptRoot 'version.ps1')

Write-Host '==> Starting Vite dev server (new window, http://localhost:5173)'
Start-Process cmd -ArgumentList '/k', 'pnpm dev' -WorkingDirectory (Join-Path $Root 'MeetStar-Launcher.Frontend')

Write-Host '==> Running backend (Debug, navigates to Vite dev server)'
dotnet run --project (Join-Path $Root 'MeetStar-Launcher.Backend')
