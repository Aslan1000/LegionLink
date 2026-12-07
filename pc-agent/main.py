"""LegionLink Windows PC Agent entry point.

Runs the FastAPI + WebSocket server in a background thread and hosts the
Windows system tray icon (pystray) on the main thread.
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
import threading
import time

import uvicorn

from config import ConfigManager
from legion_control import LegionController
from macros import MacroManager
from server import LegionLinkServer
from system_control import SystemController
from telemetry import TelemetryCollector
from tray_ui import QRPopupController, TrayApplication, print_console_qr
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


def main() -> None:
    parser = argparse.ArgumentParser(description="LegionLink Windows PC Agent")
    parser.add_argument("--minimized", action="store_true", help="Start minimized in system tray without QR popup")
    parser.add_argument("--show-qr", action="store_true", help="Always show QR connection window on launch")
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

    legion = LegionController(configured_llt_path=config_manager.config.llt_path)
    system = SystemController()
    macros = MacroManager(config_manager.macros_path)
    telemetry = TelemetryCollector(
        legion=legion,
        system=system,
        lhm_url=config_manager.config.lhm_url,
    )

    tunnel = CloudTunnelManager(
        data_dir=config_manager.data_dir,
        port=config_manager.config.port,
        custom_remote_url=config_manager.config.custom_remote_url,
        cloudflared_token=config_manager.config.cloudflared_token,
    )
    if config_manager.config.remote_access_enabled:
        tunnel.start()

    ll_server = LegionLinkServer(
        config_manager=config_manager,
        legion=legion,
        system=system,
        macros=macros,
        telemetry=telemetry,
        tunnel=tunnel,
    )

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

    # Print ASCII QR to terminal if running interactively
    print_console_qr(config_manager)

    if args.no_tray:
        logger.info("Running in headless mode on port %d", config_manager.config.port)
        uv_server.run()
        return

    server_thread = threading.Thread(target=uv_server.run, name="LegionLink-HTTP", daemon=True)
    server_thread.start()

    qr_popup = QRPopupController(config_manager, tunnel=tunnel)

    # Automatically open QR window on first launch or if requested via --show-qr
    if (config_manager.is_first_launch or args.show_qr) and not args.minimized:
        def _delayed_qr() -> None:
            time.sleep(0.7)
            qr_popup.show()

        threading.Thread(target=_delayed_qr, daemon=True).start()

    def _shutdown() -> None:
        tunnel.stop()
        uv_server.should_exit = True
        # Give uvicorn a brief moment to close sockets cleanly
        time.sleep(0.3)
        os._exit(0)

    tray = TrayApplication(
        config_manager=config_manager,
        qr_popup=qr_popup,
        tunnel=tunnel,
        on_exit=_shutdown,
    )

    try:
        tray.run()
    except KeyboardInterrupt:
        _shutdown()


if __name__ == "__main__":
    main()
