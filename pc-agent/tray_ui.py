"""System tray icon (pystray) and Lenovo Legion dark-themed QR connection popup."""

from __future__ import annotations

import os
import sys
import threading
from typing import Callable, Optional

import qrcode
from PIL import Image, ImageDraw

from autostart import is_autostart_enabled, toggle_autostart
from config import APP_NAME, ConfigManager, get_bundle_dir, get_local_ip
from tunnel import CloudTunnelManager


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

    # Rounded dark obsidian tile with neon cyan border
    pad = 3
    draw.rounded_rectangle(
        [pad, pad, size - pad, size - pad],
        radius=14,
        fill=(11, 13, 18, 255),
        outline=(0, 212, 255, 255),
        width=3,
    )

    # Stylized Legion "L" vertical + horizontal bar
    draw.rectangle([18, 14, 27, 48], fill=(241, 245, 249, 255))
    draw.rectangle([18, 40, 47, 48], fill=(241, 245, 249, 255))

    # Signature Legion crimson accent dot/bar in top-right
    draw.polygon([(36, 15), (49, 15), (49, 24), (40, 24)], fill=(255, 42, 75, 255))
    return img


def generate_qr_pil_image(payload_text: str, box_size: int = 8) -> Image.Image:
    """Generate a high-contrast QR code PIL image."""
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
    """Print connection details and ASCII QR code to stdout when running in a terminal."""
    if sys.stdout is None:
        return
    try:
        cfg = config_manager.config
        ip = get_local_ip()
        payload = cfg.qr_string()

        print("\n" + "=" * 54)
        print(f"  {APP_NAME} PC Agent — Сервер запущен")
        print("=" * 54)
        print(f"  IP-адрес : {ip}")
        print(f"  Порт     : {cfg.port}")
        print(f"  PIN-код  : {cfg.token}")
        print(f"  WebSocket: ws://{ip}:{cfg.port}/ws")
        print("=" * 54)
        print("  Отсканируйте QR-код в приложении LegionLink на iPhone:\n")

        qr = qrcode.QRCode(border=2)
        qr.add_data(payload)
        qr.make(fit=True)
        qr.print_ascii(invert=True)
        print("=" * 54 + "\n", flush=True)
    except Exception:
        pass


