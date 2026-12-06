"""Real-time Windows hardware telemetry collector for LegionLink.

Collects CPU (Intel Core Ultra 9 275HX / generic), GPU (NVIDIA RTX 5070 / generic),
RAM, Battery & AC power status, Windows power plan, display refresh rate (Hz),
and audio/Legion state without spawning visible console windows.
"""

from __future__ import annotations

import ctypes
import ctypes.wintypes as wintypes
import json
import platform
import re
import subprocess
import sys
import time
import urllib.request
from typing import Any, Optional

import psutil

from legion_control import LegionController
from system_control import SystemController

CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
ENUM_CURRENT_SETTINGS = -1


class _POINTL(ctypes.Structure):
    _fields_ = [("x", wintypes.LONG), ("y", wintypes.LONG)]


class _DEVMODEW(ctypes.Structure):
    _fields_ = [
        ("dmDeviceName", wintypes.WCHAR * 32),
        ("dmSpecVersion", wintypes.WORD),
        ("dmDriverVersion", wintypes.WORD),
        ("dmSize", wintypes.WORD),
        ("dmDriverExtra", wintypes.WORD),
        ("dmFields", wintypes.DWORD),
        ("dmPosition", _POINTL),
        ("dmDisplayOrientation", wintypes.DWORD),
        ("dmDisplayFixedOutput", wintypes.DWORD),
        ("dmColor", ctypes.c_short),
        ("dmDuplex", ctypes.c_short),
        ("dmYResolution", ctypes.c_short),
        ("dmTTOption", ctypes.c_short),
        ("dmCollate", ctypes.c_short),
        ("dmFormName", wintypes.WCHAR * 32),
        ("dmLogPixels", wintypes.WORD),
        ("dmBitsPerPel", wintypes.DWORD),
        ("dmPelsWidth", wintypes.DWORD),
        ("dmPelsHeight", wintypes.DWORD),
        ("dmDisplayFlags", wintypes.DWORD),
        ("dmDisplayFrequency", wintypes.DWORD),
        ("dmICMMethod", wintypes.DWORD),
        ("dmICMIntent", wintypes.DWORD),
        ("dmMediaType", wintypes.DWORD),
        ("dmDitherType", wintypes.DWORD),
        ("dmReserved1", wintypes.DWORD),
        ("dmReserved2", wintypes.DWORD),
        ("dmPanningWidth", wintypes.DWORD),
        ("dmPanningHeight", wintypes.DWORD),
    ]


def _read_cpu_name() -> str:
    if sys.platform == "win32":
        try:
            import winreg

            with winreg.OpenKey(
                winreg.HKEY_LOCAL_MACHINE,
                r"HARDWARE\DESCRIPTION\System\CentralProcessor\0",
            ) as key:
                name, _ = winreg.QueryValueEx(key, "ProcessorNameString")
                if name:
                    return re.sub(r"\s+", " ", str(name)).strip()
        except Exception:
            pass
    return platform.processor() or "CPU"


def _get_display_info() -> dict[str, Any]:
    """Read current primary monitor refresh rate (Hz) and resolution via Win32 API."""
    if sys.platform != "win32":
        return {"refresh_rate_hz": None, "width": None, "height": None}
    try:
        devmode = _DEVMODEW()
        devmode.dmSize = ctypes.sizeof(_DEVMODEW)
        ok = ctypes.windll.user32.EnumDisplaySettingsW(None, ENUM_CURRENT_SETTINGS, ctypes.byref(devmode))
        if ok:
            return {
                "refresh_rate_hz": int(devmode.dmDisplayFrequency),
                "width": int(devmode.dmPelsWidth),
                "height": int(devmode.dmPelsHeight),
            }
    except Exception:
        pass
    return {"refresh_rate_hz": None, "width": None, "height": None}


