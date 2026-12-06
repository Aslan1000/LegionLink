"""Windows system controls: audio volume, media playback, lock, sleep, and timed shutdown."""

from __future__ import annotations

import ctypes
import subprocess
import sys
import time
from typing import Optional

CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0

# Win32 Virtual Key Codes
VK_VOLUME_MUTE = 0xAD
VK_VOLUME_DOWN = 0xAE
VK_VOLUME_UP = 0xAF
VK_MEDIA_NEXT_TRACK = 0xB0
VK_MEDIA_PREV_TRACK = 0xB1
VK_MEDIA_STOP = 0xB2
VK_MEDIA_PLAY_PAUSE = 0xB3
KEYEVENTF_KEYUP = 0x0002


def _send_vk(vk_code: int) -> bool:
    if sys.platform != "win32":
        return False
    try:
        user32 = ctypes.windll.user32
        user32.keybd_event(vk_code, 0, 0, 0)
        time.sleep(0.02)
        user32.keybd_event(vk_code, 0, KEYEVENTF_KEYUP, 0)
        return True
    except Exception:
        return False


class SystemController:
    """Manages Windows audio, media playback, power states, and timed shutdowns."""

    def __init__(self) -> None:
        self._shutdown_target_ts: Optional[float] = None
        self._last_known_volume: Optional[int] = None
        self._last_known_muted: Optional[bool] = None

    def _with_audio_endpoint(self, callback):
        """Access Windows Core Audio IAudioEndpointVolume via pycaw safely in any thread."""
        if sys.platform != "win32":
            return None
        try:
            import comtypes
            from ctypes import POINTER, cast
            from comtypes import CLSCTX_ALL
            from pycaw.pycaw import AudioUtilities, IAudioEndpointVolume

            comtypes.CoInitialize()
            try:
                devices = AudioUtilities.GetSpeakers()
                # Support both older pycaw (devices.Activate) and newer pycaw (devices.EndpointVolume)
                if hasattr(devices, "EndpointVolume"):
                    volume = devices.EndpointVolume
                else:
                    interface = devices.Activate(IAudioEndpointVolume._iid_, CLSCTX_ALL, None)
                    volume = cast(interface, POINTER(IAudioEndpointVolume))
                return callback(volume)
            finally:
                comtypes.CoUninitialize()
        except Exception:
            return None

    def get_audio_state(self) -> tuple[Optional[int], Optional[bool]]:
        """Return (volume_percent 0..100, is_muted)."""
        def _read(vol):
            level = int(round(float(vol.GetMasterVolumeLevelScalar()) * 100.0))
            muted = bool(vol.GetMute())
            return max(0, min(100, level)), muted

        result = self._with_audio_endpoint(_read)
        if result is not None:
            self._last_known_volume, self._last_known_muted = result
            return result
        return self._last_known_volume, self._last_known_muted

    def set_volume(self, percent: int) -> tuple[bool, str, Optional[int]]:
        clamped = max(0, min(100, int(percent)))

        def _write(vol):
            vol.SetMasterVolumeLevelScalar(clamped / 100.0, None)
            if clamped > 0 and vol.GetMute():
                vol.SetMute(0, None)
            return clamped

        res = self._with_audio_endpoint(_write)
        if res is not None:
            self._last_known_volume = res
            self._last_known_muted = False if res > 0 else self._last_known_muted
            return True, f"Громкость: {res}%", res
        return False, "Не удалось установить точную громкость (проверьте pycaw)", self._last_known_volume

    def volume_step(self, delta: int) -> tuple[bool, str, Optional[int]]:
        current, _ = self.get_audio_state()
        if current is not None:
            return self.set_volume(current + delta)

        # Fallback to Win32 media volume keys
        vk = VK_VOLUME_UP if delta >= 0 else VK_VOLUME_DOWN
        steps = max(1, abs(delta) // 2)
        for _ in range(min(steps, 10)):
            _send_vk(vk)
        return True, "Громкость изменена", None

    def toggle_mute(self) -> tuple[bool, str, Optional[bool]]:
        def _toggle(vol):
            new_mute = 0 if bool(vol.GetMute()) else 1
            vol.SetMute(new_mute, None)
            return bool(new_mute)

        res = self._with_audio_endpoint(_toggle)
        if res is not None:
            self._last_known_muted = res
            return True, ("Звук выключен" if res else "Звук включён"), res

        if _send_vk(VK_VOLUME_MUTE):
            return True, "Переключён режим без звука", None
        return False, "Не удалось переключить звук", None

    def media_control(self, action: str) -> tuple[bool, str]:
        mapping = {
            "play_pause": (VK_MEDIA_PLAY_PAUSE, "Воспроизведение / Пауза"),
            "next": (VK_MEDIA_NEXT_TRACK, "Следующий трек"),
            "prev": (VK_MEDIA_PREV_TRACK, "Предыдущий трек"),
            "stop": (VK_MEDIA_STOP, "Стоп"),
        }
        entry = mapping.get(action)
        if not entry:
            return False, f"Неизвестная медиа-команда: {action}"
        vk, label = entry
        ok = _send_vk(vk)
        return ok, (label if ok else "Ошибка отправки медиа-клавиши")

    def lock_screen(self) -> tuple[bool, str]:
        if sys.platform != "win32":
            return False, "Блокировка доступна только на Windows"
        try:
            ok = bool(ctypes.windll.user32.LockWorkStation())
            return ok, ("Экран заблокирован" if ok else "Не удалось заблокировать экран")
        except Exception as exc:
            return False, f"Ошибка блокировки: {exc}"

    def sleep_pc(self) -> tuple[bool, str]:
        if sys.platform != "win32":
            return False, "Спящий режим доступен только на Windows"
        try:
            # SetSuspendState(bHibernate=False, bForce=True, bWakeupEventsDisabled=False)
            ok = bool(ctypes.windll.powrprof.SetSuspendState(False, True, False))
            return ok, ("Ноутбук переводится в спящий режим" if ok else "Не удалось перевести в сон")
        except Exception as exc:
            return False, f"Ошибка перехода в сон: {exc}"

    def schedule_shutdown(self, delay_seconds: int) -> tuple[bool, str]:
        if sys.platform != "win32":
            return False, "Выключение доступно только на Windows"
        seconds = max(10, min(86400, int(delay_seconds)))
        try:
            # Cancel any previous timer first so the new timer takes effect cleanly
            subprocess.run(["shutdown", "/a"], capture_output=True, creationflags=CREATE_NO_WINDOW)
            proc = subprocess.run(
                ["shutdown", "/s", "/t", str(seconds)],
                capture_output=True,
                creationflags=CREATE_NO_WINDOW,
            )
            if proc.returncode == 0:
                self._shutdown_target_ts = time.time() + seconds
                mins = seconds // 60
                rem = seconds % 60
                human = f"{mins} мин" if rem == 0 and mins > 0 else f"{seconds} сек"
                return True, f"Выключение запланировано через {human}"
            return False, "Не удалось запланировать выключение"
        except Exception as exc:
            return False, f"Ошибка таймера выключения: {exc}"

    def cancel_shutdown(self) -> tuple[bool, str]:
        if sys.platform != "win32":
            return False, "Доступно только на Windows"
        try:
            proc = subprocess.run(
                ["shutdown", "/a"],
                capture_output=True,
                creationflags=CREATE_NO_WINDOW,
            )
            self._shutdown_target_ts = None
            if proc.returncode == 0:
                return True, "Таймер выключения отменён"
            return True, "Активный таймер выключения отсутствует"
        except Exception as exc:
            return False, f"Ошибка отмены выключения: {exc}"

    def get_shutdown_remaining_sec(self) -> Optional[int]:
        if self._shutdown_target_ts is None:
            return None
        rem = int(self._shutdown_target_ts - time.time())
        if rem <= 0:
            self._shutdown_target_ts = None
            return None
        return rem