class QRPopupController:
    """Thread-safe dark Tkinter popup displaying the QR code, Local IP, Cloud Internet URL, and 6-digit PIN."""

    def __init__(self, config_manager: ConfigManager, tunnel: Optional[CloudTunnelManager] = None) -> None:
        self.config_manager = config_manager
        self.tunnel = tunnel
        self._lock = threading.Lock()
        self._active = False

    def show(self) -> None:
        with self._lock:
            if self._active:
                return
            self._active = True
        thread = threading.Thread(target=self._run_window, name="LegionLink-QR", daemon=True)
        thread.start()

    def _run_window(self) -> None:
        try:
            import tkinter as tk
            from PIL import ImageTk

            root = tk.Tk()
            root.title(f"{APP_NAME} — Подключение iPhone")
            root.configure(bg="#0B0D12")
            root.resizable(False, False)
            root.attributes("-topmost", True)

            # Center window on screen
            win_w, win_h = 410, 625
            screen_w = root.winfo_screenwidth()
            screen_h = root.winfo_screenheight()
            x = max(0, (screen_w - win_w) // 2)
            y = max(0, (screen_h - win_h) // 2)
            root.geometry(f"{win_w}x{win_h}+{x}+{y}")

            # Header
            header = tk.Frame(root, bg="#0B0D12")
            header.pack(fill="x", padx=22, pady=(16, 6))

            tk.Label(
                header,
                text="LEGION",
                font=("Segoe UI", 16, "bold"),
                fg="#FFFFFF",
                bg="#0B0D12",
            ).pack(side="left")
            tk.Label(
                header,
                text="LINK",
                font=("Segoe UI", 16, "bold"),
                fg="#00D4FF",
                bg="#0B0D12",
            ).pack(side="left")
            tk.Label(
                header,
                text="● ONLINE",
                font=("Segoe UI", 9, "bold"),
                fg="#10B981",
                bg="#0B0D12",
            ).pack(side="right", pady=4)

            tk.Label(
                root,
                text="QR-код содержит локальный Wi-Fi и Интернет-адрес",
                font=("Segoe UI", 9),
                fg="#94A3B8",
                bg="#0B0D12",
            ).pack(pady=(0, 10))

            # QR container card
            qr_card = tk.Frame(root, bg="#FFFFFF", bd=0, highlightthickness=2, highlightbackground="#00D4FF")
            qr_card.pack(pady=4)

            qr_label = tk.Label(qr_card, bg="#FFFFFF")
            qr_label.pack(padx=10, pady=10)

            # Connection info card
            info_card = tk.Frame(root, bg="#131722", highlightthickness=1, highlightbackground="#232A3B")
            info_card.pack(fill="x", padx=22, pady=(12, 8))

            ip_var = tk.StringVar()
            remote_var = tk.StringVar()
            pin_var = tk.StringVar()
            status_var = tk.StringVar(value="")

            tk.Label(
                info_card,
                text="ЛОКАЛЬНАЯ СЕТЬ (WI-FI)",
                font=("Segoe UI", 8, "bold"),
                fg="#64748B",
                bg="#131722",
            ).pack(anchor="w", padx=14, pady=(8, 0))
            tk.Label(
                info_card,
                textvariable=ip_var,
                font=("Consolas", 11, "bold"),
                fg="#F8FAFC",
                bg="#131722",
            ).pack(anchor="w", padx=14, pady=(1, 6))

            tk.Label(
                info_card,
                text="УДАЛЁННЫЙ ДОСТУП (ИНТЕРНЕТ / 4G / 5G)",
                font=("Segoe UI", 8, "bold"),
                fg="#64748B",
                bg="#131722",
            ).pack(anchor="w", padx=14, pady=(0, 0))
            remote_lbl = tk.Label(
                info_card,
                textvariable=remote_var,
                font=("Consolas", 9, "bold"),
                fg="#10B981",
                bg="#131722",
                wraplength=340,
                justify="left",
            )
            remote_lbl.pack(anchor="w", padx=14, pady=(1, 6))

            tk.Label(
                info_card,
                text="PIN-ТОКЕН БЕЗОПАСНОСТИ",
                font=("Segoe UI", 8, "bold"),
                fg="#64748B",
                bg="#131722",
            ).pack(anchor="w", padx=14, pady=(0, 0))
            tk.Label(
                info_card,
                textvariable=pin_var,
                font=("Consolas", 18, "bold"),
                fg="#00D4FF",
                bg="#131722",
            ).pack(anchor="w", padx=14, pady=(0, 8))

            photo_holder: dict[str, object] = {}
            last_qr_text: list[str] = [""]

            def _get_remote_display() -> tuple[Optional[str], str, str]:
                if self.tunnel is None:
                    return None, "Выключен", "#64748B"
                url = self.tunnel.get_public_url()
                if url:
                    return url, url, "#10B981"
                st = self.tunnel.status
                if st == "downloading":
                    return None, "Загрузка cloudflared (~30 МБ)...", "#F59E0B"
                if st == "connecting":
                    return None, "Подключение к Cloudflare...", "#F59E0B"
                if st == "error":
                    return None, f"Ошибка: {self.tunnel.last_error or 'нет сети'}", "#FF2A4B"
                return None, "Выключен (включите в трее)", "#64748B"

            def refresh_view(force: bool = False) -> None:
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
                        (210, 210), Image.Resampling.NEAREST
                    )
                    tk_img = ImageTk.PhotoImage(pil_img)
                    photo_holder["img"] = tk_img
                    qr_label.configure(image=tk_img)

            def poll_tunnel() -> None:
                try:
                    refresh_view(force=False)
                    root.after(1500, poll_tunnel)
                except Exception:
                    pass

            def copy_info() -> None:
                cfg = self.config_manager.config
                ip = get_local_ip()
                r_url = self.tunnel.get_public_url() if self.tunnel else None
                txt = f"LAN: {ip}:{cfg.port} | PIN: {cfg.token}"
                if r_url:
                    txt += f" | Internet: {r_url}"
                root.clipboard_clear()
                root.clipboard_append(txt)
                status_var.set("Данные скопированы в буфер обмена")

            def regen_pin() -> None:
                self.config_manager.regenerate_token()
                refresh_view(force=True)
                status_var.set("Сгенерирован новый 6-значный PIN")

            # Action buttons
            btn_row = tk.Frame(root, bg="#0B0D12")
            btn_row.pack(fill="x", padx=22, pady=(4, 4))

            tk.Button(
                btn_row,
                text="Копировать",
                command=copy_info,
                font=("Segoe UI", 9, "bold"),
                bg="#181D2B",
                fg="#F8FAFC",
                activebackground="#232A3B",
                activeforeground="#FFFFFF",
                relief="flat",
                cursor="hand2",
                padx=14,
                pady=7,
            ).pack(side="left", expand=True, fill="x", padx=(0, 6))

            tk.Button(
                btn_row,
                text="Новый PIN",
                command=regen_pin,
                font=("Segoe UI", 9, "bold"),
                bg="#2A1219",
                fg="#FF2A4B",
                activebackground="#3D1722",
                activeforeground="#FF5A75",
                relief="flat",
                cursor="hand2",
                padx=14,
                pady=7,
            ).pack(side="left", expand=True, fill="x", padx=(6, 0))

            tk.Label(
                root,
                textvariable=status_var,
                font=("Segoe UI", 9),
                fg="#10B981",
                bg="#0B0D12",
            ).pack(pady=(2, 6))

            refresh_view(force=True)
            root.after(1500, poll_tunnel)
            root.mainloop()
        except Exception:
            pass
        finally:
            with self._lock:
                self._active = False


class TrayApplication:
    """Windows system tray integration via pystray."""

    def __init__(
        self,
        config_manager: ConfigManager,
        qr_popup: QRPopupController,
        tunnel: Optional[CloudTunnelManager],
        on_exit: Callable[[], None],
    ) -> None:
        self.config_manager = config_manager
        self.qr_popup = qr_popup
        self.tunnel = tunnel
        self.on_exit = on_exit
        self._icon = None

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

        def _on_show_qr(icon, item) -> None:
            self.qr_popup.show()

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
            pystray.MenuItem("Показать QR-код подключения", _on_show_qr, default=True),
            pystray.MenuItem(
                "Доступ через Интернет (Cloudflare)",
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
