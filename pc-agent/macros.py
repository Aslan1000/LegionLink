"""Custom macro loader, CRUD editor, Windows app scanner/icon extractor, and executor backed by macros.json."""

from __future__ import annotations

import base64
import datetime
import glob
import io
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urlparse

from PIL import Image

CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
MAX_MACROS = 36
MAX_IMAGE_URI_CHARS = 420_000
HEX_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")

# Security: block system shells & script interpreters from remote macro creation/execution
BLOCKED_EXECUTABLES = {
    "cmd.exe",
    "cmd",
    "powershell.exe",
    "powershell",
    "pwsh.exe",
    "pwsh",
    "wscript.exe",
    "cscript.exe",
    "mshta.exe",
    "reg.exe",
    "regedit.exe",
    "rundll32.exe",
    "certutil.exe",
    "bitsadmin.exe",
    "msiexec.exe",
    "schtasks.exe",
    "net.exe",
    "net1.exe",
    "sc.exe",
    "taskkill.exe",
    "wmic.exe",
}


def _is_blocked_executable(path_or_cmd: str) -> bool:
    if not path_or_cmd:
        return False
    base = os.path.basename(path_or_cmd.strip().strip('"')).lower()
    return base in BLOCKED_EXECUTABLES


def _is_safe_http_url(url: str) -> bool:
    if not url or len(url) > 1024 or any(c in url for c in ("\r", "\n", "\t", " ")):
        return False
    parsed = urlparse(url)
    return parsed.scheme in ("http", "https") and bool(parsed.netloc)
SKIP_SHORTCUT_WORDS = (
    "uninstall",
    "unins",
    "удалить",
    "деинсталл",
    "readme",
    "license",
    "help",
    "manual",
    "documentation",
    "website",
    "web site",
    "release notes",
    "changelog",
    "support",
    "update",
    "updater",
    "crash",
)


def _extract_exe_icon_data_uri(exe_path: str, size: int = 64) -> Optional[str]:
    """Extract the real Windows icon from an .exe or .ico file as a compact PNG data URI."""
    if sys.platform != "win32" or not exe_path or not os.path.exists(exe_path):
        return None
    try:
        if exe_path.lower().endswith(".ico"):
            with Image.open(exe_path) as ico_img:
                img = ico_img.convert("RGBA").resize((size, size), Image.Resampling.LANCZOS)
                buf = io.BytesIO()
                img.save(buf, format="PNG", optimize=True)
                return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

        import ctypes
        import win32gui
        import win32ui

        large, small = win32gui.ExtractIconEx(exe_path, 0, 1)
        hicon = None
        if large:
            hicon = large[0]
        elif small:
            hicon = small[0]
        if not hicon:
            return None

        try:
            ico_x = ctypes.windll.user32.GetSystemMetrics(11) or 32  # SM_CXICON
            ico_y = ctypes.windll.user32.GetSystemMetrics(12) or 32  # SM_CYICON
            screen_dc = win32gui.GetDC(0)
            hdc = win32ui.CreateDCFromHandle(screen_dc)
            hbmp = win32ui.CreateBitmap()
            hbmp.CreateCompatibleBitmap(hdc, ico_x, ico_y)
            mem_dc = hdc.CreateCompatibleDC()
            mem_dc.SelectObject(hbmp)
            win32gui.DrawIconEx(
                mem_dc.GetHandleOutput(),
                0,
                0,
                hicon,
                ico_x,
                ico_y,
                0,
                0,
                0x0003,  # DI_NORMAL
            )

            bmpinfo = hbmp.GetInfo()
            bmpstr = hbmp.GetBitmapBits(True)
            img = Image.frombuffer(
                "RGBA",
                (bmpinfo["bmWidth"], bmpinfo["bmHeight"]),
                bmpstr,
                "raw",
                "BGRA",
                0,
                1,
            )

            win32gui.DeleteObject(hbmp.GetHandle())
            mem_dc.DeleteDC()
            hdc.DeleteDC()
            win32gui.ReleaseDC(0, screen_dc)

            if img.size != (size, size):
                img = img.resize((size, size), Image.Resampling.LANCZOS)

            buf = io.BytesIO()
            img.save(buf, format="PNG", optimize=True)
            return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
        finally:
            for ic in (large or []) + (small or []):
                try:
                    win32gui.DestroyIcon(ic)
                except Exception:
                    pass
    except Exception:
        return None


