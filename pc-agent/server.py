"""FastAPI + WebSocket server for LegionLink with PIN/token authentication and rate limiting."""

from __future__ import annotations

import asyncio
import datetime
import hmac
import json
import logging
import socket
import threading
import time
from collections import defaultdict, deque
from typing import Any, Callable, Optional

from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse

from config import ConfigManager, get_local_ip
from legion_control import LegionController
from macros import MacroManager
from remote_desktop import RemoteDesktopController
from system_control import SystemController
from telemetry import TelemetryCollector
from tunnel import CloudTunnelManager
from watch_web import WATCH_HTML

logger = logging.getLogger("legionlink.server")


class AuthRateLimiter:
    """Simple per-IP brute-force protection for the 6-digit PIN."""

    def __init__(self, max_failures: int = 10, window_sec: float = 60.0) -> None:
        self.max_failures = max_failures
        self.window_sec = window_sec
        self._failures: dict[str, list[float]] = defaultdict(list)

    def is_blocked(self, client_ip: str) -> bool:
        now = time.monotonic()
        recent = [t for t in self._failures[client_ip] if (now - t) < self.window_sec]
        self._failures[client_ip] = recent
        return len(recent) >= self.max_failures

    def record_failure(self, client_ip: str) -> None:
        self._failures[client_ip].append(time.monotonic())

    def reset(self, client_ip: str) -> None:
        self._failures.pop(client_ip, None)


