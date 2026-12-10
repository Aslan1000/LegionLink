"""Cloudflare Quick Tunnel manager for controlling LegionLink PC from anywhere over the Internet.

Uses the official `cloudflared` binary (auto-downloaded on first enable into %APPDATA%\\LegionLink)
to establish an encrypted HTTPS/WSS tunnel to localhost:<port> with zero port-forwarding and zero account needed.
"""

from __future__ import annotations

import logging
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path
from typing import Callable, Optional

logger = logging.getLogger("legionlink.tunnel")

CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0
CLOUDFLARED_WIN_URL = (
    "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
)
TRYCLOUDFLARE_RE = re.compile(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com")


class CloudTunnelManager:
    """Supervises a background cloudflared process and tracks the live HTTPS/WSS tunnel URL."""

    def __init__(
        self,
        data_dir: Path,
        port: int,
        custom_remote_url: str = "",
        cloudflared_token: str = "",
        on_url_change: Optional[Callable[[Optional[str]], None]] = None,
    ) -> None:
        self.data_dir = data_dir
        self.port = port
        self.custom_remote_url = custom_remote_url.strip().rstrip("/")
        self.cloudflared_token = cloudflared_token.strip()
        self.on_url_change = on_url_change

        self._lock = threading.Lock()
        self._proc: Optional[subprocess.Popen] = None
        self._thread: Optional[threading.Thread] = None
        self._stop_event = threading.Event()
        self._public_url: Optional[str] = self.custom_remote_url or None
        self._status: str = "stopped"  # stopped | downloading | connecting | online | error
        self._error: Optional[str] = None

    @property
    def status(self) -> str:
        with self._lock:
            return self._status

    @property
    def last_error(self) -> Optional[str]:
        with self._lock:
            return self._error

    def get_public_url(self) -> Optional[str]:
        with self._lock:
            if self.custom_remote_url:
                return self.custom_remote_url
            return self._public_url

    def is_running(self) -> bool:
        with self._lock:
            return not self._stop_event.is_set() and (
                self._status in ("downloading", "connecting", "online")
            )

    def _find_cloudflared(self) -> Optional[Path]:
        local_bin = self.data_dir / "cloudflared.exe"
        if local_bin.is_file() and local_bin.stat().st_size > 1_000_000:
            return local_bin
        found = shutil.which("cloudflared") or shutil.which("cloudflared.exe")
        if found:
            return Path(found)
        for candidate in (
            Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "cloudflared" / "cloudflared.exe",
            Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "cloudflared" / "cloudflared.exe",
        ):
            if candidate.is_file():
                return candidate
        return None

    def _ensure_cloudflared(self) -> Optional[Path]:
        existing = self._find_cloudflared()
        if existing:
            return existing

        if sys.platform != "win32":
            return None

        self._set_state("downloading", None, None)
        target = self.data_dir / "cloudflared.exe"
        tmp = self.data_dir / "cloudflared.exe.part"
        try:
            self.data_dir.mkdir(parents=True, exist_ok=True)
            req = urllib.request.Request(
                CLOUDFLARED_WIN_URL,
                headers={"User-Agent": "LegionLink/1.0"},
            )
            with urllib.request.urlopen(req, timeout=45) as resp, open(tmp, "wb") as out:
                shutil.copyfileobj(resp, out, length=128 * 1024)
            if tmp.stat().st_size < 1_000_000:
                tmp.unlink(missing_ok=True)
                self._set_state("error", None, "Скачанный cloudflared повреждён")
                return None
            tmp.replace(target)
            return target
        except Exception as exc:
            tmp.unlink(missing_ok=True)
            logger.warning("Failed to download cloudflared: %s", exc)
            self._set_state("error", None, f"Ошибка загрузки cloudflared: {exc}")
            return None

    def _set_state(self, status: str, url: Optional[str], error: Optional[str]) -> None:
        notify = False
        with self._lock:
            old_url = self._public_url
            self._status = status
            self._error = error
            if not self.custom_remote_url:
                self._public_url = url
                notify = old_url != self._public_url
            effective_url = self.custom_remote_url or self._public_url
        if notify and self.on_url_change:
            try:
                self.on_url_change(effective_url)
            except Exception:
                pass

    def start(self) -> None:
        with self._lock:
            if self._thread and self._thread.is_alive() and not self._stop_event.is_set():
                return
            self._stop_event.clear()
            self._status = "connecting"
            self._error = None
            self._thread = threading.Thread(target=self._run_loop, name="LegionLink-Tunnel", daemon=True)
            self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        with self._lock:
            proc = self._proc
            self._proc = None
        if proc is not None:
            try:
                proc.terminate()
                proc.wait(timeout=2.0)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
        self._set_state("stopped", None, None)

    def _cleanup_stale_cloudflared(self, binary: Path) -> None:
        """Terminate any orphaned cloudflared.exe left behind if LegionLink was force-killed."""
        if sys.platform != "win32":
            return
        try:
            import psutil

            target_path = str(binary.resolve()).lower()
            for proc in psutil.process_iter(["pid", "name", "exe"]):
                try:
                    exe = (proc.info.get("exe") or "").lower()
                    if exe == target_path:
                        proc.terminate()
                except Exception:
                    continue
        except Exception:
            pass

    def _run_loop(self) -> None:
        binary = self._ensure_cloudflared()
        if not binary or self._stop_event.is_set():
            return

        self._cleanup_stale_cloudflared(binary)

        while not self._stop_event.is_set():
            self._set_state("connecting", None, None)
            if self.cloudflared_token:
                cmd = [
                    str(binary),
                    "tunnel",
                    "--no-autoupdate",
                    "run",
                    "--token",
                    self.cloudflared_token,
                ]
            else:
                cmd = [
                    str(binary),
                    "tunnel",
                    "--no-autoupdate",
                    "--protocol",
                    "http2",
                    "--url",
                    f"http://127.0.0.1:{self.port}",
                ]

            try:
                proc = subprocess.Popen(
                    cmd,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    bufsize=1,
                    creationflags=CREATE_NO_WINDOW,
                )
            except Exception as exc:
                self._set_state("error", None, str(exc))
                if self._stop_event.wait(10.0):
                    break
                continue

            with self._lock:
                self._proc = proc

            if self.cloudflared_token and self.custom_remote_url:
                self._set_state("online", self.custom_remote_url, None)

            if proc.stdout is not None:
                for line in proc.stdout:
                    if self._stop_event.is_set():
                        break
                    m = TRYCLOUDFLARE_RE.search(line)
                    if m:
                        found_url = m.group(0)
                        logger.info("Cloudflare tunnel online: %s", found_url)
                        self._set_state("online", found_url, None)

            proc.wait()
            with self._lock:
                if self._proc is proc:
                    self._proc = None

            if self._stop_event.is_set():
                break

            logger.warning("cloudflared exited with code %s, restarting in 5s...", proc.returncode)
            self._set_state("connecting", None, "Переподключение туннеля...")
            if self._stop_event.wait(5.0):
                break
