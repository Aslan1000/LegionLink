"""AnyDesk-style low-latency screen capture and Win32 mouse/keyboard input for LegionLink."""

from __future__ import annotations

import base64
import ctypes
import ctypes.wintypes as wintypes
import io
import sys
import threading
import time
from typing import Any, Optional

from PIL import Image, ImageDraw

# Win32 SendInput constants
INPUT_MOUSE = 0
INPUT_KEYBOARD = 1
KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_UNICODE = 0x0004
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_RIGHTDOWN = 0x0008
MOUSEEVENTF_RIGHTUP = 0x0010
MOUSEEVENTF_MIDDLEDOWN = 0x0020
MOUSEEVENTF_MIDDLEUP = 0x0040
MOUSEEVENTF_WHEEL = 0x0800
MOUSEEVENTF_HWHEEL = 0x01000

VK_MAP: dict[str, int] = {
    "backspace": 0x08,
    "tab": 0x09,
    "enter": 0x0D,
    "return": 0x0D,
    "shift": 0x10,
    "ctrl": 0x11,
    "control": 0x11,
    "alt": 0x12,
    "escape": 0x1B,
    "esc": 0x1B,
    "space": 0x20,
    "pageup": 0x21,
    "pagedown": 0x22,
    "end": 0x23,
    "home": 0x24,
    "left": 0x25,
    "up": 0x26,
    "right": 0x27,
    "down": 0x28,
    "delete": 0x2E,
    "del": 0x2E,
    "win": 0x5B,
    "lwin": 0x5B,
    "f1": 0x70,
    "f2": 0x71,
    "f3": 0x72,
    "f4": 0x73,
    "f5": 0x74,
    "f11": 0x7A,
    "f12": 0x7B,
    "a": 0x41,
    "c": 0x43,
    "d": 0x44,
    "e": 0x45,
    "f": 0x46,
    "l": 0x4C,
    "r": 0x52,
    "s": 0x53,
    "t": 0x54,
    "v": 0x56,
    "w": 0x57,
    "x": 0x58,
    "y": 0x59,
    "z": 0x5A,
}


class _POINT(ctypes.Structure):
    _fields_ = [("x", wintypes.LONG), ("y", wintypes.LONG)]


class _MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG),
        ("dy", wintypes.LONG),
        ("mouseData", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.POINTER(ctypes.c_ulong)),
    ]


class _KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", wintypes.WORD),
        ("wScan", wintypes.WORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.POINTER(ctypes.c_ulong)),
    ]


class _HARDWAREINPUT(ctypes.Structure):
    _fields_ = [
        ("uMsg", wintypes.DWORD),
        ("wParamL", wintypes.WORD),
        ("wParamH", wintypes.WORD),
    ]


class _INPUT_UNION(ctypes.Union):
    _fields_ = [("mi", _MOUSEINPUT), ("ki", _KEYBDINPUT), ("hi", _HARDWAREINPUT)]


class _INPUT(ctypes.Structure):
    _fields_ = [("type", wintypes.DWORD), ("union", _INPUT_UNION)]


def _enable_dpi_awareness() -> None:
    """Ensure cursor coordinates match physical screen pixels on HiDPI Legion displays."""
    if sys.platform != "win32":
        return
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)  # PROCESS_PER_MONITOR_DPI_AWARE
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass


_enable_dpi_awareness()


def _get_cursor_pos() -> Optional[tuple[int, int]]:
    if sys.platform != "win32":
        return None
    pt = _POINT()
    if ctypes.windll.user32.GetCursorPos(ctypes.byref(pt)):
        return int(pt.x), int(pt.y)
    return None


def _send_inputs(inputs: list[_INPUT]) -> None:
    if sys.platform != "win32" or not inputs:
        return
    user32 = ctypes.windll.user32
    user32.SendInput.argtypes = [wintypes.UINT, ctypes.POINTER(_INPUT), ctypes.c_int]
    user32.SendInput.restype = wintypes.UINT
    arr = (_INPUT * len(inputs))(*inputs)
    user32.SendInput(len(inputs), arr, ctypes.sizeof(_INPUT))


def _send_single_vk(vk: int, hold_sec: float = 0.012) -> None:
    """Send one real virtual key with its hardware scan code (critical for Space/Enter/Tab)."""
    if sys.platform != "win32":
        return
    scan = ctypes.windll.user32.MapVirtualKeyW(vk, 0)
    down = _INPUT(type=INPUT_KEYBOARD)
    down.union.ki = _KEYBDINPUT(vk, scan, 0, 0, None)
    up = _INPUT(type=INPUT_KEYBOARD)
    up.union.ki = _KEYBDINPUT(vk, scan, KEYEVENTF_KEYUP, 0, None)
    _send_inputs([down])
    time.sleep(hold_sec)
    _send_inputs([up])
    time.sleep(0.016)