class LegionLinkServer:
    """Manages FastAPI routes, active WebSocket sessions, telemetry broadcasting, and command dispatch."""

    def __init__(
        self,
        config_manager: ConfigManager,
        legion: LegionController,
        system: SystemController,
        macros: MacroManager,
        telemetry: TelemetryCollector,
        tunnel: Optional[CloudTunnelManager] = None,
    ) -> None:
        self.config_manager = config_manager
        self.legion = legion
        self.system = system
        self.macros = macros
        self.telemetry = telemetry
        self.tunnel = tunnel
        self.remote_desktop = RemoteDesktopController()
        self.rate_limiter = AuthRateLimiter()
        self.on_show_window: Optional[Callable[[], None]] = None

        self.clients: set[WebSocket] = set()
        self._state_lock = threading.Lock()
        self._client_meta: dict[int, dict[str, Any]] = {}
        self._screen_sessions: dict[int, dict[str, Any]] = {}
        self._event_log: deque[str] = deque(maxlen=80)
        self._last_telemetry: Optional[dict[str, Any]] = None
        self._broadcast_task: Optional[asyncio.Task] = None
        self._stop_event = asyncio.Event()
        self.add_event("Сервер LegionLink инициализирован")

        self.app = FastAPI(title="LegionLink PC Agent", version="1.2.0", docs_url=None, redoc_url=None)
        self.app.add_middleware(
            CORSMiddleware,
            allow_origins=["*"],
            allow_credentials=True,
            allow_methods=["GET", "POST"],
            allow_headers=["*"],
        )
        self._register_routes()

    def _verify_token(self, provided: Optional[str]) -> bool:
        expected = self.config_manager.config.token
        if not provided or not expected:
            return False
        return hmac.compare_digest(str(provided).strip(), str(expected).strip())

    def add_event(self, text: str) -> None:
        ts = datetime.datetime.now().strftime("%H:%M:%S")
        with self._state_lock:
            self._event_log.append(f"[{ts}] {text}")

    def get_connected_clients_snapshot(self) -> list[dict[str, Any]]:
        with self._state_lock:
            screen_ips = {s["ip"] for s in self._screen_sessions.values()}
            items: list[dict[str, Any]] = []
            for meta in self._client_meta.values():
                items.append({
                    **meta,
                    "screen_active": meta["ip"] in screen_ips,
                })
            return items

    def get_screen_clients_count(self) -> int:
        with self._state_lock:
            return len(self._screen_sessions)

    def get_event_log(self) -> list[str]:
        with self._state_lock:
            return list(self._event_log)

    def get_latest_telemetry(self) -> Optional[dict[str, Any]]:
        with self._state_lock:
            return self._last_telemetry

    @staticmethod
    def _extract_client_info(websocket: WebSocket) -> tuple[str, str]:
        """Return (display_ip, transport_label ['Интернет (Cloudflare)' | 'Wi-Fi (LAN)'])."""
        headers = {k.lower(): v for k, v in websocket.headers.items()}
        cf_ip = headers.get("cf-connecting-ip")
        xff = headers.get("x-forwarded-for", "").split(",")[0].strip()
        peer_ip = websocket.client.host if websocket.client else "unknown"
        if cf_ip:
            return cf_ip, "Интернет (Cloudflare)"
        if xff and peer_ip in ("127.0.0.1", "::1"):
            return xff, "Интернет (Туннель)"
        return peer_ip, "Wi-Fi (LAN)"

    def _register_routes(self) -> None:
        @self.app.on_event("startup")
        async def _on_startup() -> None:
            self._stop_event.clear()
            self._broadcast_task = asyncio.create_task(self._telemetry_loop())

        @self.app.on_event("shutdown")
        async def _on_shutdown() -> None:
            self._stop_event.set()
            if self._broadcast_task:
                self._broadcast_task.cancel()
            for ws in list(self.clients):
                try:
                    await ws.close(code=1001, reason="Server shutting down")
                except Exception:
                    pass
            self.clients.clear()

        @self.app.get("/api/ping")
        async def api_ping() -> dict[str, Any]:
            return {
                "service": "LegionLink",
                "status": "ok",
                "host": self.config_manager.config.device_name or socket.gethostname(),
                "ip": get_local_ip(),
                "version": "1.2.0",
            }

        @self.app.get("/watch", response_class=HTMLResponse)
        async def watch_web_ui() -> HTMLResponse:
            """Compact zero-install OLED Apple Watch web interface."""
            return HTMLResponse(content=WATCH_HTML)

        @self.app.post("/api/show-window")
        async def api_show_window(request: Request) -> dict[str, Any]:
            # Strictly localhost-only so a second double-click brings up the existing dashboard
            host = request.client.host if request.client else ""
            if host not in ("127.0.0.1", "::1"):
                return {"ok": False}
            if self.on_show_window:
                self.on_show_window()
            return {"ok": True}

        @self.app.websocket("/ws")
        async def ws_endpoint(websocket: WebSocket) -> None:
            client_ip = websocket.client.host if websocket.client else "unknown"
            if self.rate_limiter.is_blocked(client_ip):
                await websocket.close(code=4029, reason="Too many failed PIN attempts. Wait 60s.")
                return

            await websocket.accept()

            # Authenticate via query param ?token=XXXXXX or first auth message
            query_token = websocket.query_params.get("token")
            authenticated = self._verify_token(query_token)

            if not authenticated:
                try:
                    raw = await asyncio.wait_for(websocket.receive_text(), timeout=8.0)
                    msg = json.loads(raw)
                    if msg.get("type") == "auth" and self._verify_token(msg.get("token")):
                        authenticated = True
                except Exception:
                    authenticated = False

            if not authenticated:
                self.rate_limiter.record_failure(client_ip)
                try:
                    await websocket.send_json({
                        "type": "error",
                        "code": "AUTH_FAILED",
                        "message": "Неверный 6-значный PIN-токен",
                    })
                except Exception:
                    pass
                await websocket.close(code=4001, reason="Unauthorized")
                return

            self.rate_limiter.reset(client_ip)
            disp_ip, transport_lbl = self._extract_client_info(websocket)
            ws_key = id(websocket)
            self.clients.add(websocket)
            with self._state_lock:
                self._client_meta[ws_key] = {
                    "ip": disp_ip,
                    "transport": transport_lbl,
                    "connected_at": datetime.datetime.now().strftime("%H:%M:%S"),
                    "last_action": "Подключён",
                }
            self.add_event(f"Подключился iPhone ({disp_ip} • {transport_lbl})")
            logger.info("Client connected from %s (%s) (total=%d)", disp_ip, transport_lbl, len(self.clients))

            try:
                # Send initial hello + macros + remote_url + immediate telemetry snapshot
                await websocket.send_json({
                    "type": "hello",
                    "version": "1.1.0",
                    "host": self.config_manager.config.device_name or socket.gethostname(),
                    "remote_url": self.tunnel.get_public_url() if self.tunnel else None,
                    "macros": self.macros.list_public_macros(),
                    "telemetry_interval_ms": int(self.config_manager.config.telemetry_interval * 1000),
                })

                initial_data = await asyncio.to_thread(self.telemetry.collect, True)
                if self.tunnel:
                    initial_data["system"]["remote_url"] = self.tunnel.get_public_url()
                await websocket.send_json({
                    "type": "telemetry",
                    "timestamp": time.time(),
                    "data": initial_data,
                })

                while True:
                    raw_text = await websocket.receive_text()
                    try:
                        payload = json.loads(raw_text)
                    except json.JSONDecodeError:
                        await websocket.send_json({
                            "type": "error",
                            "code": "INVALID_JSON",
                            "message": "Некорректный JSON-запрос",
                        })
                        continue

                    await self._handle_client_message(websocket, payload)

            except WebSocketDisconnect:
                pass
            except Exception as exc:
                logger.warning("WebSocket error for %s: %s", client_ip, exc)
            finally:
                self.clients.discard(websocket)
                with self._state_lock:
                    meta = self._client_meta.pop(ws_key, None)
                if meta:
                    self.add_event(f"Отключился клиент ({meta['ip']})")
                logger.info("Client disconnected: %s (total=%d)", client_ip, len(self.clients))

        @self.app.websocket("/ws/screen")
        async def ws_screen_endpoint(websocket: WebSocket) -> None:
            """Dedicated AnyDesk-style Remote Desktop screen stream & input channel."""
            client_ip = websocket.client.host if websocket.client else "unknown"
            if self.rate_limiter.is_blocked(client_ip):
                await websocket.close(code=4029, reason="Too many failed PIN attempts.")
                return

            await websocket.accept()
            query_token = websocket.query_params.get("token")
            if not self._verify_token(query_token):
                self.rate_limiter.record_failure(client_ip)
                await websocket.close(code=4001, reason="Unauthorized")
                return

            self.rate_limiter.reset(client_ip)
            scr_ip, scr_transport = self._extract_client_info(websocket)
            scr_key = id(websocket)
            with self._state_lock:
                self._screen_sessions[scr_key] = {
                    "ip": scr_ip,
                    "transport": scr_transport,
                    "started_at": datetime.datetime.now().strftime("%H:%M:%S"),
                }
            self.add_event(f"Открыт AnyDesk-экран ({scr_ip} • {scr_transport})")
            raw_mode = websocket.query_params.get("raw", "0") == "1"
            state: dict[str, Any] = {
                "fps": max(2, min(60, int(websocket.query_params.get("fps", "30")))),
                "quality": max(25, min(90, int(websocket.query_params.get("quality", "52")))),
                "width": max(360, min(1600, int(websocket.query_params.get("width", "860")))),
                "monitor": max(1, int(websocket.query_params.get("monitor", "1"))),
                "paused": False,
                "cursor": True,
            }
            # Pipelined 2-frame sliding credit window: keeps next frame in-flight while iPhone renders!
            in_flight = 0
            max_in_flight = 2
            credit_event = asyncio.Event()
            credit_event.set()
            closed_event = asyncio.Event()
            last_res: tuple[int, int] = (0, 0)

            # Dedicated single-thread executor so persistent thread-local mss stays pinned to 1 thread
            from concurrent.futures import ThreadPoolExecutor

            capture_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="LegionLink-Cap")
            loop = asyncio.get_running_loop()

            # Send available monitor list immediately
            monitors = await loop.run_in_executor(capture_pool, self.remote_desktop.list_monitors)
            await websocket.send_json({"type": "monitors", "monitors": monitors})

            async def _sender_loop() -> None:
                nonlocal in_flight, last_res
                while not closed_event.is_set() and not self._stop_event.is_set():
                    if state["paused"]:
                        await asyncio.sleep(0.1)
                        continue

                    t0 = time.monotonic()
                    if in_flight >= max_in_flight:
                        credit_event.clear()
                        try:
                            await asyncio.wait_for(credit_event.wait(), timeout=0.22)
                        except asyncio.TimeoutError:
                            # Recover gracefully if an ACK was dropped
                            in_flight = 0

                    frame = await loop.run_in_executor(
                        capture_pool,
                        self.remote_desktop.capture_jpeg_frame,
                        state["monitor"],
                        state["width"],
                        state["quality"],
                        state["cursor"],
                    )
                    if frame is not None:
                        try:
                            cur_res = (int(frame["src_width"]), int(frame["src_height"]))
                            if raw_mode:
                                if cur_res != last_res:
                                    last_res = cur_res
                                    await websocket.send_json({
                                        "type": "meta",
                                        "src_width": cur_res[0],
                                        "src_height": cur_res[1],
                                        "monitor": frame["monitor"],
                                    })
                                # Zero-JSON-overhead frame packet!
                                await websocket.send_text("F|" + frame["data"])
                            else:
                                await websocket.send_json({"type": "frame", **frame})
                            in_flight = min(max_in_flight, in_flight + 1)
                        except Exception:
                            closed_event.set()
                            break

                    elapsed = time.monotonic() - t0
                    min_interval = 1.0 / max(1, int(state["fps"]))
                    wait_rem = min_interval - elapsed
                    if wait_rem > 0:
                        await asyncio.sleep(wait_rem)

            async def _receiver_loop() -> None:
                nonlocal in_flight
                try:
                    while not closed_event.is_set():
                        raw = await websocket.receive_text()
                        if raw == "R":
                            in_flight = max(0, in_flight - 1)
                            credit_event.set()
                            continue
                        try:
                            msg = json.loads(raw)
                        except json.JSONDecodeError:
                            continue

                        mtype = msg.get("type")
                        if mtype == "ready":
                            in_flight = max(0, in_flight - 1)
                            credit_event.set()
                        elif mtype == "config":
                            if "fps" in msg:
                                state["fps"] = max(2, min(60, int(msg["fps"])))
                            if "quality" in msg:
                                state["quality"] = max(25, min(90, int(msg["quality"])))
                            if "width" in msg:
                                state["width"] = max(360, min(1600, int(msg["width"])))
                            if "monitor" in msg:
                                state["monitor"] = max(1, int(msg["monitor"]))
                            if "paused" in msg:
                                state["paused"] = bool(msg["paused"])
                            if "cursor" in msg:
                                state["cursor"] = bool(msg["cursor"])
                            in_flight = 0
                            credit_event.set()
                        elif mtype == "input":
                            if not self._verify_token(msg.get("token")):
                                continue
                            await asyncio.to_thread(self.remote_desktop.handle_input, msg)
                except WebSocketDisconnect:
                    pass
                except Exception:
                    pass
                finally:
                    closed_event.set()
                    credit_event.set()

            sender_task = asyncio.create_task(_sender_loop())
            receiver_task = asyncio.create_task(_receiver_loop())
            try:
                await asyncio.wait(
                    [sender_task, receiver_task],
                    return_when=asyncio.FIRST_COMPLETED,
                )
            finally:
                closed_event.set()
                sender_task.cancel()
                receiver_task.cancel()
                capture_pool.shutdown(wait=False)
                with self._state_lock:
                    self._screen_sessions.pop(scr_key, None)
                self.add_event(f"Закрыт AnyDesk-экран ({scr_ip})")

    async def _telemetry_loop(self) -> None:
        """Broadcast hardware telemetry every 1.5 seconds when at least one client is connected."""
        interval = max(0.5, float(self.config_manager.config.telemetry_interval))
        while not self._stop_event.is_set():
            try:
                if self.clients:
                    snapshot = await asyncio.to_thread(self.telemetry.collect, False)
                    if self.tunnel:
                        snapshot["system"]["remote_url"] = self.tunnel.get_public_url()
                    with self._state_lock:
                        self._last_telemetry = snapshot
                    message = {
                        "type": "telemetry",
                        "timestamp": time.time(),
                        "data": snapshot,
                    }
                    await self._broadcast(message)
            except asyncio.CancelledError:
                break
            except Exception as exc:
                logger.exception("Telemetry loop error: %s", exc)

            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=interval)
            except asyncio.TimeoutError:
                pass

    async def _broadcast(self, message: dict[str, Any]) -> None:
        stale: list[WebSocket] = []
        for ws in list(self.clients):
            try:
                await ws.send_json(message)
            except Exception:
                stale.append(ws)
        for ws in stale:
            self.clients.discard(ws)

    async def _handle_client_message(self, websocket: WebSocket, msg: dict[str, Any]) -> None:
        mtype = msg.get("type")

        if mtype == "ping":
            await websocket.send_json({"type": "pong", "ts": msg.get("ts")})
            return

        if mtype != "command":
            return

        cmd_id = msg.get("id", "")
        action = str(msg.get("action", "")).strip()
        params = msg.get("params") if isinstance(msg.get("params"), dict) else {}

        # Verify command-level PIN token as well (mandatory on every control command)
        cmd_token = msg.get("token")
        if not self._verify_token(cmd_token):
            await websocket.send_json({
                "type": "ack",
                "id": cmd_id,
                "action": action,
                "ok": False,
                "message": "Токен команды недействителен (PIN был изменён?)",
            })
            return

        ok, text, extra = await asyncio.to_thread(self._dispatch_command, action, params)
        if action not in ("refresh_telemetry", "get_macros", "list_installed_apps"):
            self.add_event(f"Команда: {text}")
            with self._state_lock:
                meta = self._client_meta.get(id(websocket))
                if meta:
                    meta["last_action"] = text[:44]
        await websocket.send_json({
            "type": "ack",
            "id": cmd_id,
            "action": action,
            "ok": ok,
            "message": text,
            "data": extra,
        })

        # Push immediate telemetry update after state-changing commands
        if ok and action in ("save_macro", "delete_macro") and isinstance(extra, dict) and "macros" in extra:
            await self._broadcast({"type": "macros_updated", "macros": extra["macros"]})
        elif ok and action in (
            "set_power_mode",
            "set_conservation_mode",
            "volume_set",
            "volume_up",
            "volume_down",
            "volume_mute",
            "system_shutdown",
            "system_shutdown_cancel",
            "refresh_telemetry",
        ):
            snapshot = await asyncio.to_thread(self.telemetry.collect, True)
            await self._broadcast({
                "type": "telemetry",
                "timestamp": time.time(),
                "data": snapshot,
            })

    def _dispatch_command(self, action: str, params: dict[str, Any]) -> tuple[bool, str, Any]:
        # --- Legion / Power Modes ---
        if action == "set_power_mode":
            mode = str(params.get("mode", "balanced"))
            ok, msg, source = self.legion.set_power_mode(mode)
            return ok, msg, {"mode": mode, "source": source}

        if action == "set_conservation_mode":
            enabled = bool(params.get("enabled", True))
            ok, msg = self.legion.set_conservation_mode(enabled)
            return ok, msg, {"enabled": enabled}

        # --- Audio & Media ---
        if action == "volume_set":
            level = int(params.get("level", 50))
            ok, msg, new_lvl = self.system.set_volume(level)
            return ok, msg, {"volume": new_lvl}

        if action == "volume_up":
            step = int(params.get("step", 5))
            ok, msg, new_lvl = self.system.volume_step(abs(step))
            return ok, msg, {"volume": new_lvl}

        if action == "volume_down":
            step = int(params.get("step", 5))
            ok, msg, new_lvl = self.system.volume_step(-abs(step))
            return ok, msg, {"volume": new_lvl}

        if action == "volume_mute":
            ok, msg, muted = self.system.toggle_mute()
            return ok, msg, {"muted": muted}

        if action == "media_play_pause":
            ok, msg = self.system.media_control("play_pause")
            return ok, msg, None

        if action == "media_next":
            ok, msg = self.system.media_control("next")
            return ok, msg, None

        if action == "media_prev":
            ok, msg = self.system.media_control("prev")
            return ok, msg, None

        # --- System Power ---
        if action == "system_lock":
            ok, msg = self.system.lock_screen()
            return ok, msg, None

        if action == "system_sleep":
            ok, msg = self.system.sleep_pc()
            return ok, msg, None

        if action == "system_shutdown":
            delay = int(params.get("delay_seconds", 1800))
            ok, msg = self.system.schedule_shutdown(delay)
            return ok, msg, {"delay_seconds": delay}

        if action == "system_shutdown_cancel":
            ok, msg = self.system.cancel_shutdown()
            return ok, msg, None

        # --- Macros ---
        if action == "run_macro":
            macro_id = str(params.get("id", ""))
            ok, msg = self.macros.execute(macro_id)
            return ok, msg, {"id": macro_id}

        if action == "get_macros":
            return True, "Список макросов обновлён", {"macros": self.macros.list_public_macros()}

        if action == "save_macro":
            ok, msg, updated = self.macros.save_macro(params)
            return ok, msg, {"macros": updated}

        if action == "delete_macro":
            macro_id = str(params.get("id", ""))
            ok, msg, updated = self.macros.delete_macro(macro_id)
            return ok, msg, {"macros": updated}

        if action == "list_installed_apps":
            force = bool(params.get("force", False))
            apps = self.macros.list_installed_apps(force=force)
            return True, f"Найдено приложений: {len(apps)}", {"apps": apps}

        if action == "refresh_telemetry":
            return True, "Телеметрия обновлена", None

        return False, f"Неизвестная команда: {action}", None
