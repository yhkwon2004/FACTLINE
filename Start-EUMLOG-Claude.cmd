@echo off
setlocal
cd /d "%~dp0"
claude.exe %*
if errorlevel 1 pause
