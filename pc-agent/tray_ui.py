"""System tray icon (pystray) and full Lenovo Legion dark-themed Desktop Control Center window.

Includes:
- Live QR code (Local Wi-Fi + Cloudflare Internet URL) & 6-digit PIN manager
- Connected devices monitor (shows who is connected, Wi-Fi vs Internet, AnyDesk status)
- Built-in Cloudflare Speedtest (Ping, Download Mbps, Upload Mbps + AnyDesk streaming verdict)
- Live PC telemetry & quick Legion Quiet/Balanced/Performance controls
- Live event log & one-click toggles for Cloudflare Internet Access and Windows Autostart
"""

from __future__ import annotations

import os
import sys
import threading
import time
import urllib.request
from typing import TYPE_CHECKING, Callable, Optional

import qrcode
from PIL import Image, ImageDraw

from autostart import is_autostart_enabled, toggle_autostart
from config import APP_NAME, ConfigManager, get_bundle_dir, get_local_ip, is_frozen
from tunnel import CloudTunnelManager


def is_running_as_admin() -> bool:
    if sys.platform != "win32":
        return False
    try:
        import ctypes

        return bool(ctypes.windll.shell32.IsUserAnAdmin())
    except Exception:
        return False


def relaunch_as_admin() -> bool:
    """Request standard Windows UAC elevation via ShellExecuteW('runas')."""
    if sys.platform != "win32":
        return False
    try:
        import ctypes

        if is_frozen():
            exe = sys.executable
            params = ""
        else:
            exe = sys.executable
            main_py = str((get_bundle_dir() / "main.py").resolve())
            params = f'"{main_py}"'
        res = ctypes.windll.shell32.ShellExecuteW(None, "runas", exe, params, None, 1)
        return int(res) > 32
    except Exception:
        return False

if TYPE_CHECKING:
    from legion_control import LegionController
    from server import LegionLinkServer
    from telemetry import TelemetryCollector


def create_tray_icon_image(size: int = 64) -> Image.Image:
    """Load custom LegionLink avatar if bundled, otherwise render vector fallback."""
    avatar_path = get_bundle_dir() / "legionlink.png"
    if avatar_path.is_file():
        try:
            with Image.open(avatar_path) as raw:
                return raw.convert("RGBA").resize((size, size), Image.Resampling.LANCZOS)
        except Exception:
            pass

    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    pad = 3
    draw.rounded_rectangle(
        [pad, pad, size - pad, size - pad],
        radius=14,
        fill=(11, 13, 18, 255),
        outline=(0, 212, 255, 255),
        width=3,
    )
    draw.rectangle([18, 14, 27, 48], fill=(241, 245, 249, 255))
    draw.rectangle([18, 40, 47, 48], fill=(241, 245, 249, 255))
    draw.polygon([(36, 15), (49, 15), (49, 24), (40, 24)], fill=(255, 42, 75, 255))
    return img


def generate_qr_pil_image(payload_text: str, box_size: int = 7) -> Image.Image:
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=box_size,
        border=3,
    )
    qr.add_data(payload_text)
    qr.make(fit=True)
    return qr.make_image(fill_color="#0B0D12", back_color="#FFFFFF").convert("RGB")


def print_console_qr(config_manager: ConfigManager) -> None:
    if sys.stdout is None:
        return
    try:
        if getattr(sys.stdout, "name", "") == os.devnull:
            return
        cfg = config_manager.config
        ip = get_local_ip()
        print("\n" + "=" * 54)
        print(f"  {APP_NAME} PC Agent — Сервер запущен")
        print(f"  LAN: http://{ip}:{cfg.port} | PIN: {cfg.token}")
        print("=" * 54 + "\n", flush=True)
    except Exception:
        pass


