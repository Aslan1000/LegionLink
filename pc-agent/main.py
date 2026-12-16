"""LegionLink Windows PC Agent entry point.

Runs the FastAPI + WebSocket server in a background thread, opens the main
LegionLink Desktop Control Center window on manual launch (and brings an
already-running instance to the foreground), and stays alive in the system tray.
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
import threading
import time
import urllib.request

import uvicorn

from config import ConfigManager
from legion_control import LegionController
from macros import MacroManager
from server import LegionLinkServer
from system_control import SystemController
from telemetry import TelemetryCollector
from tray_ui import DashboardWindowController, TrayApplication, print_console_qr
from tunnel import CloudTunnelManager


def _setup_logging(verbose: bool = False) -> None:
    # PyInstaller --noconsole sets sys.stdout / sys.stderr to None, which breaks
    # uvicorn's default formatter (isatty() check) and print() calls.
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")

    level = logging.DEBUG if verbose else logging.INFO
    handlers: list[logging.Handler] = [logging.NullHandler()]
    try:
        if sys.stdout and sys.stdout.name != os.devnull:
            handlers = [logging.StreamHandler(sys.stdout)]
    except Exception:
        pass
    logging.basicConfig(
        level=level,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        handlers=handlers,
    )


def _wake_existing_instance(port: int) -> bool:
    """If LegionLink is already running on localhost:<port>, ask it to open its Dashboard window."""
    try:
        req = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/show-window",
            data=b"",
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=1.2) as resp:
            return resp.status == 200
    except Exception:
        return False


def main() -> None:
    parser = argparse.ArgumentParser(description="LegionLink Windows PC Agent")
    parser.add_argument("--minimized", action="store_true", help="Start minimized in system tray (used by Autostart)")
    parser.add_argument("--show-qr", action="store_true", help="Open main window immediately on launch")
    parser.add_argument("--no-tray", action="store_true", help="Run headless server without system tray icon")
    parser.add_argument("--port", type=int, default=None, help="Override HTTP/WebSocket port")
    parser.add_argument("--verbose", action="store_true", help="Enable debug logging")
    args = parser.parse_args()

    _setup_logging(verbose=args.verbose)
    logger = logging.getLogger("legionlink.main")

    config_manager = ConfigManager()
    if args.port:
        config_manager.config.port = args.port
        config_manager.save()

    # Single-instance guard: double-clicking LegionLink.exe while already running opens its window!
    if not args.no_tray and not args.minimized:
        if _wake_existing_instance(config_manager.config.port):
            return

    legion = LegionController(configured_llt_path=config_manager.config.llt_path)
    system = SystemController()
    macros = MacroManager(config_manager.macros_path)
    telemetry = TelemetryCollector(
        legion=legion,
        system=system,
        lhm_url=config_manager.config.lhm_url,
    )

    ll_server_holder: dict[str, LegionLinkServer] = {}

    def _on_tunnel_url(url: str | None) -> None:
        srv = ll_server_holder.get("srv")
        if srv and url:
            srv.add_event(f"Cloudflare туннель активен: {url}")

    tunnel = CloudTunnelManager(
        data_dir=config_manager.data_dir,
        port=config_manager.config.port,
        tunnel_subdomain=config_manager.config.tunnel_subdomain,
        custom_remote_url=config_manager.config.custom_remote_url,
        cloudflared_token=config_manager.config.cloudflared_token,
        on_url_change=_on_tunnel_url,
    )

    ll_server = LegionLinkServer(
        config_manager=config_manager,
        legion=legion,
        system=system,
        macros=macros,
        telemetry=telemetry,
        tunnel=tunnel,
    )
    ll_server_holder["srv"] = ll_server

    if config_manager.config.remote_access_enabled:
        tunnel.start()

    uv_config = uvicorn.Config(
        app=ll_server.app,
        host=config_manager.config.host,
        port=config_manager.config.port,
        log_config=None,
        log_level="warning" if not args.verbose else "info",
        access_log=False,
        ws="websockets",
    )
    uv_server = uvicorn.Server(uv_config)

    print_console_qr(config_manager)

    if args.no_tray:
        logger.info("Running in headless mode on port %d", config_manager.config.port)
        uv_server.run()
        return

    server_thread = threading.Thread(target=uv_server.run, name="LegionLink-HTTP", daemon=True)
    server_thread.start()

    tray_holder: dict[str, TrayApplication] = {}

    def _shutdown() -> None:
        tunnel.stop()
        uv_server.should_exit = True
        time.sleep(0.3)
        os._exit(0)

    dashboard = DashboardWindowController(
        config_manager=config_manager,
        tunnel=tunnel,
        server=ll_server,
        legion=legion,
        telemetry=telemetry,
        on_menu_refresh=lambda: tray_holder["tray"].update_menu() if "tray" in tray_holder else None,
        on_exit=_shutdown,
    )
    ll_server.on_show_window = dashboard.show

    # Always open the Desktop Control Center window on manual launch (unless --minimized from Autostart)
    if not args.minimized or args.show_qr:
        def _delayed_open() -> None:
            time.sleep(0.4)
            dashboard.show()

        threading.Thread(target=_delayed_open, daemon=True).start()

    tray = TrayApplication(
        config_manager=config_manager,
        dashboard=dashboard,
        tunnel=tunnel,
        on_exit=_shutdown,
    )
    tray_holder["tray"] = tray

    try:
        tray.run()
    except KeyboardInterrupt:
        _shutdown()


if __name__ == "__main__":
    main()