def _parse_float(value: Any) -> Optional[float]:
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    match = re.search(r"-?\d+(?:[.,]\d+)?", str(value))
    if not match:
        return None
    try:
        return float(match.group(0).replace(",", "."))
    except ValueError:
        return None


class TelemetryCollector:
    """Collects full system telemetry snapshots suitable for 1.5s WebSocket streaming."""

    def __init__(
        self,
        legion: LegionController,
        system: SystemController,
        lhm_url: str = "http://127.0.0.1:8085/data.json",
    ) -> None:
        self.legion = legion
        self.system = system
        self.lhm_url = lhm_url
        self.cpu_name = _read_cpu_name()

        # Prime psutil CPU percentage
        psutil.cpu_percent(interval=None)

        # Sensor backend availability timers (avoid hammering dead backends every 1.5s)
        self._lhm_http_next_try: float = 0.0
        self._wmi_lhm_next_try: float = 0.0
        self._wmi_ohm_next_try: float = 0.0
        self._wmi_acpi_next_try: float = 0.0
        self._nvml_ready: bool = False
        self._nvml_next_try: float = 0.0
        self._nvml_module = None
        self._init_nvml()

    def _init_nvml(self) -> None:
        now = time.monotonic()
        if now < self._nvml_next_try:
            return
        try:
            import pynvml

            pynvml.nvmlInit()
            self._nvml_module = pynvml
            self._nvml_ready = True
        except Exception:
            self._nvml_ready = False
            self._nvml_next_try = now + 30.0

    # --- CPU & LHM Sensor Readers ---

    def _read_lhm_http(self) -> tuple[Optional[float], Optional[float], str]:
        """Query LibreHardwareMonitor's built-in HTTP web server if active.
        Returns (cpu_temp_c, gpu_temp_c, source_label).
        """
        now = time.monotonic()
        if not self.lhm_url or now < self._lhm_http_next_try:
            return None, None, ""
        try:
            req = urllib.request.Request(self.lhm_url, headers={"User-Agent": "LegionLink/1.0"})
            with urllib.request.urlopen(req, timeout=0.35) as resp:
                tree = json.loads(resp.read().decode("utf-8"))
        except Exception:
            self._lhm_http_next_try = now + 45.0
            return None, None, ""

        cpu_candidates: list[tuple[int, float]] = []
        gpu_candidates: list[tuple[int, float]] = []

        def walk(node: dict[str, Any], path: str = "") -> None:
            text = str(node.get("Text", ""))
            cur_path = f"{path}/{text}".lower()
            val_str = str(node.get("Value", ""))
            if "°c" in val_str.lower() or " c" in val_str.lower():
                temp = _parse_float(val_str)
                if temp is not None and 10.0 <= temp <= 120.0:
                    if "intel" in cur_path or "amd ryzen" in cur_path or "/cpu" in cur_path:
                        if "package" in text.lower():
                            cpu_candidates.append((100, temp))
                        elif "core max" in text.lower():
                            cpu_candidates.append((95, temp))
                        elif "core average" in text.lower() or "tctl" in text.lower() or "tdie" in text.lower():
                            cpu_candidates.append((90, temp))
                        elif "core" in text.lower():
                            cpu_candidates.append((50, temp))
                    elif "nvidia" in cur_path or "geforce" in cur_path or "rtx" in cur_path:
                        if "gpu core" in text.lower():
                            gpu_candidates.append((100, temp))
                        elif "hot spot" not in text.lower():
                            gpu_candidates.append((70, temp))
            for child in node.get("Children", []) or []:
                if isinstance(child, dict):
                    walk(child, cur_path)

        if isinstance(tree, dict):
            walk(tree)

        cpu_temp = sorted(cpu_candidates, key=lambda x: x[0], reverse=True)[0][1] if cpu_candidates else None
        gpu_temp = sorted(gpu_candidates, key=lambda x: x[0], reverse=True)[0][1] if gpu_candidates else None
        return cpu_temp, gpu_temp, "LibreHardwareMonitor HTTP"

    def _read_wmi_hwm(self, namespace: str) -> tuple[Optional[float], Optional[float]]:
        """Read CPU/GPU temperature from LibreHardwareMonitor or OpenHardwareMonitor WMI."""
        if sys.platform != "win32":
            return None, None
        try:
            import pythoncom
            import wmi

            pythoncom.CoInitialize()
            try:
                conn = wmi.WMI(namespace=namespace)
                sensors = conn.Sensor(SensorType="Temperature")
                cpu_cands: list[tuple[int, float]] = []
                gpu_cands: list[tuple[int, float]] = []
                for s in sensors:
                    name = str(getattr(s, "Name", "") or "")
                    ident = str(getattr(s, "Identifier", "") or "").lower()
                    val = _parse_float(getattr(s, "Value", None))
                    if val is None or not (10.0 <= val <= 120.0):
                        continue
                    low = name.lower()
                    if "cpu" in ident or "intelcpu" in ident or "amdcpu" in ident:
                        if "package" in low:
                            cpu_cands.append((100, val))
                        elif "core max" in low:
                            cpu_cands.append((95, val))
                        elif "core average" in low or "tctl" in low or "tdie" in low:
                            cpu_cands.append((90, val))
                        elif "core" in low:
                            cpu_cands.append((50, val))
                    elif "gpu-nvidia" in ident or "nvidiagpu" in ident:
                        if "gpu core" in low:
                            gpu_cands.append((100, val))
                        elif "hot spot" not in low:
                            gpu_cands.append((70, val))

                cpu_t = sorted(cpu_cands, key=lambda x: x[0], reverse=True)[0][1] if cpu_cands else None
                gpu_t = sorted(gpu_cands, key=lambda x: x[0], reverse=True)[0][1] if gpu_cands else None
                return cpu_t, gpu_t
            finally:
                pythoncom.CoUninitialize()
        except Exception:
            return None, None

    def _read_wmi_acpi_temp(self) -> Optional[float]:
        """Fallback Windows WMI ACPI / ThermalZone CPU temperature."""
        if sys.platform != "win32":
            return None
        try:
            import pythoncom
            import wmi

            pythoncom.CoInitialize()
            try:
                # 1. Try root\WMI MSAcpi_ThermalZoneTemperature (usually needs Admin)
                try:
                    w = wmi.WMI(namespace=r"root\WMI")
                    zones = w.MSAcpi_ThermalZoneTemperature()
                    temps: list[float] = []
                    for z in zones:
                        raw = getattr(z, "CurrentTemperature", None)
                        if raw:
                            c = (float(raw) / 10.0) - 273.15
                            if 15.0 <= c <= 115.0:
                                temps.append(c)
                    if temps:
                        return round(max(temps), 1)
                except Exception:
                    pass

                # 2. Try root\CIMV2 ThermalZoneInformation (works without Admin on many Legion laptops)
                w2 = wmi.WMI(namespace=r"root\CIMV2")
                zones2 = w2.Win32_PerfFormattedData_Counters_ThermalZoneInformation()
                temps2: list[float] = []
                for z in zones2:
                    raw_hp = getattr(z, "HighPrecisionTemperature", None)
                    raw_k = getattr(z, "Temperature", None)
                    c: Optional[float] = None
                    if raw_hp and float(raw_hp) > 1000:
                        c = (float(raw_hp) / 10.0) - 273.15
                    elif raw_k and float(raw_k) > 200:
                        c = float(raw_k) - 273.15
                    if c is not None and 15.0 <= c <= 115.0:
                        temps2.append(c)
                if temps2:
                    return round(max(temps2), 1)
            finally:
                pythoncom.CoUninitialize()
        except Exception:
            return None
        return None

    def _collect_cpu_temp(self) -> tuple[Optional[float], Optional[float], str]:
        """Returns (cpu_temp_c, lhm_gpu_temp_c, sensor_source)."""
        now = time.monotonic()

        # 1. LibreHardwareMonitor HTTP server
        cpu_t, gpu_t, src = self._read_lhm_http()
        if cpu_t is not None:
            return round(cpu_t, 1), (round(gpu_t, 1) if gpu_t is not None else None), src

        # 2. LibreHardwareMonitor WMI
        if now >= self._wmi_lhm_next_try:
            cpu_t, gpu_t = self._read_wmi_hwm(r"root\LibreHardwareMonitor")
            if cpu_t is not None:
                return round(cpu_t, 1), (round(gpu_t, 1) if gpu_t is not None else None), "LibreHardwareMonitor WMI"
            self._wmi_lhm_next_try = now + 60.0

        # 3. OpenHardwareMonitor WMI
        if now >= self._wmi_ohm_next_try:
            cpu_t, gpu_t = self._read_wmi_hwm(r"root\OpenHardwareMonitor")
            if cpu_t is not None:
                return round(cpu_t, 1), (round(gpu_t, 1) if gpu_t is not None else None), "OpenHardwareMonitor WMI"
            self._wmi_ohm_next_try = now + 60.0

        # 4. Windows WMI ThermalZone fallback
        if now >= self._wmi_acpi_next_try:
            cpu_t = self._read_wmi_acpi_temp()
            if cpu_t is not None:
                return round(cpu_t, 1), None, "Windows ThermalZone"
            self._wmi_acpi_next_try = now + 60.0

        # 5. Linux/fallback psutil.sensors_temperatures (no-op on Windows)
        if hasattr(psutil, "sensors_temperatures"):
            try:
                temps = psutil.sensors_temperatures()  # type: ignore[attr-defined]
                for key in ("coretemp", "k10temp", "zenpower", "acpitz"):
                    if key in temps and temps[key]:
                        return round(float(temps[key][0].current), 1), None, f"psutil:{key}"
            except Exception:
                pass

        return None, None, "unavailable"

    # --- NVIDIA GPU Reader ---

    def _collect_gpu(self, fallback_temp: Optional[float] = None) -> dict[str, Any]:
        # 1. Primary: pynvml (ultra-fast native NVML binding)
        if not self._nvml_ready:
            self._init_nvml()

        if self._nvml_ready and self._nvml_module is not None:
            try:
                nv = self._nvml_module
                count = nv.nvmlDeviceGetCount()
                if count > 0:
                    handle = nv.nvmlDeviceGetHandleByIndex(0)
                    raw_name = nv.nvmlDeviceGetName(handle)
                    name = raw_name.decode("utf-8") if isinstance(raw_name, bytes) else str(raw_name)
                    util = nv.nvmlDeviceGetUtilizationRates(handle)
                    temp = nv.nvmlDeviceGetTemperature(handle, nv.NVML_TEMPERATURE_GPU)
                    mem = nv.nvmlDeviceGetMemoryInfo(handle)
                    power_w: Optional[float] = None
                    power_limit_w: Optional[float] = None
                    clock_mhz: Optional[int] = None
                    try:
                        power_w = round(nv.nvmlDeviceGetPowerUsage(handle) / 1000.0, 1)
                    except Exception:
                        pass
                    try:
                        power_limit_w = round(nv.nvmlDeviceGetEnforcedPowerLimit(handle) / 1000.0, 0)
                    except Exception:
                        pass
                    try:
                        clock_mhz = int(nv.nvmlDeviceGetClockInfo(handle, nv.NVML_CLOCK_GRAPHICS))
                    except Exception:
                        pass

                    vram_used_gb = round(mem.used / (1024 ** 3), 2)
                    vram_total_gb = round(mem.total / (1024 ** 3), 2)
                    vram_pct = round((mem.used / mem.total) * 100.0, 1) if mem.total else 0.0
                    return {
                        "available": True,
                        "name": name,
                        "usage_percent": float(util.gpu),
                        "temperature_c": float(temp),
                        "vram_used_gb": vram_used_gb,
                        "vram_total_gb": vram_total_gb,
                        "vram_percent": vram_pct,
                        "power_w": power_w,
                        "power_limit_w": power_limit_w,
                        "clock_mhz": clock_mhz,
                        "source": "pynvml",
                    }
            except Exception:
                self._nvml_ready = False
                self._nvml_next_try = time.monotonic() + 15.0

        # 2. Fallback: nvidia-smi CLI
        nvidia_smi_bin = "nvidia-smi"
        for candidate in (
            r"C:\Windows\System32\nvidia-smi.exe",
            r"C:\Program Files\NVIDIA Corporation\NVSMI\nvidia-smi.exe",
        ):
            if sys.platform == "win32" and __import__("os").path.isfile(candidate):
                nvidia_smi_bin = candidate
                break
        try:
            proc = subprocess.run(
                [
                    nvidia_smi_bin,
                    "--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total,power.draw,power.limit,clocks.current.graphics",
                    "--format=csv,noheader,nounits",
                ],
                capture_output=True,
                text=True,
                timeout=4.0,
                creationflags=CREATE_NO_WINDOW,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                parts = [p.strip() for p in proc.stdout.strip().splitlines()[0].split(",")]
                if len(parts) >= 5:
                    name = parts[0]
                    usage = _parse_float(parts[1]) or 0.0
                    temp = _parse_float(parts[2])
                    mem_used_mb = _parse_float(parts[3]) or 0.0
                    mem_total_mb = _parse_float(parts[4]) or 0.0
                    power_w = _parse_float(parts[5]) if len(parts) > 5 else None
                    power_lim = _parse_float(parts[6]) if len(parts) > 6 else None
                    clock_mhz = _parse_float(parts[7]) if len(parts) > 7 else None
                    vram_pct = round((mem_used_mb / mem_total_mb) * 100.0, 1) if mem_total_mb > 0 else 0.0
                    return {
                        "available": True,
                        "name": name,
                        "usage_percent": round(usage, 1),
                        "temperature_c": round(temp, 1) if temp is not None else fallback_temp,
                        "vram_used_gb": round(mem_used_mb / 1024.0, 2),
                        "vram_total_gb": round(mem_total_mb / 1024.0, 2),
                        "vram_percent": vram_pct,
                        "power_w": round(power_w, 1) if power_w is not None else None,
                        "power_limit_w": round(power_lim, 0) if power_lim is not None else None,
                        "clock_mhz": int(clock_mhz) if clock_mhz is not None else None,
                        "source": "nvidia-smi",
                    }
        except Exception:
            pass

        # dGPU may be powered down in Hybrid/iGPU-Only mode
        return {
            "available": False,
            "name": "NVIDIA GPU (Сон / Hybrid iGPU)",
            "usage_percent": 0.0,
            "temperature_c": fallback_temp,
            "vram_used_gb": 0.0,
            "vram_total_gb": 0.0,
            "vram_percent": 0.0,
            "power_w": None,
            "power_limit_w": None,
            "clock_mhz": None,
            "source": "inactive",
        }

    # --- Battery & Power Adapter Detection ---

    def _collect_battery(self) -> dict[str, Any]:
        batt = psutil.sensors_battery()
        if batt is None:
            return {
                "present": False,
                "percent": 100,
                "plugged_in": True,
                "charging": False,
                "power_source": "ac_300w",
                "power_source_label": "От сети (AC)",
                "time_left_min": None,
                "charge_rate_w": None,
            }

        percent = int(round(batt.percent))
        plugged = bool(batt.power_plugged)
        secs_left = batt.secsleft
        time_left_min: Optional[int] = None
        if not plugged and secs_left not in (psutil.POWER_TIME_UNLIMITED, psutil.POWER_TIME_UNKNOWN) and secs_left > 0:
            time_left_min = int(secs_left // 60)

        # Query Windows WMI BatteryStatus for charge/discharge wattage & charging flag
        charging = False
        charge_rate_w: Optional[float] = None
        if sys.platform == "win32":
            try:
                import pythoncom
                import wmi

                pythoncom.CoInitialize()
                try:
                    w = wmi.WMI(namespace=r"root\WMI")
                    statuses = w.BatteryStatus()
                    if statuses:
                        st = statuses[0]
                        charging = bool(getattr(st, "Charging", False))
                        cr = int(getattr(st, "ChargeRate", 0) or 0)
                        dr = int(getattr(st, "DischargeRate", 0) or 0)
                        if cr > 0 and cr < 500000:
                            charge_rate_w = round(cr / 1000.0, 1)
                        elif dr > 0 and dr < 500000:
                            charge_rate_w = round(-dr / 1000.0, 1)
                finally:
                    pythoncom.CoUninitialize()
            except Exception:
                charging = plugged and percent < 100

        # Determine power adapter class: AC 300W / Type-C PD / Battery
        if not plugged:
            power_source = "battery"
            power_label = "От батареи"
        else:
            # On Legion Pro 5, standard brick is 300W AC; USB-C PD is <= 140W and often
            # triggers low-wattage charging or slow discharge under heavy load while plugged in.
            is_slow_pd = (
                charge_rate_w is not None
                and charge_rate_w < 0  # draining slowly while plugged in -> USB-C PD under load
            )
            if is_slow_pd:
                power_source = "usb_c"
                power_label = "Type-C (PD)"
            else:
                power_source = "ac_300w"
                power_label = "От сети (300W AC)"

        return {
            "present": True,
            "percent": max(0, min(100, percent)),
            "plugged_in": plugged,
            "charging": charging,
            "power_source": power_source,
            "power_source_label": power_label,
            "time_left_min": time_left_min,
            "charge_rate_w": charge_rate_w,
        }

    # --- Full Snapshot ---

    def collect(self, force_state_refresh: bool = False) -> dict[str, Any]:
        cpu_usage = round(float(psutil.cpu_percent(interval=None)), 1)
        cpu_freq = psutil.cpu_freq()
        cpu_temp, lhm_gpu_temp, cpu_temp_source = self._collect_cpu_temp()

        gpu = self._collect_gpu(fallback_temp=lhm_gpu_temp)

        vm = psutil.virtual_memory()
        ram = {
            "used_gb": round(vm.used / (1024 ** 3), 2),
            "total_gb": round(vm.total / (1024 ** 3), 2),
            "available_gb": round(vm.available / (1024 ** 3), 2),
            "percent": round(float(vm.percent), 1),
        }

        battery = self._collect_battery()
        display = _get_display_info()
        legion_state = self.legion.get_state(force_refresh=force_state_refresh)
        vol_pct, vol_muted = self.system.get_audio_state()
        shutdown_rem = self.system.get_shutdown_remaining_sec()

        return {
            "cpu": {
                "name": self.cpu_name,
                "usage_percent": cpu_usage,
                "temperature_c": cpu_temp,
                "temp_source": cpu_temp_source,
                "freq_mhz": int(round(cpu_freq.current)) if cpu_freq else None,
                "cores_physical": psutil.cpu_count(logical=False),
                "cores_logical": psutil.cpu_count(logical=True),
            },
            "gpu": gpu,
            "ram": ram,
            "battery": battery,
            "display": display,
            "power": {
                "windows_plan": legion_state.windows_power_plan,
                "power_mode": legion_state.power_mode,
                "power_mode_source": legion_state.power_mode_source,
                "llt_available": legion_state.llt_available,
                "conservation_mode": legion_state.conservation_mode,
                "conservation_supported": legion_state.conservation_supported,
            },
            "audio": {
                "volume": vol_pct,
                "muted": vol_muted,
            },
            "system": {
                "shutdown_remaining_sec": shutdown_rem,
            },
        }
