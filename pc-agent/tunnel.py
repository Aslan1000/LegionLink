"""Multi-provider verified Internet Tunnel Engine for LegionLink (AnyDesk-style permanent address).

Priority order:
1. Custom remote URL / Named Cloudflare Tunnel (if configured by user).
2. Serveo over Windows built-in OpenSSH (`ssh.exe`) with a persistent unique subdomain
   (e.g. `https://legion-XXXXXXXXXX.serveousercontent.com`) — ZERO downloads, ZERO account,
   reclaims the exact same URL across PC restarts, and bypasses `trycloudflare.com` ISP blocks!
3. Cloudflare Quick Tunnel (`cloudflared.exe`) — automatic fallback ONLY if Serveo fails,
   with live DNS + `/api/ping` reachability verification before reporting Online.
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
SERVEO_URL_RE = re.compile(r"https://[a-zA-Z0-9.-]+\.(?:serveousercontent\.com|serveo\.net)")
TRYCLOUDFLARE_RE = re.compile(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com")


def _verify_public_url(url: str, timeout: float = 5.0) -> bool:
    """Confirm that the tunnel URL actually resolves DNS and reaches our local /api/ping."""
    try:
        req = urllib.request.Request(
            f"{url.rstrip('/')}/api/ping",
            headers={"User-Agent": "LegionLink-Probe/1.3"},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status == 200
    except Exception:
        return False


class CloudTunnelManager:
    """Supervises a verified persistent Internet tunnel (Serveo primary + Cloudflare fallback)."""

    def __init__(
        self,
        data_dir: Path,
        port: int,
        tunnel_subdomain: str = "",
        custom_remote_url: str = "",
        cloudflared_token: str = "",
        on_url_change: Optional[Callable[[Optional[str]], None]] = None,
    ) -> None:
        self.data_dir = data_dir
        self.port = port
        self.tunnel_subdomain = re.sub(r"[^a-z0-9-]", "", tunnel_subdomain.lower())[:28]
        self.custom_remote_url = custom_remote_url.strip().rstrip("/")
        self.cloudflared_token = cloudflared_token.strip()
        self.on_url_change = on_url_change

        self._lock = threading.Lock()
        self._proc: Optional[subprocess.Popen] = None
        self._thread: Optional[threading.Thread] = None
        self._stop_event = threading.Event()
        self._public_url: Optional[str] = self.custom_remote_url or None
        self._provider: str = "none"
        self._status: str = "stopped"  # stopped | downloading | connecting | online | error
        self._error: Optional[str] = None

    @property
    def status(self) -> str:
        with self._lock:
            return self._status

    @property
    def provider(self) -> str:
        with self._lock:
            return self._provider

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

    def _find_ssh(self) -> Optional[str]:
        found = shutil.which("ssh") or shutil.which("ssh.exe")
        if found:
            return found
        win_ssh = Path(r"C:\Windows\System32\OpenSSH\ssh.exe")
        if win_ssh.is_file():
            return str(win_ssh)
        return None

    def _find_cloudflared(self) -> Optional[Path]:
        local_bin = self.data_dir / "cloudflared.exe"
        if local_bin.is_file() and local_bin.stat().st_size > 1_000_000:
            return local_bin
        found = shutil.which("cloudflared") or shutil.which("cloudflared.exe")
        if found:
            return Path(found)
        return None

    def _ensure_cloudflared(self) -> Optional[Path]:
        existing = self._find_cloudflared()
        if existing:
            return existing
        if sys.platform != "win32":
            return None

        self._set_state("downloading", None, None, "cloudflare")
        target = self.data_dir / "cloudflared.exe"
        tmp = self.data_dir / "cloudflared.exe.part"
        try:
            self.data_dir.mkdir(parents=True, exist_ok=True)
            req = urllib.request.Request(CLOUDFLARED_WIN_URL, headers={"User-Agent": "LegionLink/1.3"})
            with urllib.request.urlopen(req, timeout=45) as resp, open(tmp, "wb") as out:
                shutil.copyfileobj(resp, out, length=128 * 1024)
            if tmp.stat().st_size < 1_000_000:
                tmp.unlink(missing_ok=True)
                return None
            tmp.replace(target)
            return target
        except Exception as exc:
            tmp.unlink(missing_ok=True)
            logger.warning("Failed to download cloudflared: %s", exc)
            return None

    def _set_state(
        self,
        status: str,
        url: Optional[str],
        error: Optional[str],
        provider: Optional[str] = None,
    ) -> None:
        notify = False
        with self._lock:
            old_url = self._public_url
            self._status = status
            self._error = error
            if provider is not None:
                self._provider = provider
            if not self.custom_remote_url:
                self._public_url = url
                notify = bool(self._public_url and old_url != self._public_url)
            effective_url = self.custom_remote_url or self._public_url
        if notify and self.on_url_change:
            try:
                self.on_url_change(effective_url)
            except Exception:
                pass

    def _kill_proc(self, proc: Optional[subprocess.Popen]) -> None:
        if proc is None:
            return
        try:
            proc.terminate()
            proc.wait(timeout=2.0)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass

    def _cleanup_stale_tunnels(self) -> None:
        if sys.platform != "win32":
            return
        try:
            import psutil

            cf_path = str((self.data_dir / "cloudflared.exe").resolve()).lower()
            for proc in psutil.process_iter(["pid", "name", "exe", "cmdline"]):
                try:
                    exe = (proc.info.get("exe") or "").lower()
                    cmd = " ".join(proc.info.get("cmdline") or []).lower()
                    if exe == cf_path:
                        proc.terminate()
                    elif "ssh.exe" in exe and "serveo.net" in cmd and f"127.0.0.1:{self.port}" in cmd:
                        proc.terminate()
                except Exception:
                    continue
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
        self._kill_proc(proc)
        self._set_state("stopped", None, None, "none")

    def _run_serveo_session(self) -> bool:
        """Run Serveo SSH reverse tunnel with persistent subdomain. Returns True if it connected & verified."""
        ssh_bin = self._find_ssh()
        if not ssh_bin:
            return False

        forward_spec = (
            f"{self.tunnel_subdomain}:80:127.0.0.1:{self.port}"
            if self.tunnel_subdomain
            else f"80:127.0.0.1:{self.port}"
        )
        cmd = [
            ssh_bin,
            "-T",
            "-o", "StrictHostKeyChecking=no",
            "-o", "UserKnownHostsFile=NUL" if sys.platform == "win32" else "UserKnownHostsFile=/dev/null",
            "-o", "ServerAliveInterval=25",
            "-o", "ServerAliveCountMax=3",
            "-o", "ConnectTimeout=8",
            "-o", "ExitOnForwardFailure=yes",
            "-R", forward_spec,
            "serveo.net",
        ]

        self._set_state("connecting", None, None, "serveo")
        try:
            proc = subprocess.Popen(
                cmd,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                bufsize=1,
                creationflags=CREATE_NO_WINDOW,
            )
        except Exception as exc:
            logger.warning("Failed to start Serveo SSH: %s", exc)
            return False

        with self._lock:
            self._proc = proc

        found_url: list[Optional[str]] = [None]
        url_ready = threading.Event()

        def _reader() -> None:
            if proc.stdout is None:
                return
            for line in proc.stdout:
                if self._stop_event.is_set():
                    break
                m = SERVEO_URL_RE.search(line)
                if m and not found_url[0]:
                    found_url[0] = m.group(0)
                    url_ready.set()

        reader_t = threading.Thread(target=_reader, daemon=True)
        reader_t.start()

        # Wait up to 9 seconds for Serveo to assign URL
        if not url_ready.wait(timeout=9.0) or not found_url[0]:
            self._kill_proc(proc)
            return False

        candidate_url = found_url[0]
        # Verify real end-to-end reachability through ISP DNS before showing Online!
        time.sleep(0.8)
        if not _verify_public_url(candidate_url, timeout=6.0):
            logger.warning("Serveo URL failed reachability probe: %s", candidate_url)
            self._kill_proc(proc)
            return False

        logger.info("Serveo permanent tunnel online: %s", candidate_url)
        self._set_state("online", candidate_url, None, "serveo")

        # Keep watching while Serveo stays alive
        while not self._stop_event.is_set() and proc.poll() is None:
            self._stop_event.wait(2.0)

        self._kill_proc(proc)
        with self._lock:
            if self._proc is proc:
                self._proc = None
        return True

    def _run_cloudflare_session(self) -> bool:
        """Fallback to Cloudflare Quick Tunnel (or Named Tunnel if token configured) with live probe."""
        binary = self._ensure_cloudflared()
        if not binary or self._stop_event.is_set():
            return False

        self._set_state("connecting", None, None, "cloudflare")
        if self.cloudflared_token:
            cmd = [str(binary), "tunnel", "--no-autoupdate", "run", "--token", self.cloudflared_token]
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
                stdin=subprocess.DEVNULL,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                bufsize=1,
                creationflags=CREATE_NO_WINDOW,
            )
        except Exception as exc:
            logger.warning("Failed to start cloudflared: %s", exc)
            return False

        with self._lock:
            self._proc = proc

        if self.cloudflared_token and self.custom_remote_url:
            self._set_state("online", self.custom_remote_url, None, "cloudflare")
            while not self._stop_event.is_set() and proc.poll() is None:
                self._stop_event.wait(2.0)
            self._kill_proc(proc)
            return True

        found_url: list[Optional[str]] = [None]
        url_ready = threading.Event()

        def _reader() -> None:
            if proc.stdout is None:
                return
            for line in proc.stdout:
                if self._stop_event.is_set():
                    break
                m = TRYCLOUDFLARE_RE.search(line)
                if m and not found_url[0]:
                    found_url[0] = m.group(0)
                    url_ready.set()

        threading.Thread(target=_reader, daemon=True).start()

        if not url_ready.wait(timeout=12.0) or not found_url[0]:
            self._kill_proc(proc)
            return False

        candidate_url = found_url[0]
        time.sleep(2.0)
        if not _verify_public_url(candidate_url, timeout=6.0):
            logger.warning("Cloudflare URL blocked/unreachable on this ISP: %s", candidate_url)
            self._kill_proc(proc)
            return False

        logger.info("Cloudflare tunnel online: %s", candidate_url)
        self._set_state("online", candidate_url, None, "cloudflare")

        while not self._stop_event.is_set() and proc.poll() is None:
            self._stop_event.wait(2.0)

        self._kill_proc(proc)
        with self._lock:
            if self._proc is proc:
                self._proc = None
        return True

    def _run_loop(self) -> None:
        self._cleanup_stale_tunnels()

        while not self._stop_event.is_set():
            # 1. Named Cloudflare tunnel if user explicitly provided a token
            if self.cloudflared_token:
                self._run_cloudflare_session()
                if self._stop_event.wait(5.0):
                    break
                continue

            # 2. Primary: Serveo permanent subdomain (works through trycloudflare.com ISP blocks!)
            ok = self._run_serveo_session()
            if self._stop_event.is_set():
                break

            # 3. Fallback: Verified Cloudflare Quick Tunnel if Serveo failed
            if not ok:
                cf_ok = self._run_cloudflare_session()
                if self._stop_event.is_set():
                    break
                if not cf_ok:
                    self._set_state(
                        "error",
                        None,
                        "Туннели недоступны — проверьте Интернет или используйте Tailscale",
                        "none",
                    )

            if self._stop_event.wait(5.0):
                break
