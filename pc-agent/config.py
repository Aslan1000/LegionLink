"""Configuration management, PIN token generation, and LAN IP detection for LegionLink."""

from __future__ import annotations

import json
import os
import secrets
import shutil
import socket
import sys
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Optional

APP_NAME = "LegionLink"
DEFAULT_PORT = 8765
TELEMETRY_INTERVAL_SEC = 1.5


def is_frozen() -> bool:
    """Return True if running inside a PyInstaller bundle."""
    return getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS")


def get_bundle_dir() -> Path:
    """Directory containing bundled read-only resources."""
    if is_frozen():
        return Path(sys._MEIPASS)  # type: ignore[attr-defined]
    return Path(__file__).resolve().parent


def get_data_dir() -> Path:
    """Writable directory for config.json and macros.json."""
    if is_frozen():
        base = Path(os.environ.get("APPDATA", Path.home())) / APP_NAME
        base.mkdir(parents=True, exist_ok=True)
        return base

    local_dir = Path(__file__).resolve().parent
    try:
        test_file = local_dir / ".write_test"
        test_file.touch()
        test_file.unlink()
        return local_dir
    except OSError:
        base = Path(os.environ.get("APPDATA", Path.home())) / APP_NAME
        base.mkdir(parents=True, exist_ok=True)
        return base


def generate_pin_token() -> str:
    """Generate a cryptographically random 6-digit numeric security PIN."""
    return f"{secrets.randbelow(900000) + 100000:06d}"


def generate_tunnel_subdomain() -> str:
    """Generate a stable unique Serveo subdomain (AnyDesk-style persistent ID across reboots)."""
    return f"legion-{secrets.token_hex(5)}"


def get_local_ip() -> str:
    """Detect the primary active LAN IPv4 address, avoiding loopback/WSL/virtual adapters."""
    # Method 1: UDP route probe (does not send any packets over the network)
    for target in (("192.168.1.1", 80), ("10.0.0.1", 80), ("8.8.8.8", 80)):
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
                s.settimeout(0.5)
                s.connect(target)
                ip = s.getsockname()[0]
                if ip and not ip.startswith("127.") and not ip.startswith("169.254."):
                    return ip
        except OSError:
            continue

    # Method 2: Inspect psutil network interfaces, prioritizing Wi-Fi / Ethernet LAN ranges
    try:
        import psutil

        candidates: list[tuple[int, str]] = []
        virtual_keywords = ("wsl", "hyper-v", "vethernet", "vmware", "virtualbox", "docker", "loopback", "tailscale", "zerotier")
        stats = psutil.net_if_stats()
        for iface, addrs in psutil.net_if_addrs().items():
            if iface in stats and not stats[iface].isup:
                continue
            low = iface.lower()
            is_virtual = any(k in low for k in virtual_keywords)
            for addr in addrs:
                if addr.family != socket.AF_INET:
                    continue
                ip = addr.address
                if ip.startswith("127.") or ip.startswith("169.254."):
                    continue
                score = 0
                if not is_virtual:
                    score += 10
                if "wi-fi" in low or "wifi" in low or "wlan" in low or "ethernet" in low:
                    score += 5
                if ip.startswith("192.168."):
                    score += 4
                elif ip.startswith("10.") or ip.startswith("172."):
                    score += 2
                candidates.append((score, ip))
        if candidates:
            candidates.sort(key=lambda x: x[0], reverse=True)
            return candidates[0][1]
    except Exception:
        pass

    try:
        return socket.gethostbyname(socket.gethostname())
    except OSError:
        return "127.0.0.1"


@dataclass
class AppConfig:
    host: str = "0.0.0.0"
    port: int = DEFAULT_PORT
    token: str = ""
    device_name: str = ""
    telemetry_interval: float = TELEMETRY_INTERVAL_SEC
    llt_path: str = ""
    lhm_url: str = "http://127.0.0.1:8085/data.json"
    first_run_completed: bool = False
    remote_access_enabled: bool = True
    tunnel_subdomain: str = ""
    custom_remote_url: str = ""
    cloudflared_token: str = ""

    def qr_payload(self, remote_url: Optional[str] = None) -> dict:
        eff_remote = (remote_url or self.custom_remote_url or "").strip().rstrip("/")
        payload: dict = {
            "v": 2,
            "app": "LegionLink",
            "ip": get_local_ip(),
            "port": self.port,
            "token": self.token,
            "name": self.device_name or socket.gethostname(),
        }
        if eff_remote:
            payload["remote_url"] = eff_remote
        return payload

    def qr_string(self, remote_url: Optional[str] = None) -> str:
        return json.dumps(self.qr_payload(remote_url), ensure_ascii=False, separators=(",", ":"))


class ConfigManager:
    """Loads, saves, and initializes LegionLink configuration and default macros."""

    def __init__(self) -> None:
        self.data_dir = get_data_dir()
        self.config_path = self.data_dir / "config.json"
        self.macros_path = self.data_dir / "macros.json"
        self.is_first_launch = False
        self._ensure_macros_file()
        self.config = self._load_or_create()

    def _ensure_macros_file(self) -> None:
        if not self.macros_path.exists():
            bundled = get_bundle_dir() / "macros.json"
            if bundled.exists() and bundled.resolve() != self.macros_path.resolve():
                shutil.copy2(bundled, self.macros_path)

    def _load_or_create(self) -> AppConfig:
        if self.config_path.exists():
            try:
                raw = json.loads(self.config_path.read_text(encoding="utf-8"))
                cfg = AppConfig(
                    host=str(raw.get("host", "0.0.0.0")),
                    port=int(raw.get("port", DEFAULT_PORT)),
                    token=str(raw.get("token", "")),
                    device_name=str(raw.get("device_name", socket.gethostname())),
                    telemetry_interval=float(raw.get("telemetry_interval", TELEMETRY_INTERVAL_SEC)),
                    llt_path=str(raw.get("llt_path", "")),
                    lhm_url=str(raw.get("lhm_url", "http://127.0.0.1:8085/data.json")),
                    first_run_completed=bool(raw.get("first_run_completed", True)),
                    remote_access_enabled=bool(raw.get("remote_access_enabled", True)),
                    tunnel_subdomain=str(raw.get("tunnel_subdomain", "")),
                    custom_remote_url=str(raw.get("custom_remote_url", "")),
                    cloudflared_token=str(raw.get("cloudflared_token", "")),
                )
                changed = False
                if not cfg.token or len(cfg.token) < 6:
                    cfg.token = generate_pin_token()
                    changed = True
                if not cfg.tunnel_subdomain:
                    cfg.tunnel_subdomain = generate_tunnel_subdomain()
                    changed = True
                if changed:
                    self.save(cfg)
                return cfg
            except Exception:
                pass

        self.is_first_launch = True
        cfg = AppConfig(
            host="0.0.0.0",
            port=DEFAULT_PORT,
            token=generate_pin_token(),
            device_name=socket.gethostname(),
            telemetry_interval=TELEMETRY_INTERVAL_SEC,
            first_run_completed=True,
            tunnel_subdomain=generate_tunnel_subdomain(),
        )
        self.save(cfg)
        return cfg

    def save(self, cfg: Optional[AppConfig] = None) -> None:
        target = cfg or self.config
        self.config = target
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.config_path.write_text(
            json.dumps(asdict(target), indent=2, ensure_ascii=False),
            encoding="utf-8",
        )

    def regenerate_token(self) -> str:
        self.config.token = generate_pin_token()
        self.save()
        return self.config.token