def _run_cloudflare_speedtest(progress_cb: Callable[[str], None]) -> dict[str, object]:
    """Measure real Ping, Download Mbps, and Upload Mbps via Cloudflare Speedtest edge."""
    headers = {"User-Agent": "LegionLink-Speedtest/1.2"}

    # 1. Ping (median of 3 lightweight HEAD/GET requests)
    progress_cb("Замер пинга...")
    pings: list[float] = []
    for _ in range(3):
        t0 = time.perf_counter()
        req = urllib.request.Request("https://speed.cloudflare.com/__down?bytes=0", headers=headers)
        with urllib.request.urlopen(req, timeout=8) as resp:
            resp.read()
        pings.append((time.perf_counter() - t0) * 1000.0)
    ping_ms = round(sorted(pings)[len(pings) // 2], 1)

    # 2. Download (10 MB real stream)
    progress_cb("Тест скачивания (Download)...")
    dl_bytes = 10_000_000
    t0 = time.perf_counter()
    req = urllib.request.Request(f"https://speed.cloudflare.com/__down?bytes={dl_bytes}", headers=headers)
    total_read = 0
    with urllib.request.urlopen(req, timeout=20) as resp:
        while True:
            chunk = resp.read(256 * 1024)
            if not chunk:
                break
            total_read += len(chunk)
    dl_sec = max(0.05, time.perf_counter() - t0)
    dl_mbps = round((total_read * 8.0) / (dl_sec * 1_000_000.0), 1)

    # 3. Upload (4 MB real POST — critical for AnyDesk screen streaming!)
    progress_cb("Тест отдачи (Upload для AnyDesk)...")
    ul_payload = b"0" * 4_000_000
    t0 = time.perf_counter()
    req = urllib.request.Request(
        "https://speed.cloudflare.com/__up",
        data=ul_payload,
        method="POST",
        headers={**headers, "Content-Type": "application/octet-stream"},
    )
    with urllib.request.urlopen(req, timeout=25) as resp:
        resp.read()
    ul_sec = max(0.05, time.perf_counter() - t0)
    ul_mbps = round((len(ul_payload) * 8.0) / (ul_sec * 1_000_000.0), 1)

    if ul_mbps >= 25:
        verdict = "Отлично для AnyDesk HD / Турбо 45 FPS по Интернету"
    elif ul_mbps >= 10:
        verdict = "Хорошо для AnyDesk 30 FPS по Интернету"
    elif ul_mbps >= 4:
        verdict = "Подойдёт для AnyDesk (режим Турбо 640px)"
    else:
        verdict = "Низкая отдача — лучше управлять телеметрией и макросами"

    return {
        "ping_ms": ping_ms,
        "download_mbps": dl_mbps,
        "upload_mbps": ul_mbps,
        "verdict": verdict,
    }


class DashboardWindowController:
    """Thread-safe full-size dark Lenovo Legion Desktop Control Center window."""

    def __init__(
        self,
        config_manager: ConfigManager,
        tunnel: Optional[CloudTunnelManager] = None,
        server: Optional["LegionLinkServer"] = None,
        legion: Optional["LegionController"] = None,
        telemetry: Optional["TelemetryCollector"] = None,
        on_menu_refresh: Optional[Callable[[], None]] = None,
        on_exit: Optional[Callable[[], None]] = None,
    ) -> None:
        self.config_manager = config_manager
        self.tunnel = tunnel
        self.server = server
        self.legion = legion
        self.telemetry = telemetry
        self.on_menu_refresh = on_menu_refresh
        self.on_exit = on_exit

        self._lock = threading.Lock()
        self._active = False
        self._root = None

    def show(self) -> None:
        with self._lock:
            if self._active and self._root is not None:
                root = self._root
                try:
                    root.after(0, self._bring_to_front)
                    return
                except Exception:
                    self._active = False
                    self._root = None
            self._active = True

        thread = threading.Thread(target=self._run_window, name="LegionLink-Dashboard", daemon=True)
        thread.start()

    def _bring_to_front(self) -> None:
        root = self._root
        if root is None:
            return
        try:
            root.deiconify()
            root.state("normal")
            root.lift()
            if sys.platform == "win32":
                import ctypes

                hwnd = root.winfo_id()
                ctypes.windll.user32.ShowWindow(hwnd, 9)  # SW_RESTORE
                ctypes.windll.user32.SetForegroundWindow(hwnd)
            root.attributes("-topmost", True)
            root.after(250, lambda: root.attributes("-topmost", False))
            root.focus_force()
        except Exception:
            pass

    def _run_window(self) -> None:
        try:
            import tkinter as tk
            from PIL import ImageTk

            BG = "#0B0D12"
            CARD = "#131722"
            ELEV = "#181E2E"
            BORDER = "#232B3E"
            CYAN = "#00D4FF"
            RED = "#FF2A4B"
            GREEN = "#10B981"
            AMBER = "#F59E0B"
            TEXT = "#F8FAFC"
            MUTED = "#94A3B8"
            DIM = "#64748B"

            root = tk.Tk()
            self._root = root
            root.title(f"{APP_NAME} — Центр управления ПК")
            root.configure(bg=BG)
            root.minsize(840, 620)

            win_w, win_h = 880, 660
            screen_w = root.winfo_screenwidth()
            screen_h = root.winfo_screenheight()
            x = max(0, (screen_w - win_w) // 2)
            y = max(0, (screen_h - win_h) // 2)
            root.geometry(f"{win_w}x{win_h}+{x}+{y}")

            # Window icon (title bar + taskbar)
            try:
                ico_img = create_tray_icon_image(64)
                tk_icon = ImageTk.PhotoImage(ico_img)
                root.iconphoto(True, tk_icon)
                root._icon_ref = tk_icon  # type: ignore[attr-defined]
            except Exception:
                pass

            # Bring cleanly to front on open (without sticking permanently on top of games)
            root.lift()
            root.attributes("-topmost", True)
            root.after(300, lambda: root.attributes("-topmost", False))

            # --- TOP HEADER BAR ---
            header = tk.Frame(root, bg=CARD, height=58, highlightthickness=1, highlightbackground=BORDER)
            header.pack(fill="x", padx=14, pady=(12, 10))
            header.pack_propagate(False)

            brand_box = tk.Frame(header, bg=CARD)
            brand_box.pack(side="left", padx=16)
            tk.Label(brand_box, text="LEGION", font=("Segoe UI", 16, "bold"), fg=TEXT, bg=CARD).pack(side="left")
            tk.Label(brand_box, text="LINK", font=("Segoe UI", 16, "bold"), fg=CYAN, bg=CARD).pack(side="left")
            tk.Label(
                brand_box,
                text="  ● СЕРВЕР АКТИВЕН",
                font=("Segoe UI", 9, "bold"),
                fg=GREEN,
                bg=CARD,
            ).pack(side="left", padx=(10, 0))

            # Quick header toggle buttons
            hdr_btns = tk.Frame(header, bg=CARD)
            hdr_btns.pack(side="right", padx=12)

            admin_active = is_running_as_admin()

            def _elevate_now() -> None:
                if relaunch_as_admin():
                    if self.on_exit:
                        self.on_exit()
                    else:
                        os._exit(0)

            if admin_active:
                tk.Label(
                    hdr_btns,
                    text="🛡 АДМИН",
                    font=("Segoe UI", 9, "bold"),
                    fg=GREEN,
                    bg="#0F2A24",
                    padx=9,
                    pady=5,
                ).pack(side="left", padx=4)
            else:
                tk.Button(
                    hdr_btns,
                    text="🛡 От Админа",
                    command=_elevate_now,
                    font=("Segoe UI", 9, "bold"),
                    bg="#2A1219",
                    fg=RED,
                    activebackground="#3D1722",
                    relief="flat",
                    cursor="hand2",
                    padx=10,
                    pady=5,
                ).pack(side="left", padx=4)

            inet_btn_var = tk.StringVar()
            auto_btn_var = tk.StringVar()

            def _refresh_header_toggles() -> None:
                inet_on = bool(self.tunnel and self.tunnel.is_running())
                inet_btn_var.set("Интернет: ВКЛ" if inet_on else "Интернет: ВЫКЛ")
                inet_btn.configure(
                    bg="#0F2A24" if inet_on else ELEV,
                    fg=GREEN if inet_on else MUTED,
                )
                auto_on = is_autostart_enabled()
                auto_btn_var.set("Автозапуск: ВКЛ" if auto_on else "Автозапуск: ВЫКЛ")
                auto_btn.configure(
                    bg="#102536" if auto_on else ELEV,
                    fg=CYAN if auto_on else MUTED,
                )

            def _toggle_inet() -> None:
                if self.tunnel is None:
                    return
                if self.tunnel.is_running():
                    self.tunnel.stop()
                    self.config_manager.config.remote_access_enabled = False
                    if self.server:
                        self.server.add_event("Интернет-туннель выключен")
                else:
                    self.config_manager.config.remote_access_enabled = True
                    self.tunnel.start()
                    if self.server:
                        self.server.add_event("Запуск постоянного Интернет-туннеля (Serveo / резерв)...")
                self.config_manager.save()
                _refresh_header_toggles()
                if self.on_menu_refresh:
                    self.on_menu_refresh()

            def _toggle_auto() -> None:
                toggle_autostart()
                _refresh_header_toggles()
                if self.on_menu_refresh:
                    self.on_menu_refresh()

            def _open_macros() -> None:
                p = self.config_manager.macros_path
                if sys.platform == "win32" and p.exists():
                    try:
                        os.startfile(str(p))  # type: ignore[attr-defined]
                    except OSError:
                        pass

            inet_btn = tk.Button(
                hdr_btns,
                textvariable=inet_btn_var,
                command=_toggle_inet,
                font=("Segoe UI", 9, "bold"),
                bg=ELEV,
                fg=GREEN,
                activebackground=BORDER,
                relief="flat",
                cursor="hand2",
                padx=10,
                pady=5,
            )
            inet_btn.pack(side="left", padx=4)

            auto_btn = tk.Button(
                hdr_btns,
                textvariable=auto_btn_var,
                command=_toggle_auto,
                font=("Segoe UI", 9, "bold"),
                bg=ELEV,
                fg=CYAN,
                activebackground=BORDER,
                relief="flat",
                cursor="hand2",
                padx=10,
                pady=5,
            )
            auto_btn.pack(side="left", padx=4)

            tk.Button(
                hdr_btns,
                text="macros.json",
                command=_open_macros,
                font=("Segoe UI", 9, "bold"),
                bg=ELEV,
                fg=TEXT,
                activebackground=BORDER,
                relief="flat",
                cursor="hand2",
                padx=10,
                pady=5,
            ).pack(side="left", padx=4)

            # --- MAIN TWO-COLUMN BODY ---
            body = tk.Frame(root, bg=BG)
            body.pack(fill="both", expand=True, padx=14, pady=(0, 14))
            body.columnconfigure(0, weight=0, minsize=315)
            body.columnconfigure(1, weight=1)
            body.rowconfigure(0, weight=1)

            # ================= LEFT COLUMN: QR & CONNECTION =================
            left_col = tk.Frame(body, bg=CARD, highlightthickness=1, highlightbackground=BORDER)
            left_col.grid(row=0, column=0, sticky="nsew", padx=(0, 10))

            tk.Label(
                left_col,
                text="ПОДКЛЮЧЕНИЕ IPHONE",
                font=("Segoe UI", 10, "bold"),
                fg=CYAN,
                bg=CARD,
            ).pack(anchor="w", padx=16, pady=(14, 2))
            tk.Label(
                left_col,
                text="Один QR-код для Wi-Fi и Интернета (4G/5G)",
                font=("Segoe UI", 9),
                fg=MUTED,
                bg=CARD,
            ).pack(anchor="w", padx=16, pady=(0, 10))

            qr_frame = tk.Frame(left_col, bg="#FFFFFF", highlightthickness=2, highlightbackground=CYAN)
            qr_frame.pack(pady=4)
            qr_label = tk.Label(qr_frame, bg="#FFFFFF")
            qr_label.pack(padx=8, pady=8)

            ip_var = tk.StringVar()
            remote_var = tk.StringVar()
            pin_var = tk.StringVar()
            copy_status_var = tk.StringVar(value="")

            info_box = tk.Frame(left_col, bg=BG, highlightthickness=1, highlightbackground=BORDER)
            info_box.pack(fill="x", padx=14, pady=(12, 8))

            tk.Label(info_box, text="ЛОКАЛЬНАЯ СЕТЬ (WI-FI)", font=("Segoe UI", 8, "bold"), fg=DIM, bg=BG).pack(
                anchor="w", padx=12, pady=(8, 0)
            )
            tk.Label(info_box, textvariable=ip_var, font=("Consolas", 11, "bold"), fg=TEXT, bg=BG).pack(
                anchor="w", padx=12, pady=(1, 6)
            )

            tk.Label(info_box, text="ИНТЕРНЕТ (ПОСТОЯННЫЙ 4G/5G АДРЕС)", font=("Segoe UI", 8, "bold"), fg=DIM, bg=BG).pack(
                anchor="w", padx=12
            )
            remote_lbl = tk.Label(
                info_box,
                textvariable=remote_var,
                font=("Consolas", 9, "bold"),
                fg=GREEN,
                bg=BG,
                wraplength=265,
                justify="left",
            )
            remote_lbl.pack(anchor="w", padx=12, pady=(1, 6))

            tk.Label(info_box, text="PIN-ТОКЕН БЕЗОПАСНОСТИ", font=("Segoe UI", 8, "bold"), fg=DIM, bg=BG).pack(
                anchor="w", padx=12
            )
            tk.Label(info_box, textvariable=pin_var, font=("Consolas", 19, "bold"), fg=CYAN, bg=BG).pack(
                anchor="w", padx=12, pady=(0, 8)
            )

            qr_btn_row = tk.Frame(left_col, bg=CARD)
            qr_btn_row.pack(fill="x", padx=14, pady=(2, 4))

            photo_holder: dict[str, object] = {}
            last_qr_text: list[str] = [""]

            def _get_remote_display() -> tuple[Optional[str], str, str]:
                if self.tunnel is None:
                    return None, "Выключен", DIM
                url = self.tunnel.get_public_url()
                if url:
                    return url, url, GREEN
                st = self.tunnel.status
                if st == "downloading":
                    return None, "Загрузка резервного туннеля...", AMBER
                if st == "connecting":
                    return None, "Подключение к Serveo (4G/5G)...", AMBER
                if st == "error":
                    return None, f"Ошибка: {self.tunnel.last_error or 'нет сети'}", RED
                return None, "Выключен (включите сверху)", DIM

            def _refresh_qr(force: bool = False) -> None:
                cfg = self.config_manager.config
                ip = get_local_ip()
                r_url, r_text, r_color = _get_remote_display()
                ip_var.set(f"{ip}:{cfg.port}")
                remote_var.set(r_text)
                remote_lbl.configure(fg=r_color)
                pin_var.set(f"{cfg.token[:3]} {cfg.token[3:]}")

                qr_str = cfg.qr_string(r_url)
                if force or qr_str != last_qr_text[0]:
                    last_qr_text[0] = qr_str
                    pil_img = generate_qr_pil_image(qr_str, box_size=6).resize(
                        (212, 212), Image.Resampling.NEAREST
                    )
                    tk_img = ImageTk.PhotoImage(pil_img)
                    photo_holder["img"] = tk_img
                    qr_label.configure(image=tk_img)

            def _copy_all() -> None:
                cfg = self.config_manager.config
                ip = get_local_ip()
                r_url = self.tunnel.get_public_url() if self.tunnel else None
                txt = f"LAN: {ip}:{cfg.port} | PIN: {cfg.token}"
                if r_url:
                    txt += f" | Internet: {r_url}"
                root.clipboard_clear()
                root.clipboard_append(txt)
                copy_status_var.set("Скопировано в буфер обмена!")

            def _regen_pin() -> None:
                self.config_manager.regenerate_token()
                _refresh_qr(force=True)
                copy_status_var.set("Сгенерирован новый 6-значный PIN")
                if self.server:
                    self.server.add_event("PIN-токен безопасности обновлён")
                if self.on_menu_refresh:
                    self.on_menu_refresh()

            tk.Button(
                qr_btn_row,
                text="Копировать",
                command=_copy_all,
                font=("Segoe UI", 9, "bold"),
                bg=ELEV,
                fg=TEXT,
                activebackground=BORDER,
                relief="flat",
                cursor="hand2",
                pady=7,
            ).pack(side="left", expand=True, fill="x", padx=(0, 4))

            tk.Button(
                qr_btn_row,
                text="Новый PIN",
                command=_regen_pin,
                font=("Segoe UI", 9, "bold"),
                bg="#2A1219",
                fg=RED,
                activebackground="#3D1722",
                relief="flat",
                cursor="hand2",
                pady=7,
            ).pack(side="left", expand=True, fill="x", padx=(4, 0))

            tk.Label(left_col, textvariable=copy_status_var, font=("Segoe UI", 8), fg=GREEN, bg=CARD).pack(
                pady=(2, 8)
            )

            # ================= RIGHT COLUMN: CLIENTS + SPEEDTEST + TELEMETRY + LOG =================
            right_col = tk.Frame(body, bg=BG)
            right_col.grid(row=0, column=1, sticky="nsew")
            right_col.columnconfigure(0, weight=1)

            # --- CARD 1: CONNECTED DEVICES ---
            clients_card = tk.Frame(right_col, bg=CARD, highlightthickness=1, highlightbackground=BORDER)
            clients_card.pack(fill="x", pady=(0, 10))

            chdr = tk.Frame(clients_card, bg=CARD)
            chdr.pack(fill="x", padx=14, pady=(10, 6))
            tk.Label(chdr, text="ПОДКЛЮЧЁННЫЕ УСТРОЙСТВА", font=("Segoe UI", 9, "bold"), fg=CYAN, bg=CARD).pack(
                side="left"
            )
            clients_count_lbl = tk.Label(
                chdr, text="Ожидание iPhone...", font=("Segoe UI", 9, "bold"), fg=MUTED, bg=CARD
            )
            clients_count_lbl.pack(side="right")

            clients_body = tk.Frame(clients_card, bg=BG, highlightthickness=1, highlightbackground=BORDER)
            clients_body.pack(fill="x", padx=14, pady=(0, 12))
            clients_text_var = tk.StringVar(value="Нет активных подключений. Отсканируйте QR-код на iPhone.")
            clients_lbl = tk.Label(
                clients_body,
                textvariable=clients_text_var,
                font=("Consolas", 9),
                fg=MUTED,
                bg=BG,
                justify="left",
                anchor="w",
                padx=10,
                pady=8,
            )
            clients_lbl.pack(fill="x")

            # --- CARD 2: BUILT-IN SPEEDTEST ---
            speed_card = tk.Frame(right_col, bg=CARD, highlightthickness=1, highlightbackground=BORDER)
            speed_card.pack(fill="x", pady=(0, 10))

            shdr = tk.Frame(speed_card, bg=CARD)
            shdr.pack(fill="x", padx=14, pady=(10, 8))
            tk.Label(shdr, text="SPEEDTEST (КАНАЛ ДЛЯ ANYDESK / ИНТЕРНЕТА)", font=("Segoe UI", 9, "bold"), fg=CYAN, bg=CARD).pack(
                side="left"
            )

            speed_running = [False]
            ping_var = tk.StringVar(value="— ms")
            dl_var = tk.StringVar(value="— Мбит/с")
            ul_var = tk.StringVar(value="— Мбит/с")
            speed_status_var = tk.StringVar(value="Нажмите «Тест скорости», чтобы проверить канал для удалённого экрана")

            def _start_speedtest() -> None:
                if speed_running[0]:
                    return
                speed_running[0] = True
                speed_btn.configure(state="disabled", text="Тестирование...")
                ping_var.set("...")
                dl_var.set("...")
                ul_var.set("...")

                def _worker() -> None:
                    try:
                        res = _run_cloudflare_speedtest(
                            lambda msg: root.after(0, lambda m=msg: speed_status_var.set(m))
                        )
                        if self.server:
                            self.server.add_event(
                                f"Speedtest: Ping {res['ping_ms']}ms | DL {res['download_mbps']} | UL {res['upload_mbps']} Мбит/с"
                            )

                        def _done() -> None:
                            ping_var.set(f"{res['ping_ms']} ms")
                            dl_var.set(f"{res['download_mbps']} Мбит/с")
                            ul_var.set(f"{res['upload_mbps']} Мбит/с")
                            speed_status_var.set(str(res["verdict"]))
                            speed_btn.configure(state="normal", text="Тест скорости")
                            speed_running[0] = False

                        root.after(0, _done)
                    except Exception as exc:
                        def _fail() -> None:
                            speed_status_var.set(f"Ошибка Speedtest: {exc}")
                            speed_btn.configure(state="normal", text="Тест скорости")
                            speed_running[0] = False

                        root.after(0, _fail)

                threading.Thread(target=_worker, name="LegionLink-Speedtest", daemon=True).start()

            speed_btn = tk.Button(
                shdr,
                text="Тест скорости",
                command=_start_speedtest,
                font=("Segoe UI", 9, "bold"),
                bg=CYAN,
                fg=BG,
                activebackground="#38BDF8",
                relief="flat",
                cursor="hand2",
                padx=12,
                pady=4,
            )
            speed_btn.pack(side="right")

            metrics_row = tk.Frame(speed_card, bg=CARD)
            metrics_row.pack(fill="x", padx=14, pady=(0, 6))
            for idx, (title, var, color) in enumerate(
                [("PING", ping_var, AMBER), ("СКАЧИВАНИЕ (DL)", dl_var, CYAN), ("ОТДАЧА (UL)", ul_var, GREEN)]
            ):
                box = tk.Frame(metrics_row, bg=BG, highlightthickness=1, highlightbackground=BORDER)
                box.pack(side="left", expand=True, fill="x", padx=(0 if idx == 0 else 6, 0))
                tk.Label(box, text=title, font=("Segoe UI", 7, "bold"), fg=DIM, bg=BG).pack(pady=(6, 0))
                tk.Label(box, textvariable=var, font=("Consolas", 13, "bold"), fg=color, bg=BG).pack(pady=(2, 6))

            tk.Label(
                speed_card,
                textvariable=speed_status_var,
                font=("Segoe UI", 8),
                fg=MUTED,
                bg=CARD,
                anchor="w",
            ).pack(fill="x", padx=14, pady=(0, 10))

            # --- CARD 3: LIVE PC TELEMETRY & QUICK LEGION MODES ---
            tel_card = tk.Frame(right_col, bg=CARD, highlightthickness=1, highlightbackground=BORDER)
            tel_card.pack(fill="x", pady=(0, 10))

            thdr = tk.Frame(tel_card, bg=CARD)
            thdr.pack(fill="x", padx=14, pady=(10, 6))
            tk.Label(thdr, text="СОСТОЯНИЕ НОУТБУКА И РЕЖИМ LEGION", font=("Segoe UI", 9, "bold"), fg=CYAN, bg=CARD).pack(
                side="left"
            )
            llt_badge_var = tk.StringVar(value="")
            tk.Label(thdr, textvariable=llt_badge_var, font=("Segoe UI", 8, "bold"), fg=GREEN, bg=CARD).pack(
                side="right"
            )

            tel_line_var = tk.StringVar(value="Сбор телеметрии...")
            tk.Label(
                tel_card,
                textvariable=tel_line_var,
                font=("Consolas", 9, "bold"),
                fg=TEXT,
                bg=BG,
                anchor="w",
                padx=10,
                pady=7,
            ).pack(fill="x", padx=14, pady=(0, 8))

            mode_row = tk.Frame(tel_card, bg=CARD)
            mode_row.pack(fill="x", padx=14, pady=(0, 12))

            def _set_mode(mode_key: str) -> None:
                if self.legion is None:
                    return

                def _run() -> None:
                    ok, msg, _ = self.legion.set_power_mode(mode_key)
                    if self.server:
                        self.server.add_event(msg)

                threading.Thread(target=_run, daemon=True).start()

            for label_txt, mkey, fg_c in [
                ("Quiet (Тихий)", "quiet", CYAN),
                ("Balanced (Баланс)", "balanced", "#3B82F6"),
                ("Performance (Турбо)", "performance", RED),
            ]:
                tk.Button(
                    mode_row,
                    text=label_txt,
                    command=lambda k=mkey: _set_mode(k),
                    font=("Segoe UI", 9, "bold"),
                    bg=ELEV,
                    fg=fg_c,
                    activebackground=BORDER,
                    relief="flat",
                    cursor="hand2",
                    pady=6,
                ).pack(side="left", expand=True, fill="x", padx=3)

            # --- CARD 4: LIVE ACTIVITY LOG ---
            log_card = tk.Frame(right_col, bg=CARD, highlightthickness=1, highlightbackground=BORDER)
            log_card.pack(fill="both", expand=True)

            tk.Label(log_card, text="ЖУРНАЛ СОБЫТИЙ", font=("Segoe UI", 9, "bold"), fg=CYAN, bg=CARD).pack(
                anchor="w", padx=14, pady=(8, 4)
            )
            log_box = tk.Text(
                log_card,
                height=6,
                bg=BG,
                fg=MUTED,
                font=("Consolas", 8),
                relief="flat",
                borderwidth=0,
                padx=10,
                pady=6,
                state="disabled",
            )
            log_box.pack(fill="both", expand=True, padx=14, pady=(0, 10))

            # --- PERIODIC LIVE REFRESH ---
            last_log_snapshot: list[str] = []
            tel_tick = [0]

            def _poll_all() -> None:
                try:
                    _refresh_header_toggles()
                    _refresh_qr(force=False)

                    # 1. Connected clients
                    if self.server:
                        clients = self.server.get_connected_clients_snapshot()
                        scr_cnt = self.server.get_screen_clients_count()
                        if clients:
                            scr_txt = f" · AnyDesk: {scr_cnt}" if scr_cnt > 0 else ""
                            clients_count_lbl.configure(text=f"● Подключено: {len(clients)}{scr_txt}", fg=GREEN)
                            lines = []
                            for c in clients:
                                tag = " [AnyDesk]" if c.get("screen_active") else ""
                                lines.append(
                                    f"● {c['ip']}  ({c['transport']}){tag}  с {c['connected_at']} — {c.get('last_action', '')}"
                                )
                            clients_text_var.set("\n".join(lines))
                            clients_lbl.configure(fg=TEXT)
                        else:
                            clients_count_lbl.configure(text="Ожидание iPhone...", fg=MUTED)
                            clients_text_var.set("Нет активных подключений. Отсканируйте QR-код на iPhone.")
                            clients_lbl.configure(fg=MUTED)

                        # 2. Event log
                        events = self.server.get_event_log()
                        if events != last_log_snapshot:
                            last_log_snapshot[:] = events
                            log_box.configure(state="normal")
                            log_box.delete("1.0", "end")
                            log_box.insert("end", "\n".join(events[-25:]))
                            log_box.see("end")
                            log_box.configure(state="disabled")

                    # 3. Telemetry summary (every 3s when no phone connected, or live cached)
                    tel_tick[0] += 1
                    snap = self.server.get_latest_telemetry() if self.server else None
                    if snap is None and self.telemetry is not None and (tel_tick[0] % 2 == 1):
                        def _fetch_tel() -> None:
                            try:
                                s = self.telemetry.collect(False)
                                root.after(0, lambda d=s: _apply_tel(d))
                            except Exception:
                                pass
                        threading.Thread(target=_fetch_tel, daemon=True).start()
                    elif snap is not None:
                        _apply_tel(snap)

                    root.after(1500, _poll_all)
                except Exception:
                    pass

            def _apply_tel(d: dict) -> None:
                try:
                    cpu = d.get("cpu", {})
                    gpu = d.get("gpu", {})
                    ram = d.get("ram", {})
                    batt = d.get("battery", {})
                    disp = d.get("display", {})
                    pwr = d.get("power", {})

                    cpu_t = f"{cpu['temperature_c']:.0f}°C" if cpu.get("temperature_c") is not None else "—"
                    gpu_t = f"{gpu['temperature_c']:.0f}°C" if gpu.get("temperature_c") is not None else "—"
                    hz = f"{disp['refresh_rate_hz']}Гц" if disp.get("refresh_rate_hz") else "—"
                    tel_line_var.set(
                        f"CPU {cpu.get('usage_percent', 0):.0f}% ({cpu_t})  |  "
                        f"GPU {gpu.get('usage_percent', 0):.0f}% ({gpu_t})  |  "
                        f"ОЗУ {ram.get('used_gb', 0):.1f}/{ram.get('total_gb', 0):.0f} ГБ  |  "
                        f"АКБ {batt.get('percent', 0)}%  |  {hz}"
                    )
                    src = "LLT CLI" if pwr.get("llt_available") else "Windows powercfg"
                    mode = str(pwr.get("power_mode", "balanced")).upper()
                    llt_badge_var.set(f"{mode} · {src}")
                except Exception:
                    pass

            def _on_close() -> None:
                # Close hides window; server stays running in Windows system tray
                root.destroy()

            root.protocol("WM_DELETE_WINDOW", _on_close)

            _refresh_header_toggles()
            _refresh_qr(force=True)
            _poll_all()
            root.mainloop()
        except Exception as exc:
            try:
                log_path = self.config_manager.data_dir / "ui_error.log"
                log_path.write_text(f"{time.ctime()}: {exc!r}\n", encoding="utf-8")
            except Exception:
                pass
        finally:
            with self._lock:
                self._active = False
                self._root = None


# Backwards-compatible alias
QRPopupController = DashboardWindowController


class TrayApplication:
    """Windows system tray integration via pystray."""

    def __init__(
        self,
        config_manager: ConfigManager,
        dashboard: DashboardWindowController,
        tunnel: Optional[CloudTunnelManager],
        on_exit: Callable[[], None],
    ) -> None:
        self.config_manager = config_manager
        self.dashboard = dashboard
        self.tunnel = tunnel
        self.on_exit = on_exit
        self._icon = None

    def update_menu(self) -> None:
        if self._icon is not None:
            try:
                self._icon.update_menu()
            except Exception:
                pass

    def _open_macros_file(self) -> None:
        path = self.config_manager.macros_path
        if sys.platform == "win32" and path.exists():
            try:
                os.startfile(str(path))  # type: ignore[attr-defined]
            except OSError:
                pass

    def run(self) -> None:
        import pystray

        def _status_text(_item) -> str:
            return f"{APP_NAME} • {get_local_ip()}:{self.config_manager.config.port}"

        def _pin_text(_item) -> str:
            return f"PIN-код: {self.config_manager.config.token}"

        def _tunnel_status_text(_item) -> str:
            if self.tunnel is None:
                return "Интернет: выкл"
            url = self.tunnel.get_public_url()
            if url:
                short = url.replace("https://", "")
                return f"🌐 {short}"
            if self.tunnel.status == "downloading":
                return "🌐 Загрузка cloudflared..."
            if self.tunnel.status == "connecting":
                return "🌐 Подключение туннеля..."
            return "🌐 Интернет: выкл"

        def _on_show_window(icon, item) -> None:
            self.dashboard.show()

        def _on_toggle_remote(icon, item) -> None:
            if self.tunnel is None:
                return
            if self.tunnel.is_running():
                self.tunnel.stop()
                self.config_manager.config.remote_access_enabled = False
            else:
                self.config_manager.config.remote_access_enabled = True
                self.tunnel.start()
            self.config_manager.save()
            icon.update_menu()

        def _on_open_macros(icon, item) -> None:
            self._open_macros_file()

        def _on_toggle_autostart(icon, item) -> None:
            toggle_autostart()
            icon.update_menu()

        def _on_quit(icon, item) -> None:
            icon.stop()
            self.on_exit()

        menu = pystray.Menu(
            pystray.MenuItem(_status_text, lambda *_: None, enabled=False),
            pystray.MenuItem(_pin_text, lambda *_: None, enabled=False),
            pystray.MenuItem(_tunnel_status_text, lambda *_: None, enabled=False),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Открыть LegionLink (QR / Speedtest)", _on_show_window, default=True),
            pystray.MenuItem(
                "Доступ через Интернет (4G/5G)",
                _on_toggle_remote,
                checked=lambda _item: bool(self.tunnel and self.tunnel.is_running()),
            ),
            pystray.MenuItem("Открыть macros.json", _on_open_macros),
            pystray.MenuItem(
                "Автозапуск",
                _on_toggle_autostart,
                checked=lambda _item: is_autostart_enabled(),
            ),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Выход", _on_quit),
        )

        self._icon = pystray.Icon(
            name=APP_NAME,
            icon=create_tray_icon_image(64),
            title=f"{APP_NAME} — Сервер телеметрии и управления",
            menu=menu,
        )
        self._icon.run()

    def stop(self) -> None:
        if self._icon is not None:
            try:
                self._icon.stop()
            except Exception:
                pass
