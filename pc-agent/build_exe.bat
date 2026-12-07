@echo off
setlocal
cd /d "%~dp0"

echo ========================================================
echo   LegionLink PC Agent - Build Standalone .exe
echo ========================================================
echo.

where python >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Python not found in PATH. Install Python 3.10+.
    pause
    exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
    echo [1/4] Creating .venv...
    python -m venv .venv
)

echo [2/4] Installing dependencies from requirements.txt...
.venv\Scripts\python.exe -m pip install --upgrade pip
.venv\Scripts\python.exe -m pip install --no-cache-dir -r requirements.txt
if errorlevel 1 (
    echo [ERROR] Failed to install dependencies.
    pause
    exit /b 1
)

echo [3/4] Checking app icon legionlink.ico...
if not exist "legionlink.ico" (
    .venv\Scripts\python.exe -c "from tray_ui import create_tray_icon_image; img = create_tray_icon_image(256); img.save('legionlink.ico', format='ICO', sizes=[(16,16),(32,32),(48,48),(64,64),(128,128),(256,256)])"
)

echo [4/4] Building single-file .exe via PyInstaller...
.venv\Scripts\pyinstaller.exe ^
    --noconfirm ^
    --clean ^
    --onefile ^
    --noconsole ^
    --name "LegionLink" ^
    --icon "legionlink.ico" ^
    --add-data "macros.json;." ^
    --add-data "legionlink.png;." ^
    --hidden-import "uvicorn.logging" ^
    --hidden-import "uvicorn.loops" ^
    --hidden-import "uvicorn.loops.auto" ^
    --hidden-import "uvicorn.protocols" ^
    --hidden-import "uvicorn.protocols.http" ^
    --hidden-import "uvicorn.protocols.http.auto" ^
    --hidden-import "uvicorn.protocols.websockets" ^
    --hidden-import "uvicorn.protocols.websockets.auto" ^
    --hidden-import "uvicorn.lifespan" ^
    --hidden-import "uvicorn.lifespan.on" ^
    --hidden-import "websockets" ^
    --hidden-import "pystray._win32" ^
    --hidden-import "PIL._tkinter_finder" ^
    --hidden-import "pycaw" ^
    --hidden-import "comtypes" ^
    --hidden-import "wmi" ^
    --hidden-import "pythoncom" ^
    --hidden-import "win32gui" ^
    --hidden-import "win32ui" ^
    --hidden-import "win32con" ^
    --hidden-import "win32clipboard" ^
    --hidden-import "win32com.client" ^
    --hidden-import "pynvml" ^
    --hidden-import "pyautogui" ^
    --hidden-import "keyboard" ^
    --hidden-import "mss" ^
    main.py

if errorlevel 1 (
    echo.
    echo [ERROR] PyInstaller build failed.
    pause
    exit /b 1
)

echo.
echo ========================================================
echo   DONE! Executable created:
echo   %~dp0dist\LegionLink.exe
echo ========================================================
echo.
pause
