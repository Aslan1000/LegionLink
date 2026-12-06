"""Windows Registry autostart management for LegionLink."""

from __future__ import annotations

import sys
from pathlib import Path

from config import APP_NAME, is_frozen

RUN_KEY_PATH = r"Software\Microsoft\Windows\CurrentVersion\Run"


def _build_launch_command() -> str:
    if is_frozen():
        exe_path = Path(sys.executable).resolve()
        return f'"{exe_path}" --minimized'

    # Prefer pythonw.exe so autostart launches silently without a console window
    python_exe = Path(sys.executable).resolve()
    pythonw = python_exe.with_name("pythonw.exe")
    interpreter = pythonw if pythonw.exists() else python_exe
    main_script = (Path(__file__).resolve().parent / "main.py").resolve()
    return f'"{interpreter}" "{main_script}" --minimized'


def is_autostart_enabled() -> bool:
    if sys.platform != "win32":
        return False
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY_PATH, 0, winreg.KEY_READ) as key:
            val, _ = winreg.QueryValueEx(key, APP_NAME)
            return bool(val)
    except FileNotFoundError:
        return False
    except OSError:
        return False


def set_autostart(enabled: bool) -> bool:
    if sys.platform != "win32":
        return False
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, RUN_KEY_PATH, 0, winreg.KEY_SET_VALUE) as key:
            if enabled:
                winreg.SetValueEx(key, APP_NAME, 0, winreg.REG_SZ, _build_launch_command())
            else:
                try:
                    winreg.DeleteValue(key, APP_NAME)
                except FileNotFoundError:
                    pass
        return True
    except OSError:
        return False


def toggle_autostart() -> bool:
    new_state = not is_autostart_enabled()
    set_autostart(new_state)
    return is_autostart_enabled()