def _send_unicode_text(text: str) -> None:
    """Type arbitrary Russian/English/Unicode text reliably without scrambling spaces."""
    if sys.platform != "win32" or not text:
        return
    # Normalize CRLF and non-breaking spaces coming from iOS keyboard
    cleaned = text.replace("\r\n", "\n").replace("\r", "\n").replace("\u00A0", " ")
    for ch in cleaned:
        if ch == "\n":
            _send_single_vk(VK_MAP["enter"])
            continue
        if ch == "\t":
            _send_single_vk(VK_MAP["tab"])
            continue
        if ch == " ":
            # Always send real VK_SPACE with scan code + pacing so apps/IME never scramble words
            _send_single_vk(VK_MAP["space"], hold_sec=0.015)
            continue

        # Encode as UTF-16LE code units (supports Cyrillic, Latin, symbols, and emojis)
        utf16 = ch.encode("utf-16-le")
        for i in range(0, len(utf16), 2):
            unit = int.from_bytes(utf16[i : i + 2], "little")
            down = _INPUT(type=INPUT_KEYBOARD)
            down.union.ki = _KEYBDINPUT(0, unit, KEYEVENTF_UNICODE, 0, None)
            up = _INPUT(type=INPUT_KEYBOARD)
            up.union.ki = _KEYBDINPUT(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP, 0, None)
            _send_inputs([down])
            time.sleep(0.005)
            _send_inputs([up])
            time.sleep(0.014)


def _paste_unicode_text(text: str) -> bool:
    """Paste exact Unicode text via Windows clipboard + Ctrl+V (preserves previous clipboard)."""
    if sys.platform != "win32" or not text:
        return False
    cleaned = text.replace("\u00A0", " ")
    try:
        import win32clipboard
        import win32con

        prev_text: Optional[str] = None
        try:
            win32clipboard.OpenClipboard()
            try:
                if win32clipboard.IsClipboardFormatAvailable(win32con.CF_UNICODETEXT):
                    prev_text = win32clipboard.GetClipboardData(win32con.CF_UNICODETEXT)
            finally:
                win32clipboard.CloseClipboard()
        except Exception:
            pass

        win32clipboard.OpenClipboard()
        try:
            win32clipboard.EmptyClipboard()
            win32clipboard.SetClipboardData(win32con.CF_UNICODETEXT, cleaned)
        finally:
            win32clipboard.CloseClipboard()

        time.sleep(0.03)
        _send_vk_combo(["ctrl", "v"])
        time.sleep(0.09)

        if prev_text is not None:
            try:
                win32clipboard.OpenClipboard()
                try:
                    win32clipboard.EmptyClipboard()
                    win32clipboard.SetClipboardData(win32con.CF_UNICODETEXT, prev_text)
                finally:
                    win32clipboard.CloseClipboard()
            except Exception:
                pass
        return True
    except Exception:
        _send_unicode_text(cleaned)
        return True


def _send_vk_combo(keys: list[str]) -> bool:
    if sys.platform != "win32" or not keys:
        return False
    vks = [VK_MAP.get(k.strip().lower()) for k in keys]
    valid_vks = [vk for vk in vks if vk is not None]
    if not valid_vks:
        return False

    user32 = ctypes.windll.user32
    down_events: list[_INPUT] = []
    up_events: list[_INPUT] = []
    for vk in valid_vks:
        scan = user32.MapVirtualKeyW(vk, 0)
        inp_d = _INPUT(type=INPUT_KEYBOARD)
        inp_d.union.ki = _KEYBDINPUT(vk, scan, 0, 0, None)
        down_events.append(inp_d)
    for vk in reversed(valid_vks):
        scan = user32.MapVirtualKeyW(vk, 0)
        inp_u = _INPUT(type=INPUT_KEYBOARD)
        inp_u.union.ki = _KEYBDINPUT(vk, scan, KEYEVENTF_KEYUP, 0, None)
        up_events.append(inp_u)

    _send_inputs(down_events)
    time.sleep(0.025)
    _send_inputs(up_events)
    return True


