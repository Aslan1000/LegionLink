import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';

import {
  ConnectionStatus,
  MacroItem,
  PCProfile,
  TelemetrySnapshot,
  ToastMessage,
} from '../types';

const STORAGE_KEY_PROFILE = '@legionlink:last_profile_v1';

const DEFAULT_MACROS: MacroItem[] = [
  { id: 'roblox_studio', label: 'Roblox Studio', subtitle: 'Запуск IDE', icon: 'cube-outline', color: '#00D4FF', type: 'app' },
  { id: 'blender', label: 'Blender', subtitle: '3D-редактор', icon: 'layers-outline', color: '#FF7A00', type: 'app' },
  { id: 'discord', label: 'Discord', subtitle: 'Голос и чат', icon: 'headset-outline', color: '#5865F2', type: 'app' },
  { id: 'screenshot_save', label: 'Скриншот', subtitle: 'В Pictures', icon: 'camera-outline', color: '#10B981', type: 'screenshot' },
  { id: 'snip_tool', label: 'Ножницы', subtitle: 'Win+Shift+S', icon: 'crop-outline', color: '#38BDF8', type: 'hotkey' },
  { id: 'task_manager', label: 'Диспетчер', subtitle: 'Ctrl+Shift+Esc', icon: 'pulse-outline', color: '#FF2A4B', type: 'hotkey' },
  { id: 'show_desktop', label: 'Рабочий стол', subtitle: 'Win+D', icon: 'desktop-outline', color: '#8B5CF6', type: 'hotkey' },
  { id: 'alt_tab', label: 'Окна', subtitle: 'Alt+Tab', icon: 'browsers-outline', color: '#3B82F6', type: 'hotkey' },
  { id: 'copy', label: 'Копировать', subtitle: 'Ctrl+C', icon: 'copy-outline', color: '#06B6D4', type: 'hotkey' },
  { id: 'paste', label: 'Вставить', subtitle: 'Ctrl+V', icon: 'clipboard-outline', color: '#14B8A6', type: 'hotkey' },
  { id: 'undo', label: 'Отмена', subtitle: 'Ctrl+Z', icon: 'arrow-undo-outline', color: '#F59E0B', type: 'hotkey' },
  { id: 'explorer', label: 'Проводник', subtitle: 'Win+E', icon: 'folder-open-outline', color: '#EC4899', type: 'hotkey' },
];

interface LegionContextValue {
  status: ConnectionStatus;
  errorMessage: string | null;
  profile: PCProfile | null;
  savedProfile: PCProfile | null;
  hostName: string;
  latencyMs: number | null;
  telemetry: TelemetrySnapshot | null;
  macros: MacroItem[];
  toast: ToastMessage | null;
  connect: (profile: PCProfile) => Promise<void>;
  disconnect: () => void;
  forgetSavedProfile: () => Promise<void>;
  sendCommand: (action: string, params?: Record<string, unknown>, silent?: boolean) => boolean;
  showToast: (text: string, ok?: boolean) => void;
}

const LegionContext = createContext<LegionContextValue | null>(null);

