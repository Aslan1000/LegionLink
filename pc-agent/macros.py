"""Custom macro loader & executor (hotkeys, app launchers, screenshots) backed by macros.json."""

from __future__ import annotations

import datetime
import glob
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any, Optional

CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


def _resolve_smart_app(app_key: str, explicit_path: str = "") -> Optional[tuple[str, list[str]]]:
    """Resolve executable path & args for common Windows creative/gaming apps."""
    if explicit_path:
        expanded = os.path.expandvars(explicit_path)
        if os.path.exists(expanded):
            return expanded, []
        found = shutil.which(expanded)
        if found:
            return found, []

    key = app_key.strip().lower()
    local_app = os.environ.get("LOCALAPPDATA", "")
    prog_files = os.environ.get("ProgramFiles", r"C:\Program Files")
    prog_files_x86 = os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")

    if key == "roblox_studio":
        # Search newest Roblox Studio version folder
        patterns = [
            os.path.join(local_app, "Roblox", "Versions", "version-*", "RobloxStudioBeta.exe"),
            os.path.join(prog_files_x86, "Roblox", "Versions", "version-*", "RobloxStudioBeta.exe"),
        ]
        matches: list[str] = []
        for pat in patterns:
            matches.extend(glob.glob(pat))
        if matches:
            matches.sort(key=os.path.getmtime, reverse=True)
            return matches[0], []
        # Launcher fallback
        launcher = os.path.join(local_app, "Roblox", "Versions", "RobloxStudioLauncherBeta.exe")
        if os.path.exists(launcher):
            return launcher, []
        return None

    if key == "blender":
        patterns = [
            os.path.join(prog_files, "Blender Foundation", "Blender *", "blender.exe"),
            os.path.join(local_app, "Programs", "Blender Foundation", "Blender *", "blender.exe"),
        ]
        matches = []
        for pat in patterns:
            matches.extend(glob.glob(pat))
        if matches:
            matches.sort(reverse=True)
            return matches[0], []
        which_blender = shutil.which("blender")
        if which_blender:
            return which_blender, []
        return None

    if key == "discord":
        update_exe = os.path.join(local_app, "Discord", "Update.exe")
        if os.path.exists(update_exe):
            return update_exe, ["--processStart", "Discord.exe"]
        app_dirs = glob.glob(os.path.join(local_app, "Discord", "app-*", "Discord.exe"))
        if app_dirs:
            app_dirs.sort(reverse=True)
            return app_dirs[0], []
        return None

    if key == "steam":
        steam_exe = os.path.join(prog_files_x86, "Steam", "steam.exe")
        if os.path.exists(steam_exe):
            return steam_exe, []
        return None

    if key == "explorer":
        return "explorer.exe", []

    if key == "taskmgr":
        return "taskmgr.exe", []

    return None


