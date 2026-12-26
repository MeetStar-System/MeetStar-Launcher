@echo off
setlocal
call pnpm --dir "%~dp0MeetStar-Launcher.Frontend" dev:desktop
exit /b %errorlevel%
