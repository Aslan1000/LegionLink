"""Lenovo Legion Toolkit (llt.exe) integration with automatic Windows powercfg fallback."""

from __future__ import annotations

import ctypes
import locale
import os
import re
import shutil
import subprocess
import sys
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0

# Standard Windows Power Plan GUIDs
WIN_POWER_PLANS = {
    "quiet": "a1841308-3541-4fab-bc81-f71556f20b4a",         # Power Saver / Экономия энергии
    "balanced": "381b4222-f694-41f0-9685-ff5bb260df2e",      # Balanced / Сбалансированная
    "performance": "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c",   # High Performance / Высокая производительность
    "ultimate": "e9a42b02-d5df-448d-aa00-03f14749eb61",      # Ultimate Performance
}

# Windows 10/11 Modern Standby (S0ix) Power Overlay GUIDs (used when power plans are hidden)
WIN_POWER_OVERLAYS = {
    "quiet": "961cc777-2547-4f9d-8174-7d86181b8a7a",         # Best Power Efficiency
    "balanced": "00000000-0000-0000-0000-000000000000",      # Balanced
    "performance": "ded574b5-45a0-4f42-8737-46345c09c238",   # Best Performance
}

GUID_RE = re.compile(r"([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})")
PLAN_NAME_RE = re.compile(r"\(([^)]+)\)")


class _GUID(ctypes.Structure):
    _fields_ = [
        ("Data1", ctypes.c_ulong),
        ("Data2", ctypes.c_ushort),
        ("Data3", ctypes.c_ushort),
        ("Data4", ctypes.c_ubyte * 8),
    ]

    @classmethod
    def from_string(cls, guid_str: str) -> "_GUID":
        u = uuid.UUID(guid_str)
        data4 = (ctypes.c_ubyte * 8)(*u.bytes[8:])
        return cls(u.time_low, u.time_mid, u.time_hi_version, data4)


def _decode_windows_output(raw: bytes) -> str:
    # Console tools like powercfg.exe emit Windows OEM code page (cp866 on Russian Windows),
    # whereas cp1251 accepts any byte sequence and produces mojibake if tried before oem/cp866!
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        pass
    for enc in ("oem", "cp866", locale.getpreferredencoding(False), "cp1251"):
        try:
            return raw.decode(enc)
        except Exception:
            continue
    return raw.decode("utf-8", errors="ignore")


def _run_hidden(args: list[str], timeout: float = 4.0) -> tuple[int, str, str]:
    try:
        proc = subprocess.run(
            args,
            capture_output=True,
            timeout=timeout,
            creationflags=CREATE_NO_WINDOW,
        )
        return (
            proc.returncode,
            _decode_windows_output(proc.stdout).strip(),
            _decode_windows_output(proc.stderr).strip(),
        )
    except FileNotFoundError:
        return -1, "", "Executable not found"
    except subprocess.TimeoutExpired:
        return -2, "", "Command timed out"
    except Exception as exc:
        return -3, "", str(exc)


@dataclass
class LegionState:
    llt_available: bool = False
    llt_path: Optional[str] = None
    power_mode: str = "balanced"            # quiet | balanced | performance | custom
    power_mode_source: str = "windows"      # llt | windows
    conservation_mode: Optional[bool] = None
    conservation_supported: bool = False
    windows_power_plan: str = "Сбалансированная"
    windows_power_guid: str = ""


