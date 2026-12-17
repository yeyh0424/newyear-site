@echo off
rem One-click lottery reset (asks YES before clearing; backs up first)
setlocal
set PYTHONIOENCODING=utf-8
cd /d "%~dp0"
python -X utf8 reset_lottery.py %*
echo.
pause