class MacroManager:
    """Loads macros.json dynamically and executes Stream Deck macros on Windows."""

    def __init__(self, macros_path: Path) -> None:
        self.macros_path = macros_path
        self._macros: list[dict[str, Any]] = []
        self._last_mtime: float = 0.0
        self.reload(force=True)

    def reload(self, force: bool = False) -> list[dict[str, Any]]:
        if not self.macros_path.exists():
            return self._macros
        try:
            mtime = self.macros_path.stat().st_mtime
            if not force and mtime == self._last_mtime:
                return self._macros
            raw = json.loads(self.macros_path.read_text(encoding="utf-8"))
            if isinstance(raw, dict) and isinstance(raw.get("macros"), list):
                self._macros = raw["macros"]
            elif isinstance(raw, list):
                self._macros = raw
            self._last_mtime = mtime
        except Exception:
            pass
        return self._macros

    def list_public_macros(self) -> list[dict[str, Any]]:
        """Return macro metadata safe for the iOS Stream Deck UI."""
        self.reload()
        result: list[dict[str, Any]] = []
        for m in self._macros:
            result.append({
                "id": str(m.get("id", "")),
                "label": str(m.get("label", "Macro")),
                "subtitle": str(m.get("subtitle", "")),
                "icon": str(m.get("icon", "flash-outline")),
                "color": str(m.get("color", "#00D4FF")),
                "type": str(m.get("type", "hotkey")),
            })
        return result

    def execute(self, macro_id: str) -> tuple[bool, str]:
        self.reload()
        macro = next((m for m in self._macros if str(m.get("id")) == macro_id), None)
        if not macro:
            return False, f"Макрос '{macro_id}' не найден в macros.json"

        mtype = str(macro.get("type", "")).lower()
        label = str(macro.get("label", macro_id))

        if mtype == "hotkey":
            return self._exec_hotkey(macro.get("keys", []), label)
        if mtype == "app":
            return self._exec_app(macro, label)
        if mtype == "screenshot":
            return self._exec_screenshot(macro, label)
        if mtype == "url":
            return self._exec_url(str(macro.get("url", "")), label)

        return False, f"Неподдерживаемый тип макроса: {mtype}"

    def _exec_hotkey(self, keys: list[str], label: str) -> tuple[bool, str]:
        if not keys:
            return False, f"Для макроса '{label}' не заданы клавиши"

        normalized = [str(k).strip().lower() for k in keys if str(k).strip()]

        # 1. Try pyautogui
        try:
            import pyautogui

            pyautogui.FAILSAFE = False
            key_map = {"cmd": "win", "windows": "win", "super": "win", "control": "ctrl"}
            mapped = [key_map.get(k, k) for k in normalized]
            if len(mapped) == 1:
                pyautogui.press(mapped[0])
            else:
                pyautogui.hotkey(*mapped, interval=0.03)
            return True, f"Выполнено: {label} ({'+'.join(keys).upper()})"
        except Exception:
            pass

        # 2. Fallback to keyboard library
        try:
            import keyboard

            combo = "+".join(normalized)
            keyboard.send(combo)
            return True, f"Выполнено: {label} ({combo.upper()})"
        except Exception as exc:
            return False, f"Не удалось отправить комбинацию клавиш: {exc}"

    def _exec_app(self, macro: dict[str, Any], label: str) -> tuple[bool, str]:
        app_key = str(macro.get("app_key", ""))
        explicit_path = str(macro.get("path", ""))
        extra_args = [str(a) for a in macro.get("args", [])] if isinstance(macro.get("args"), list) else []
        fallback_uri = str(macro.get("fallback_uri", ""))

        resolved = _resolve_smart_app(app_key, explicit_path)
        if resolved:
            exe, default_args = resolved
            cmd = [exe, *default_args, *extra_args]
            try:
                subprocess.Popen(
                    cmd,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    creationflags=subprocess.DETACHED_PROCESS if sys.platform == "win32" else 0,
                )
                return True, f"Запущено: {label}"
            except Exception as exc:
                return False, f"Ошибка запуска {label}: {exc}"

        # Try URI / shell protocol fallback (e.g. roblox-studio: or discord://)
        if fallback_uri and sys.platform == "win32":
            try:
                os.startfile(fallback_uri)  # type: ignore[attr-defined]
                return True, f"Запущено (URI): {label}"
            except OSError:
                pass

        return (
            False,
            f"Приложение '{label}' не найдено. Укажите точный путь в macros.json",
        )

    def _exec_screenshot(self, macro: dict[str, Any], label: str) -> tuple[bool, str]:
        mode = str(macro.get("mode", "save")).lower()
        if mode == "snip":
            return self._exec_hotkey(["win", "shift", "s"], label)

        try:
            from PIL import ImageGrab

            save_dir = Path.home() / "Pictures" / "LegionLink"
            save_dir.mkdir(parents=True, exist_ok=True)
            ts = datetime.datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
            file_path = save_dir / f"LegionLink_{ts}.png"
            img = ImageGrab.grab(all_screens=bool(macro.get("all_screens", False)))
            img.save(file_path, "PNG")
            return True, f"Скриншот сохранён: {file_path.name}"
        except Exception as exc:
            return False, f"Ошибка создания скриншота: {exc}"

    def _exec_url(self, url: str, label: str) -> tuple[bool, str]:
        if not url.startswith(("http://", "https://")):
            return False, "URL должен начинаться с http:// или https://"
        try:
            if sys.platform == "win32":
                os.startfile(url)  # type: ignore[attr-defined]
            else:
                import webbrowser

                webbrowser.open(url)
            return True, f"Открыто: {label}"
        except Exception as exc:
            return False, f"Ошибка открытия ссылки: {exc}"