export const LegionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [status, setStatus] = useState<ConnectionStatus>('disconnected');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [profile, setProfile] = useState<PCProfile | null>(null);
  const [savedProfile, setSavedProfile] = useState<PCProfile | null>(null);
  const [hostName, setHostName] = useState<string>('Lenovo Legion');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [macros, setMacros] = useState<MacroItem[]>(DEFAULT_MACROS);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const activeProfileRef = useRef<PCProfile | null>(null);
  const manualCloseRef = useRef<boolean>(false);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const silentCmdIdsRef = useRef<Set<string>>(new Set());
  const retryCountRef = useRef<number>(0);

  const showToast = useCallback((text: string, ok: boolean = true) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), text, ok });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 2600);
  }, []);

  const clearTimers = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (pingTimerRef.current) {
      clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
  }, []);

  const openSocket = useCallback(
    (target: PCProfile) => {
      clearTimers();
      if (wsRef.current) {
        try {
          wsRef.current.onclose = null;
          wsRef.current.onerror = null;
          wsRef.current.onmessage = null;
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }

      manualCloseRef.current = false;
      activeProfileRef.current = target;
      setProfile(target);
      if (target.name) setHostName(target.name);
      setStatus('connecting');
      setErrorMessage(null);

      const url = `ws://${target.ip.trim()}:${target.port}/ws?token=${encodeURIComponent(
        target.token.trim()
      )}`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        setStatus('error');
        setErrorMessage('Некорректный адрес WebSocket. Проверьте IP и порт.');
        return;
      }

      wsRef.current = ws;

      ws.onopen = () => {
        retryCountRef.current = 0;
        setStatus('connected');
        setErrorMessage(null);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});

        // Start heartbeat latency monitor
        pingTimerRef.current = setInterval(() => {
          if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
            try {
              wsRef.current.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
            } catch {
              // ignore
            }
          }
        }, 6000);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.type === 'hello') {
            if (msg.host) setHostName(String(msg.host));
            if (Array.isArray(msg.macros) && msg.macros.length > 0) {
              setMacros(msg.macros);
            }
            // Persist verified connection profile
            const enriched: PCProfile = {
              ...target,
              name: msg.host ? String(msg.host) : target.name,
            };
            activeProfileRef.current = enriched;
            setProfile(enriched);
            setSavedProfile(enriched);
            AsyncStorage.setItem(STORAGE_KEY_PROFILE, JSON.stringify(enriched)).catch(() => {});
          } else if (msg.type === 'telemetry' && msg.data) {
            setTelemetry(msg.data as TelemetrySnapshot);
          } else if (msg.type === 'pong' && typeof msg.ts === 'number') {
            setLatencyMs(Math.max(1, Date.now() - msg.ts));
          } else if (msg.type === 'ack') {
            const id = String(msg.id || '');
            const isSilent = silentCmdIdsRef.current.has(id);
            silentCmdIdsRef.current.delete(id);

            if (msg.action === 'get_macros' && msg.data?.macros && Array.isArray(msg.data.macros)) {
              setMacros(msg.data.macros);
            }
            if (!isSilent && msg.message) {
              showToast(String(msg.message), Boolean(msg.ok));
              if (!msg.ok) {
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
              }
            }
          } else if (msg.type === 'error') {
            setErrorMessage(String(msg.message || 'Ошибка сервера'));
            if (msg.code === 'AUTH_FAILED') {
              manualCloseRef.current = true;
              setStatus('error');
            }
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        if (!manualCloseRef.current) {
          setErrorMessage('Не удалось подключиться к ПК. Проверьте Wi-Fi, IP и брандмауэр Windows.');
        }
      };

      ws.onclose = (ev) => {
        clearTimers();
        setLatencyMs(null);

        if (ev.code === 4001) {
          setStatus('error');
          setErrorMessage('Неверный 6-значный PIN-токен. Отсканируйте QR-код заново.');
          return;
        }
        if (ev.code === 4029) {
          setStatus('error');
          setErrorMessage('Слишком много неверных попыток PIN. Подождите 60 сек.');
          return;
        }
        if (manualCloseRef.current) {
          setStatus('disconnected');
          return;
        }

        setStatus('connecting');
        const delay = Math.min(5000, 1800 + retryCountRef.current * 900);
        retryCountRef.current += 1;
        reconnectTimerRef.current = setTimeout(() => {
          if (!manualCloseRef.current && activeProfileRef.current) {
            openSocket(activeProfileRef.current);
          }
        }, delay);
      };
    },
    [clearTimers, showToast]
  );

  const connect = useCallback(
    async (newProfile: PCProfile) => {
      const cleaned: PCProfile = {
        ip: newProfile.ip.trim(),
        port: Number(newProfile.port) || 8765,
        token: newProfile.token.trim(),
        name: newProfile.name?.trim() || undefined,
      };
      setSavedProfile(cleaned);
      await AsyncStorage.setItem(STORAGE_KEY_PROFILE, JSON.stringify(cleaned)).catch(() => {});
      openSocket(cleaned);
    },
    [openSocket]
  );

  const disconnect = useCallback(() => {
    manualCloseRef.current = true;
    clearTimers();
    if (wsRef.current) {
      try {
        wsRef.current.close(1000, 'User disconnected');
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    setStatus('disconnected');
    setLatencyMs(null);
  }, [clearTimers]);

  const forgetSavedProfile = useCallback(async () => {
    disconnect();
    setSavedProfile(null);
    setProfile(null);
    setTelemetry(null);
    await AsyncStorage.removeItem(STORAGE_KEY_PROFILE).catch(() => {});
  }, [disconnect]);

  const sendCommand = useCallback(
    (action: string, params: Record<string, unknown> = {}, silent: boolean = false): boolean => {
      const ws = wsRef.current;
      const cur = activeProfileRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !cur) {
        if (!silent) showToast('Нет подключения к ПК', false);
        return false;
      }

      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      if (silent) silentCmdIdsRef.current.add(id);

      try {
        ws.send(
          JSON.stringify({
            type: 'command',
            id,
            token: cur.token,
            action,
            params,
          })
        );
        return true;
      } catch {
        if (!silent) showToast('Ошибка отправки команды', false);
        return false;
      }
    },
    [showToast]
  );

  // Auto-load saved PC profile and reconnect on startup
  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(STORAGE_KEY_PROFILE)
      .then((raw) => {
        if (!mounted || !raw) return;
        const parsed = JSON.parse(raw) as PCProfile;
        if (parsed?.ip && parsed?.token) {
          setSavedProfile(parsed);
          openSocket(parsed);
        }
      })
      .catch(() => {});

    return () => {
      mounted = false;
      manualCloseRef.current = true;
      clearTimers();
      wsRef.current?.close();
    };
  }, [clearTimers, openSocket]);

  const value = useMemo<LegionContextValue>(
    () => ({
      status,
      errorMessage,
      profile,
      savedProfile,
      hostName,
      latencyMs,
      telemetry,
      macros,
      toast,
      connect,
      disconnect,
      forgetSavedProfile,
      sendCommand,
      showToast,
    }),
    [
      status,
      errorMessage,
      profile,
      savedProfile,
      hostName,
      latencyMs,
      telemetry,
      macros,
      toast,
      connect,
      disconnect,
      forgetSavedProfile,
      sendCommand,
      showToast,
    ]
  );

  return <LegionContext.Provider value={value}>{children}</LegionContext.Provider>;
};

export function useLegion(): LegionContextValue {
  const ctx = useContext(LegionContext);
  if (!ctx) throw new Error('useLegion must be used inside LegionProvider');
  return ctx;
}