class LegionController:
    """Controls Lenovo Legion thermal/power modes and battery conservation mode."""

    def __init__(self, configured_llt_path: str = "") -> None:
        self._configured_llt_path = configured_llt_path
        self._llt_exe: Optional[str] = None
        self._llt_available: bool = False
        self._last_llt_probe: float = 0.0
        self._llt_features: dict[str, str] = {}       # canonical -> actual LLT feature key
        self._llt_values: dict[str, list[str]] = {}   # canonical -> list of allowed values
        self._cached_mode: str = "balanced"
        self._cached_conservation: Optional[bool] = None
        self._last_state_poll: float = 0.0
        self._cached_win_plan: tuple[str, str] = ("", "Сбалансированная")
        self._discover_llt(force=True)

    def _find_llt_executable(self) -> Optional[str]:
        candidates: list[Path] = []
        if self._configured_llt_path:
            candidates.append(Path(self._configured_llt_path))

        which_llt = shutil.which("llt") or shutil.which("llt.exe")
        if which_llt:
            candidates.append(Path(which_llt))

        local_app = os.environ.get("LOCALAPPDATA", "")
        prog_files = os.environ.get("ProgramFiles", r"C:\Program Files")
        prog_files_x86 = os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")

        if local_app:
            candidates.extend([
                Path(local_app) / "Programs" / "LenovoLegionToolkit" / "llt.exe",
                Path(local_app) / "LenovoLegionToolkit" / "llt.exe",
            ])
        candidates.extend([
            Path(prog_files) / "LenovoLegionToolkit" / "llt.exe",
            Path(prog_files_x86) / "LenovoLegionToolkit" / "llt.exe",
            Path(prog_files) / "Lenovo Legion Toolkit" / "llt.exe",
            Path(prog_files_x86) / "Lenovo Legion Toolkit" / "llt.exe",
        ])

        for path in candidates:
            if path.is_file():
                return str(path)
        return None

    def _discover_llt(self, force: bool = False) -> bool:
        now = time.monotonic()
        if not force and (now - self._last_llt_probe) < 30.0:
            return self._llt_available

        self._last_llt_probe = now
        self._llt_exe = self._find_llt_executable()
        if not self._llt_exe:
            self._llt_available = False
            return False

        # Probe `llt.exe feature -l` to verify LLT is running & CLI integration is enabled
        rc, out, _ = _run_hidden([self._llt_exe, "feature", "-l"], timeout=2.5)
        if rc != 0 or not out:
            # Try alternative flag `--list`
            rc, out, _ = _run_hidden([self._llt_exe, "feature", "--list"], timeout=2.5)

        if rc != 0 or not out:
            self._llt_available = False
            return False

        self._llt_available = True
        features = [line.strip() for line in out.splitlines() if line.strip()]
        self._llt_features.clear()

        for feat in features:
            low = feat.lower().replace("_", "-")
            if "power-mode" in low or low == "powermode":
                self._llt_features["power_mode"] = feat
            elif low in ("battery", "battery-mode", "batterymode"):
                self._llt_features["battery"] = feat
            elif "refresh-rate" in low or "refreshrate" in low:
                self._llt_features["refresh_rate"] = feat

        # Fallback standard keys if list format differs
        self._llt_features.setdefault("power_mode", "power-mode")
        self._llt_features.setdefault("battery", "battery")

        # Query supported values for power_mode and battery (`llt feature set <key> -l`)
        for canonical in ("power_mode", "battery"):
            key = self._llt_features.get(canonical)
            if not key:
                continue
            v_rc, v_out, _ = _run_hidden([self._llt_exe, "feature", "set", key, "-l"], timeout=2.5)
            if v_rc == 0 and v_out:
                vals = [v.strip() for v in re.split(r"[\r\n,]+", v_out) if v.strip()]
                self._llt_values[canonical] = vals

        return True

    def _match_llt_value(self, canonical: str, desired_aliases: list[str], default_value: str) -> str:
        allowed = self._llt_values.get(canonical, [])
        for alias in desired_aliases:
            alias_low = alias.lower()
            for candidate in allowed:
                if candidate.lower() == alias_low or alias_low in candidate.lower():
                    return candidate
        return default_value

    def get_windows_power_plan(self) -> tuple[str, str]:
        """Return (guid, friendly_name) of active Windows power scheme."""
        rc, out, _ = _run_hidden(["powercfg", "/getactivescheme"], timeout=2.5)
        if rc != 0 or not out:
            return self._cached_win_plan

        guid_match = GUID_RE.search(out)
        guid = guid_match.group(1).lower() if guid_match else ""
        known = {
            WIN_POWER_PLANS["quiet"]: "Экономия энергии",
            WIN_POWER_PLANS["balanced"]: "Сбалансированная",
            WIN_POWER_PLANS["performance"]: "Высокая производительность",
            WIN_POWER_PLANS["ultimate"]: "Максимальная производительность",
        }
        name_match = PLAN_NAME_RE.search(out)
        parsed_name = name_match.group(1).strip() if name_match else ""
        name = known.get(guid) or parsed_name or "Сбалансированная"

        self._cached_win_plan = (guid, name)
        return guid, name

    def _get_windows_overlay_mode(self) -> Optional[str]:
        if sys.platform != "win32":
            return None
        try:
            powrprof = ctypes.windll.powrprof
            guid_out = _GUID()
            res = powrprof.PowerGetEffectiveOverlayScheme(ctypes.byref(guid_out))
            if res != 0:
                return None
            raw_bytes = (
                guid_out.Data1.to_bytes(4, "big")
                + guid_out.Data2.to_bytes(2, "big")
                + guid_out.Data3.to_bytes(2, "big")
                + bytes(guid_out.Data4)
            )
            active_str = str(uuid.UUID(bytes=raw_bytes)).lower()
            for mode, overlay_guid in WIN_POWER_OVERLAYS.items():
                if active_str == overlay_guid:
                    return mode
        except Exception:
            return None
        return None

    def _set_windows_overlay_mode(self, mode: str) -> bool:
        if sys.platform != "win32":
            return False
        overlay_guid = WIN_POWER_OVERLAYS.get(mode)
        if not overlay_guid:
            return False
        try:
            powrprof = ctypes.windll.powrprof
            g = _GUID.from_string(overlay_guid)
            res = powrprof.PowerSetActiveOverlayScheme(ctypes.byref(g))
            return res == 0
        except Exception:
            return False

    def _list_windows_power_schemes(self) -> dict[str, str]:
        """Return {guid_lower: name_lower} of installed Windows power schemes."""
        rc, out, _ = _run_hidden(["powercfg", "/list"], timeout=3.0)
        schemes: dict[str, str] = {}
        if rc != 0:
            return schemes
        for line in out.splitlines():
            gm = GUID_RE.search(line)
            if gm:
                guid = gm.group(1).lower()
                nm = PLAN_NAME_RE.search(line)
                schemes[guid] = nm.group(1).strip().lower() if nm else ""
        return schemes

    def _set_windows_power_plan(self, mode: str) -> tuple[bool, str]:
        """Switch Windows power scheme via powercfg, with Modern Standby overlay fallback."""
        schemes = self._list_windows_power_schemes()
        target_guid = WIN_POWER_PLANS.get(mode, WIN_POWER_PLANS["balanced"])

        # Direct GUID match
        if target_guid in schemes:
            rc, _, err = _run_hidden(["powercfg", "/setactive", target_guid])
            if rc == 0:
                self._set_windows_overlay_mode(mode)
                self._cached_mode = mode
                return True, f"План Windows переключён: {mode}"
            return False, f"Ошибка powercfg: {err}"

        # Keyword search across available localized schemes (e.g., OEM / Legion / Russian names)
        keywords = {
            "quiet": ("power saver", "quiet", "экономия", "тихий", "silent"),
            "balanced": ("balanced", "сбалансирован", "balance"),
            "performance": ("high performance", "ultimate", "производител", "performance", "legion"),
        }
        for guid, name in schemes.items():
            if any(k in name for k in keywords.get(mode, ())):
                rc, _, _ = _run_hidden(["powercfg", "/setactive", guid])
                if rc == 0:
                    self._set_windows_overlay_mode(mode)
                    self._cached_mode = mode
                    return True, f"План Windows переключён: {name}"

        # Modern Standby (S0ix) laptops often only expose Balanced plan + Power Mode overlay
        if self._set_windows_overlay_mode(mode):
            self._cached_mode = mode
            return True, f"Режим энергопотребления Windows (Overlay) установлен: {mode}"

        # Try duplicating the hidden standard plan and activating it
        rc_dup, out_dup, _ = _run_hidden(["powercfg", "/duplicatescheme", target_guid])
        if rc_dup == 0:
            gm = GUID_RE.search(out_dup)
            if gm:
                rc_act, _, _ = _run_hidden(["powercfg", "/setactive", gm.group(1)])
                if rc_act == 0:
                    self._cached_mode = mode
                    return True, f"Создан и активирован план Windows: {mode}"

        return False, "Не удалось переключить план электропитания Windows"

    def set_power_mode(self, mode: str) -> tuple[bool, str, str]:
        """Set performance mode: quiet | balanced | performance.
        Returns (ok, message, source['llt'|'windows']).
        """
        normalized = mode.strip().lower()
        if normalized in ("balance", "normal", "auto"):
            normalized = "balanced"
        if normalized not in ("quiet", "balanced", "performance"):
            return False, f"Неизвестный режим: {mode}", "none"

        # 1. Try Lenovo Legion Toolkit CLI first
        if self._discover_llt():
            assert self._llt_exe is not None
            key = self._llt_features.get("power_mode", "power-mode")
            aliases = {
                "quiet": ["quiet", "Quiet", "Silent"],
                "balanced": ["balance", "Balance", "Balanced"],
                "performance": ["performance", "Performance", "extreme", "Extreme"],
            }[normalized]
            llt_val = self._match_llt_value("power_mode", aliases, aliases[0])

            rc, out, err = _run_hidden([self._llt_exe, "feature", "set", key, llt_val], timeout=4.0)
            if rc == 0:
                self._cached_mode = normalized
                return True, f"Режим Legion ({llt_val}) активирован через LLT", "llt"

            # LLT CLI failed (maybe closed) -> mark unavailable and fallback
            self._llt_available = False

        # 2. Automatic fallback to Windows powercfg / Power Overlay
        ok, msg = self._set_windows_power_plan(normalized)
        return ok, msg, "windows"

    def set_conservation_mode(self, enabled: bool) -> tuple[bool, str]:
        """Toggle 80% battery conservation mode via Lenovo Legion Toolkit CLI."""
        if not self._discover_llt():
            return (
                False,
                "Lenovo Legion Toolkit (llt.exe) не найден или CLI-интеграция выключена в настройках LLT",
            )

        assert self._llt_exe is not None
        key = self._llt_features.get("battery", "battery")
        if enabled:
            val = self._match_llt_value("battery", ["conservation", "Conservation", "80"], "conservation")
        else:
            val = self._match_llt_value("battery", ["normal", "Normal", "100"], "normal")

        rc, out, err = _run_hidden([self._llt_exe, "feature", "set", key, val], timeout=4.0)
        if rc == 0:
            self._cached_conservation = enabled
            state_txt = "включён (лимит 80%)" if enabled else "выключен (обычная зарядка)"
            return True, f"Режим сохранения батареи {state_txt}"

        return False, f"Ошибка LLT CLI при изменении режима батареи: {err or out or rc}"

    def get_state(self, force_refresh: bool = False) -> LegionState:
        """Read current power mode, conservation mode, and active Windows power plan."""
        now = time.monotonic()
        # Poll LLT/powercfg at most once every 3 seconds unless forced (keeps telemetry light)
        if force_refresh or (now - self._last_state_poll) >= 3.0:
            self._last_state_poll = now
            win_guid, win_name = self.get_windows_power_plan()
            llt_ok = self._discover_llt()

            if llt_ok and self._llt_exe:
                # Query LLT power mode
                pm_key = self._llt_features.get("power_mode", "power-mode")
                rc, out, _ = _run_hidden([self._llt_exe, "feature", "get", pm_key], timeout=2.0)
                if rc == 0 and out:
                    low = out.lower()
                    if "quiet" in low or "silent" in low:
                        self._cached_mode = "quiet"
                    elif "perf" in low or "extreme" in low or "god" in low or "custom" in low:
                        self._cached_mode = "performance"
                    elif "balanc" in low:
                        self._cached_mode = "balanced"

                # Query LLT battery conservation mode
                bat_key = self._llt_features.get("battery", "battery")
                b_rc, b_out, _ = _run_hidden([self._llt_exe, "feature", "get", bat_key], timeout=2.0)
                if b_rc == 0 and b_out:
                    b_low = b_out.lower()
                    self._cached_conservation = ("conserv" in b_low) or ("80" in b_low)
            else:
                # Infer power mode from Windows plan / overlay
                if win_guid == WIN_POWER_PLANS["quiet"]:
                    self._cached_mode = "quiet"
                elif win_guid in (WIN_POWER_PLANS["performance"], WIN_POWER_PLANS["ultimate"]):
                    self._cached_mode = "performance"
                else:
                    overlay = self._get_windows_overlay_mode()
                    if overlay:
                        self._cached_mode = overlay
                    else:
                        self._cached_mode = "balanced"
                self._cached_conservation = None

        win_guid, win_name = self._cached_win_plan
        return LegionState(
            llt_available=self._llt_available,
            llt_path=self._llt_exe,
            power_mode=self._cached_mode,
            power_mode_source="llt" if self._llt_available else "windows",
            conservation_mode=self._cached_conservation,
            conservation_supported=self._llt_available,
            windows_power_plan=win_name,
            windows_power_guid=win_guid,
        )