class RemoteDesktopController:
    """Captures monitor frames as compact JPEG and injects low-latency remote input."""

    def __init__(self) -> None:
        self._last_monitor_rect: dict[str, int] = {"left": 0, "top": 0, "width": 1920, "height": 1080}
        self._tls = threading.local()

    def _attach_input_desktop(self) -> None:
        """Bind current worker thread to the active interactive Windows desktop (fixes BitBlt & input)."""
        if sys.platform != "win32":
            return
        try:
            user32 = ctypes.windll.user32
            hdesk = user32.OpenInputDesktop(0, False, 0x01FF)
            if hdesk:
                user32.SetThreadDesktop(hdesk)
                user32.CloseDesktop(hdesk)
        except Exception:
            pass

    def _get_mss(self):
        sct = getattr(self._tls, "sct", None)
        if sct is None:
            self._attach_input_desktop()
            import mss

            sct = mss.mss()
            self._tls.sct = sct
        return sct

    def list_monitors(self) -> list[dict[str, int]]:
        try:
            sct = self._get_mss()
            mons = sct.monitors[1:] if len(sct.monitors) > 1 else sct.monitors
            return [
                {
                    "index": idx + 1,
                    "left": int(m["left"]),
                    "top": int(m["top"]),
                    "width": int(m["width"]),
                    "height": int(m["height"]),
                }
                for idx, m in enumerate(mons)
            ]
        except Exception:
            if sys.platform == "win32":
                w = ctypes.windll.user32.GetSystemMetrics(0)
                h = ctypes.windll.user32.GetSystemMetrics(1)
                return [{"index": 1, "left": 0, "top": 0, "width": int(w), "height": int(h)}]
            return [{"index": 1, "left": 0, "top": 0, "width": 1920, "height": 1080}]

    def capture_jpeg_frame(
        self,
        monitor_index: int = 1,
        max_width: int = 860,
        quality: int = 52,
        draw_cursor: bool = True,
    ) -> Optional[dict[str, Any]]:
        """High-speed capture via persistent thread-local mss, cursor overlay, and fast JPEG encode."""
        max_width = max(360, min(1600, int(max_width)))
        quality = max(25, min(90, int(quality)))

        img: Optional[Image.Image] = None
        rect = {"left": 0, "top": 0, "width": 1920, "height": 1080}

        # 1. Fast path: persistent thread-local mss (avoids GDI context recreation per frame)
        try:
            sct = self._get_mss()
            idx = max(1, min(int(monitor_index), len(sct.monitors) - 1))
            mon = sct.monitors[idx]
            rect = {
                "left": int(mon["left"]),
                "top": int(mon["top"]),
                "width": int(mon["width"]),
                "height": int(mon["height"]),
            }
            raw = sct.grab(mon)
            img = Image.frombytes("RGB", raw.size, raw.bgra, "raw", "BGRX")
        except Exception:
            # Reset broken mss handle, re-attach to input desktop, and fallback to Pillow ImageGrab
            self._tls.sct = None
            self._attach_input_desktop()
            try:
                from PIL import ImageGrab

                grabbed = ImageGrab.grab()
                img = grabbed.convert("RGB")
                rect = {"left": 0, "top": 0, "width": img.width, "height": img.height}
            except Exception:
                return None

        if img is None:
            return None

        self._last_monitor_rect = rect
        src_w, src_h = img.width, img.height

        # Resize keeping aspect ratio (BILINEAR is fast in C and keeps text legible)
        if src_w > max_width:
            scale = max_width / float(src_w)
            out_w = max_width
            out_h = max(1, int(round(src_h * scale)))
            img = img.resize((out_w, out_h), Image.Resampling.BILINEAR)
        else:
            scale = 1.0
            out_w, out_h = src_w, src_h

        # Draw crisp Legion cyan cursor pointer onto frame so user sees live pointer position
        if draw_cursor:
            pos = _get_cursor_pos()
            if pos is not None:
                cx = (pos[0] - rect["left"]) * scale
                cy = (pos[1] - rect["top"]) * scale
                if 0 <= cx <= out_w and 0 <= cy <= out_h:
                    draw = ImageDraw.Draw(img)
                    pts = [
                        (cx, cy),
                        (cx, cy + 16),
                        (cx + 4, cy + 12),
                        (cx + 7, cy + 18),
                        (cx + 10, cy + 16),
                        (cx + 7, cy + 11),
                        (cx + 12, cy + 11),
                    ]
                    draw.polygon(pts, fill="#00D4FF", outline="#0B0D12")

        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=quality, subsampling="4:2:0", optimize=False)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")

        return {
            "width": out_w,
            "height": out_h,
            "src_width": src_w,
            "src_height": src_h,
            "monitor": monitor_index,
            "data": b64,
        }

    # --- Remote Input Handlers ---

    def _norm_to_screen(self, nx: float, ny: float) -> tuple[int, int]:
        nx = max(0.0, min(1.0, float(nx)))
        ny = max(0.0, min(1.0, float(ny)))
        r = self._last_monitor_rect
        x = int(round(r["left"] + nx * max(1, r["width"] - 1)))
        y = int(round(r["top"] + ny * max(1, r["height"] - 1)))
        return x, y

    def move_absolute(self, nx: float, ny: float) -> None:
        if sys.platform != "win32":
            return
        x, y = self._norm_to_screen(nx, ny)
        ctypes.windll.user32.SetCursorPos(x, y)

    def move_relative(self, dx: float, dy: float) -> None:
        if sys.platform != "win32":
            return
        pos = _get_cursor_pos()
        if pos is None:
            return
        r = self._last_monitor_rect
        nx = max(r["left"], min(r["left"] + r["width"] - 1, int(round(pos[0] + dx))))
        ny = max(r["top"], min(r["top"] + r["height"] - 1, int(round(pos[1] + dy))))
        ctypes.windll.user32.SetCursorPos(nx, ny)

    def mouse_button(
        self,
        action: str,
        button: str = "left",
        nx: Optional[float] = None,
        ny: Optional[float] = None,
        clicks: int = 1,
    ) -> None:
        if sys.platform != "win32":
            return
        if nx is not None and ny is not None:
            self.move_absolute(nx, ny)

        btn = button.lower()
        flags = {
            "left": (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
            "right": (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
            "middle": (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        }.get(btn, (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP))

        user32 = ctypes.windll.user32
        if action == "down":
            user32.mouse_event(flags[0], 0, 0, 0, 0)
        elif action == "up":
            user32.mouse_event(flags[1], 0, 0, 0, 0)
        else:
            count = max(1, min(3, int(clicks)))
            for i in range(count):
                user32.mouse_event(flags[0], 0, 0, 0, 0)
                time.sleep(0.015)
                user32.mouse_event(flags[1], 0, 0, 0, 0)
                if i < count - 1:
                    time.sleep(0.04)

    def mouse_scroll(self, dy: int = 0, dx: int = 0) -> None:
        if sys.platform != "win32":
            return
        user32 = ctypes.windll.user32
        if dy != 0:
            # Windows WHEEL_DELTA = 120 per notch
            user32.mouse_event(MOUSEEVENTF_WHEEL, 0, 0, int(dy) * 120, 0)
        if dx != 0:
            user32.mouse_event(MOUSEEVENTF_HWHEEL, 0, 0, int(dx) * 120, 0)

    def handle_input(self, msg: dict[str, Any]) -> None:
        """Process a single remote desktop input event from the mobile client with bounds checks."""
        if not getattr(self._tls, "input_attached", False):
            self._attach_input_desktop()
            self._tls.input_attached = True
        itype = str(msg.get("event", "")).lower()

        try:
            if itype == "move":
                if "x" in msg and "y" in msg:
                    self.move_absolute(float(msg["x"]), float(msg["y"]))
            elif itype == "move_rel":
                dx = max(-2000.0, min(2000.0, float(msg.get("dx", 0))))
                dy = max(-2000.0, min(2000.0, float(msg.get("dy", 0))))
                self.move_relative(dx, dy)
            elif itype == "click":
                self.mouse_button(
                    action="click",
                    button=str(msg.get("button", "left")),
                    nx=float(msg["x"]) if msg.get("x") is not None else None,
                    ny=float(msg["y"]) if msg.get("y") is not None else None,
                    clicks=max(1, min(3, int(msg.get("clicks", 1)))),
                )
            elif itype == "mouse_down":
                self.mouse_button(
                    action="down",
                    button=str(msg.get("button", "left")),
                    nx=float(msg["x"]) if msg.get("x") is not None else None,
                    ny=float(msg["y"]) if msg.get("y") is not None else None,
                )
            elif itype == "mouse_up":
                self.mouse_button(
                    action="up",
                    button=str(msg.get("button", "left")),
                    nx=float(msg["x"]) if msg.get("x") is not None else None,
                    ny=float(msg["y"]) if msg.get("y") is not None else None,
                )
            elif itype == "scroll":
                dy = max(-20, min(20, int(msg.get("dy", 0))))
                dx = max(-20, min(20, int(msg.get("dx", 0))))
                self.mouse_scroll(dy=dy, dx=dx)
            elif itype == "text":
                _send_unicode_text(str(msg.get("text", ""))[:500])
            elif itype == "paste_text":
                _paste_unicode_text(str(msg.get("text", ""))[:500])
            elif itype == "key":
                raw_keys = msg.get("keys")
                if isinstance(raw_keys, list):
                    _send_vk_combo([str(k) for k in raw_keys[:5]])
                elif isinstance(msg.get("key"), str):
                    _send_vk_combo([str(msg["key"])])
        except (TypeError, ValueError):
            return