def _normalize_image_data_uri(image_uri: Optional[str], max_dim: int = 128) -> Optional[str]:
    """Validate and resize custom photo/icon data URI so macros.json stays compact & fast."""
    if not image_uri or not isinstance(image_uri, str):
        return None
    if len(image_uri) > MAX_IMAGE_URI_CHARS or not image_uri.startswith("data:image/"):
        return None
    try:
        header, b64_part = image_uri.split(",", 1)
        raw_bytes = base64.b64decode(b64_part)
        with Image.open(io.BytesIO(raw_bytes)) as img:
            has_alpha = img.mode in ("RGBA", "LA") or ("transparency" in img.info)
            if has_alpha:
                out = img.convert("RGBA")
                out.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
                buf = io.BytesIO()
                out.save(buf, format="PNG", optimize=True)
                return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
            else:
                out = img.convert("RGB")
                # Center-crop to square if slightly rectangular
                w, h = out.size
                side = min(w, h)
                left = (w - side) // 2
                top = (h - side) // 2
                out = out.crop((left, top, left + side, top + side))
                out = out.resize((max_dim, max_dim), Image.Resampling.LANCZOS)
                buf = io.BytesIO()
                out.save(buf, format="JPEG", quality=80, optimize=True)
                return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
    except Exception:
        return None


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


def scan_installed_windows_apps(limit: int = 80) -> list[dict[str, Any]]:
    """Scan Windows Start Menu & Desktop shortcuts and extract app names, paths, and real icons."""
    if sys.platform != "win32":
        return []

    results: list[dict[str, Any]] = []
    seen_names: set[str] = set()

    roots = [
        Path(os.environ.get("APPDATA", "")) / "Microsoft" / "Windows" / "Start Menu" / "Programs",
        Path(os.environ.get("ProgramData", r"C:\ProgramData")) / "Microsoft" / "Windows" / "Start Menu" / "Programs",
        Path.home() / "Desktop",
        Path.home() / "OneDrive" / "Desktop",
    ]

    try:
        import pythoncom
        import win32com.client

        pythoncom.CoInitialize()
        try:
            shell = win32com.client.Dispatch("WScript.Shell")
            for root_dir in roots:
                if not root_dir.exists():
                    continue
                for lnk in root_dir.rglob("*.lnk"):
                    name = lnk.stem.strip()
                    low_name = name.lower()
                    if not name or low_name in seen_names:
                        continue
                    if any(w in low_name for w in SKIP_SHORTCUT_WORDS):
                        continue
                    try:
                        sc = shell.CreateShortCut(str(lnk))
                        target = str(sc.Targetpath or "").strip()
                        args = str(sc.Arguments or "").strip()
                        icon_loc = str(sc.IconLocation or "").split(",")[0].strip()
                    except Exception:
                        continue

                    if not target or not target.lower().endswith(".exe") or not os.path.isfile(target):
                        continue
                    if any(w in target.lower() for w in ("unins", "setup", "install")):
                        continue

                    icon_src = icon_loc if (icon_loc and os.path.isfile(icon_loc)) else target
                    icon_uri = _extract_exe_icon_data_uri(icon_src, size=64)

                    seen_names.add(low_name)
                    results.append({
                        "name": name,
                        "path": target,
                        "args": args.split() if args else [],
                        "image": icon_uri,
                    })
                    if len(results) >= limit:
                        break
                if len(results) >= limit:
                    break
            del shell
        finally:
            pythoncom.CoUninitialize()
    except Exception:
        pass

    results.sort(key=lambda item: item["name"].lower())
    return results


