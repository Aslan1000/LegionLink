@echo off
setlocal
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
    echo Creating Python virtual environment...
    python -m venv .venv
    echo Installing dependencies...
    .venv\Scripts\python.exe -m pip install --no-cache-dir -r requirements.txt
)

echo Starting LegionLink PC Agent...
.venv\Scripts\python.exe main.py --show-qr
pause