class MacroManager:
    """Loads, edits, saves macros.json dynamically and executes Stream Deck macros on Windows."""

    def __init__(self, macros_path: Path) -> None:
        self.macros_path = macros_path
        self._macros: list[dict[str, Any]] = []
        self._last_mtime: float = 0.0
        self._apps_cache: list[dict[str, Any]] = []
        self._apps_cache_ts: float = 0.0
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

    def _persist(self) -> None:
        self.macros_path.parent.mkdir(parents=True, exist_ok=True)
        self.macros_path.write_text(
            json.dumps({"macros": self._macros}, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
        self._last_mtime = self.macros_path.stat().st_mtime

    def list_public_macros(self) -> list[dict[str, Any]]:
        """Return macro metadata (including custom image/icon & editable params) for the iOS Stream Deck UI."""
        self.reload()
        result: list[dict[str, Any]] = []
        for m in self._macros:
            item: dict[str, Any] = {
                "id": str(m.get("id", "")),
                "label": str(m.get("label", "Macro")),
                "subtitle": str(m.get("subtitle", "")),
                "icon": str(m.get("icon", "flash-outline")),
                "color": str(m.get("color", "#00D4FF")),
                "type": str(m.get("type", "hotkey")),
            }
            if m.get("image"):
                item["image"] = str(m["image"])
            if m.get("keys"):
                item["keys"] = m["keys"]
            if m.get("path"):
                item["path"] = str(m["path"])
            if m.get("app_key"):
                item["app_key"] = str(m["app_key"])
            if m.get("url"):
                item["url"] = str(m["url"])
            if m.get("mode"):
                item["mode"] = str(m["mode"])
            result.append(item)
        return result

    def list_installed_apps(self, force: bool = False) -> list[dict[str, Any]]:
        now = time.monotonic()
        if force or not self._apps_cache or (now - self._apps_cache_ts) > 120.0:
            self._apps_cache = scan_installed_windows_apps(limit=90)
            self._apps_cache_ts = now
        return self._apps_cache

    def save_macro(self, payload: dict[str, Any]) -> tuple[bool, str, list[dict[str, Any]]]:
        """Create or update a macro from the mobile editor and persist to macros.json."""
        self.reload()
        label = str(payload.get("label", "")).strip()
        if not label:
            return False, "Введите название макроса", self.list_public_macros()

        mtype = str(payload.get("type", "hotkey")).strip().lower()
        if mtype not in ("hotkey", "app", "screenshot", "url"):
            return False, f"Неизвестный тип макроса: {mtype}", self.list_public_macros()

        raw_id = str(payload.get("id", "")).strip()
        if not raw_id:
            slug = re.sub(r"[^a-zA-Z0-9_]+", "_", label.lower()).strip("_") or "macro"
            raw_id = f"{slug}_{int(time.time() * 1000) % 100000}"

        raw_color = str(payload.get("color", "#00D4FF")).strip()
        safe_color = raw_color if HEX_COLOR_RE.match(raw_color) else "#00D4FF"
        entry: dict[str, Any] = {
            "id": raw_id[:48],
            "label": label[:32],
            "subtitle": str(payload.get("subtitle", "")).strip()[:32],
            "icon": str(payload.get("icon", "flash-outline")).strip()[:40] or "flash-outline",
            "color": safe_color,
            "type": mtype,
        }

        # Optional custom photo or extracted app icon
        img_raw = payload.get("image")
        if img_raw:
            normalized_img = _normalize_image_data_uri(str(img_raw), max_dim=128)
            if normalized_img:
                entry["image"] = normalized_img

        if mtype == "hotkey":
            keys = payload.get("keys", [])
            if isinstance(keys, str):
                keys = [k.strip() for k in keys.replace("+", " ").split() if k.strip()]
            if not isinstance(keys, list) or not keys:
                return False, "Укажите хотя бы одну клавишу", self.list_public_macros()
            entry["keys"] = [str(k).strip().lower()[:16] for k in keys[:5] if str(k).strip()]
            if not entry["subtitle"]:
                entry["subtitle"] = "+".join(k.upper() for k in entry["keys"])
        elif mtype == "app":
            path = str(payload.get("path", "")).strip()[:320]
            app_key = str(payload.get("app_key", "")).strip()[:40]
            if not path and not app_key:
                return False, "Выберите приложение с ПК или укажите путь к .exe", self.list_public_macros()
            if _is_blocked_executable(path):
                return (
                    False,
                    "Запуск системных оболочек (cmd/powershell/reg) через макрос заблокирован защитой",
                    self.list_public_macros(),
                )
            entry["path"] = path
            entry["app_key"] = app_key
            if isinstance(payload.get("args"), list) and payload["args"]:
                entry["args"] = [str(a)[:120] for a in payload["args"][:10]]
            if not entry["subtitle"]:
                entry["subtitle"] = "Приложение"
            # Auto-extract real Windows icon if user didn't pick a custom photo
            if "image" not in entry and path and os.path.isfile(path) and payload.get("use_app_icon"):
                extracted = _extract_exe_icon_data_uri(path, size=64)
                if extracted:
                    entry["image"] = extracted
        elif mtype == "url":
            url = str(payload.get("url", "")).strip()
            if url and not url.startswith(("http://", "https://")):
                url = "https://" + url
            if not _is_safe_http_url(url):
                return False, "Некорректная ссылка (разрешены только http:// и https://)", self.list_public_macros()
            entry["url"] = url
            if not entry["subtitle"]:
                entry["subtitle"] = "Открыть сайт"
        elif mtype == "screenshot":
            mode = str(payload.get("mode", "save")).strip().lower()
            entry["mode"] = "snip" if mode == "snip" else "save"
            if not entry["subtitle"]:
                entry["subtitle"] = "Ножницы" if entry["mode"] == "snip" else "В Pictures"

        idx = next((i for i, m in enumerate(self._macros) if str(m.get("id")) == entry["id"]), None)
        if idx is not None:
            self._macros[idx] = entry
            msg = f"Макрос «{entry['label']}» обновлён"
        else:
            if len(self._macros) >= MAX_MACROS:
                return False, f"Достигнут лимит макросов ({MAX_MACROS})", self.list_public_macros()
            self._macros.append(entry)
            msg = f"Макрос «{entry['label']}» добавлен"

        try:
            self._persist()
        except Exception as exc:
            return False, f"Ошибка сохранения macros.json: {exc}", self.list_public_macros()

        return True, msg, self.list_public_macros()

    def delete_macro(self, macro_id: str) -> tuple[bool, str, list[dict[str, Any]]]:
        self.reload()
        before = len(self._macros)
        self._macros = [m for m in self._macros if str(m.get("id")) != macro_id]
        if len(self._macros) == before:
            return False, "Макрос не найден", self.list_public_macros()
        try:
            self._persist()
        except Exception as exc:
            return False, f"Ошибка записи macros.json: {exc}", self.list_public_macros()
        return True, "Макрос удалён", self.list_public_macros()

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
            if _is_blocked_executable(exe):
                return False, "Запуск системной оболочки заблокирован защитой LegionLink"
            cmd = [exe, *default_args, *extra_args[:10]]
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

        if fallback_uri and sys.platform == "win32":
            try:
                os.startfile(fallback_uri)  # type: ignore[attr-defined]
                return True, f"Запущено (URI): {label}"
            except OSError:
                pass

        return (
            False,
            f"Приложение '{label}' не найдено. Укажите точный путь в редакторе макроса",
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
        if not _is_safe_http_url(url):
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
