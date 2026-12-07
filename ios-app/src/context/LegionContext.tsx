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
  InstalledApp,
  MacroItem,
  PCProfile,
  TelemetrySnapshot,
  ToastMessage,
  TransportType,
} from '../types';

const STORAGE_KEY_PROFILE = '@legionlink:last_profile_v1';

const DEFAULT_MACROS: MacroItem[] = [
  { id: 'roblox_studio', label: 'Roblox Studio', subtitle: 'Запуск IDE', icon: 'cube-outline', color: '#00D4FF', type: 'app', app_key: 'roblox_studio' },
  { id: 'blender', label: 'Blender', subtitle: '3D-редактор', icon: 'layers-outline', color: '#FF7A00', type: 'app', app_key: 'blender' },
  { id: 'discord', label: 'Discord', subtitle: 'Голос и чат', icon: 'headset-outline', color: '#5865F2', type: 'app', app_key: 'discord' },
  { id: 'screenshot_save', label: 'Скриншот', subtitle: 'В Pictures', icon: 'camera-outline', color: '#10B981', type: 'screenshot', mode: 'save' },
  { id: 'snip_tool', label: 'Ножницы', subtitle: 'Win+Shift+S', icon: 'crop-outline', color: '#38BDF8', type: 'hotkey', keys: ['win', 'shift', 's'] },
  { id: 'task_manager', label: 'Диспетчер', subtitle: 'Ctrl+Shift+Esc', icon: 'pulse-outline', color: '#FF2A4B', type: 'hotkey', keys: ['ctrl', 'shift', 'esc'] },
  { id: 'show_desktop', label: 'Рабочий стол', subtitle: 'Win+D', icon: 'desktop-outline', color: '#8B5CF6', type: 'hotkey', keys: ['win', 'd'] },
  { id: 'alt_tab', label: 'Окна', subtitle: 'Alt+Tab', icon: 'browsers-outline', color: '#3B82F6', type: 'hotkey', keys: ['alt', 'tab'] },
  { id: 'copy', label: 'Копировать', subtitle: 'Ctrl+C', icon: 'copy-outline', color: '#06B6D4', type: 'hotkey', keys: ['ctrl', 'c'] },
  { id: 'paste', label: 'Вставить', subtitle: 'Ctrl+V', icon: 'clipboard-outline', color: '#14B8A6', type: 'hotkey', keys: ['ctrl', 'v'] },
  { id: 'undo', label: 'Отмена', subtitle: 'Ctrl+Z', icon: 'arrow-undo-outline', color: '#F59E0B', type: 'hotkey', keys: ['ctrl', 'z'] },
  { id: 'explorer', label: 'Проводник', subtitle: 'Win+E', icon: 'folder-open-outline', color: '#EC4899', type: 'hotkey', keys: ['win', 'e'] },
];

export function buildWsEndpoint(
  profile: PCProfile,
  path: string,
  transport: TransportType,
  extraQuery: Record<string, string | number> = {}
): string | null {
  const params = new URLSearchParams();
  params.set('token', profile.token.trim());
  for (const [k, v] of Object.entries(extraQuery)) {
    params.set(k, String(v));
  }
  const qs = params.toString();

  if (transport === 'internet') {
    const raw = (profile.remoteUrl || '').trim().replace(/\/+$/, '');
    if (!raw) return null;
    let wsBase = raw;
    if (wsBase.startsWith('https://')) {
      wsBase = 'wss://' + wsBase.slice('https://'.length);
    } else if (wsBase.startsWith('http://')) {
      wsBase = 'ws://' + wsBase.slice('http://'.length);
    } else if (!wsBase.startsWith('ws://') && !wsBase.startsWith('wss://')) {
      wsBase = 'wss://' + wsBase;
    }
    return `${wsBase}${path}?${qs}`;
  }

  const host = (profile.ip || '').trim();
  if (!host) return null;
  // If user pasted an https:// or trycloudflare URL into the IP box directly
  if (host.startsWith('https://') || host.startsWith('wss://') || host.includes('trycloudflare.com')) {
    const clean = host.replace(/^https?:\/\//i, '').replace(/^wss?:\/\//i, '').replace(/\/+$/, '');
    return `wss://${clean}${path}?${qs}`;
  }
  return `ws://${host}:${profile.port || 8765}${path}?${qs}`;
}

interface LegionContextValue {
  status: ConnectionStatus;
  activeTransport: TransportType;
  errorMessage: string | null;
  profile: PCProfile | null;
  savedProfile: PCProfile | null;
  hostName: string;
  latencyMs: number | null;
  telemetry: TelemetrySnapshot | null;
  macros: MacroItem[];
  installedApps: InstalledApp[];
  loadingApps: boolean;
  toast: ToastMessage | null;
  connect: (profile: PCProfile) => Promise<void>;
  disconnect: () => void;
  forgetSavedProfile: () => Promise<void>;
  sendCommand: (action: string, params?: Record<string, unknown>, silent?: boolean) => boolean;
  fetchInstalledApps: (force?: boolean) => void;
  saveMacro: (macro: Partial<MacroItem> & { use_app_icon?: boolean }) => boolean;
  deleteMacro: (id: string) => boolean;
  getScreenWsUrl: (extraQuery?: Record<string, string | number>) => string | null;
  showToast: (text: string, ok?: boolean) => void;
}

const LegionContext = createContext<LegionContextValue | null>(null);

export const LegionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [status, setStatus] = useState<ConnectionStatus>('disconnected');
  const [activeTransport, setActiveTransport] = useState<TransportType>('lan');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [profile, setProfile] = useState<PCProfile | null>(null);
  const [savedProfile, setSavedProfile] = useState<PCProfile | null>(null);
  const [hostName, setHostName] = useState<string>('Lenovo Legion');
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [macros, setMacros] = useState<MacroItem[]>(DEFAULT_MACROS);
  const [installedApps, setInstalledApps] = useState<InstalledApp[]>([]);
  const [loadingApps, setLoadingApps] = useState<boolean>(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const activeProfileRef = useRef<PCProfile | null>(null);
  const activeTransportRef = useRef<TransportType>('lan');
  const manualCloseRef = useRef<boolean>(false);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
    if (connectTimeoutRef.current) {
      clearTimeout(connectTimeoutRef.current);
      connectTimeoutRef.current = null;
    }
    if (pingTimerRef.current) {
      clearInterval(pingTimerRef.current);
      pingTimerRef.current = null;
    }
  }, []);

  const persistProfile = useCallback((updated: PCProfile) => {
    activeProfileRef.current = updated;
    setProfile(updated);
    setSavedProfile(updated);
    AsyncStorage.setItem(STORAGE_KEY_PROFILE, JSON.stringify(updated)).catch(() => {});
  }, []);

  const openSocket = useCallback(
    (target: PCProfile, forcedTransport?: TransportType) => {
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

      // Decide transport: forced -> user mode -> LAN first (or internet if no LAN IP)
      const mode = target.mode || 'auto';
      let transport: TransportType = forcedTransport || (mode === 'internet' ? 'internet' : 'lan');
      if (transport === 'lan' && !target.ip.trim() && target.remoteUrl?.trim()) {
        transport = 'internet';
      }

      const url = buildWsEndpoint(target, '/ws', transport);
      if (!url) {
        setStatus('error');
        setErrorMessage('Укажите локальный IP или Интернет-адрес ПК (Cloudflare URL).');
        return;
      }

      activeTransportRef.current = transport;
      setActiveTransport(transport);

      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        setStatus('error');
        setErrorMessage('Некорректный адрес WebSocket. Проверьте IP или URL.');
        return;
      }

      wsRef.current = ws;
      let opened = false;

      // Fast failover: in Auto mode, if LAN doesn't connect in 2.8s and remoteUrl exists, switch to Internet!
      if (mode === 'auto' && transport === 'lan' && target.remoteUrl?.trim()) {
        connectTimeoutRef.current = setTimeout(() => {
          if (!opened && !manualCloseRef.current && wsRef.current === ws) {
            try {
              ws.onclose = null;
              ws.onerror = null;
              ws.close();
            } catch {
              // ignore
            }
            openSocket(target, 'internet');
          }
        }, 2800);
      }

      ws.onopen = () => {
        opened = true;
        if (connectTimeoutRef.current) {
          clearTimeout(connectTimeoutRef.current);
          connectTimeoutRef.current = null;
        }
        retryCountRef.current = 0;
        setStatus('connected');
        setErrorMessage(null);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});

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
            const cur = activeProfileRef.current || target;
            const enriched: PCProfile = {
              ...cur,
              name: msg.host ? String(msg.host) : cur.name,
              remoteUrl: msg.remote_url ? String(msg.remote_url) : cur.remoteUrl,
            };
            persistProfile(enriched);
          } else if (msg.type === 'telemetry' && msg.data) {
            const snap = msg.data as TelemetrySnapshot;
            setTelemetry(snap);
            // Auto-sync newly ready Cloudflare tunnel URL while connected on Wi-Fi!
            const liveRemote = snap.system?.remote_url;
            const cur = activeProfileRef.current;
            if (liveRemote && cur && cur.remoteUrl !== liveRemote) {
              persistProfile({ ...cur, remoteUrl: liveRemote });
            }
          } else if (msg.type === 'macros_updated' && Array.isArray(msg.macros)) {
            setMacros(msg.macros);
          } else if (msg.type === 'pong' && typeof msg.ts === 'number') {
            setLatencyMs(Math.max(1, Date.now() - msg.ts));
          } else if (msg.type === 'ack') {
            const id = String(msg.id || '');
            const isSilent = silentCmdIdsRef.current.has(id);
            silentCmdIdsRef.current.delete(id);

            if (
              (msg.action === 'get_macros' || msg.action === 'save_macro' || msg.action === 'delete_macro') &&
              Array.isArray(msg.data?.macros)
            ) {
              setMacros(msg.data.macros);
            }
            if (msg.action === 'list_installed_apps') {
              setLoadingApps(false);
              if (Array.isArray(msg.data?.apps)) {
                setInstalledApps(msg.data.apps as InstalledApp[]);
              }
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
          // ignore
        }
      };

      ws.onerror = () => {
        if (!manualCloseRef.current && !opened) {
          // If LAN failed immediately in Auto mode, jump straight to Internet tunnel!
          if (mode === 'auto' && transport === 'lan' && target.remoteUrl?.trim()) {
            return;
          }
          setErrorMessage(
            transport === 'internet'
              ? 'Не удалось подключиться через Интернет. Убедитесь, что ПК включён и Cloudflare-туннель активен.'
              : 'Не удалось подключиться к ПК. Проверьте Wi-Fi, IP или переключитесь на Интернет-доступ.'
          );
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

        // Immediate failover from LAN -> Internet if LAN failed before opening
        if (!opened && mode === 'auto' && transport === 'lan' && target.remoteUrl?.trim()) {
          openSocket(target, 'internet');
          return;
        }

        setStatus('connecting');
        const delay = Math.min(5000, 1800 + retryCountRef.current * 900);
        retryCountRef.current += 1;
        // Alternate LAN <-> Internet in Auto mode during retries
        const nextTransport: TransportType =
          mode === 'auto' && target.ip.trim() && target.remoteUrl?.trim()
            ? transport === 'lan'
              ? 'internet'
              : 'lan'
            : transport;

        reconnectTimerRef.current = setTimeout(() => {
          if (!manualCloseRef.current && activeProfileRef.current) {
            openSocket(activeProfileRef.current, nextTransport);
          }
        }, delay);
      };
    },
    [clearTimers, persistProfile, showToast]
  );

  const connect = useCallback(
    async (newProfile: PCProfile) => {
      const cleaned: PCProfile = {
        ip: (newProfile.ip || '').trim(),
        port: Number(newProfile.port) || 8765,
        token: (newProfile.token || '').trim(),
        name: newProfile.name?.trim() || undefined,
        remoteUrl: newProfile.remoteUrl?.trim().replace(/\/+$/, '') || undefined,
        mode: newProfile.mode || 'auto',
      };
      persistProfile(cleaned);
      openSocket(cleaned);
    },
    [openSocket, persistProfile]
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

  const fetchInstalledApps = useCallback(
    (force: boolean = false) => {
      setLoadingApps(true);
      const ok = sendCommand('list_installed_apps', { force }, true);
      if (!ok) setLoadingApps(false);
    },
    [sendCommand]
  );

  const saveMacro = useCallback(
    (macro: Partial<MacroItem> & { use_app_icon?: boolean }): boolean => {
      return sendCommand('save_macro', macro as Record<string, unknown>, false);
    },
    [sendCommand]
  );

  const deleteMacro = useCallback(
    (id: string): boolean => {
      return sendCommand('delete_macro', { id }, false);
    },
    [sendCommand]
  );

  const getScreenWsUrl = useCallback(
    (extraQuery: Record<string, string | number> = {}): string | null => {
      const cur = activeProfileRef.current;
      if (!cur) return null;
      return buildWsEndpoint(cur, '/ws/screen', activeTransportRef.current, extraQuery);
    },
    []
  );

  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(STORAGE_KEY_PROFILE)
      .then((raw) => {
        if (!mounted || !raw) return;
        const parsed = JSON.parse(raw) as PCProfile;
        if ((parsed?.ip || parsed?.remoteUrl) && parsed?.token) {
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
      activeTransport,
      errorMessage,
      profile,
      savedProfile,
      hostName,
      latencyMs,
      telemetry,
      macros,
      installedApps,
      loadingApps,
      toast,
      connect,
      disconnect,
      forgetSavedProfile,
      sendCommand,
      fetchInstalledApps,
      saveMacro,
      deleteMacro,
      getScreenWsUrl,
      showToast,
    }),
    [
      status,
      activeTransport,
      errorMessage,
      profile,
      savedProfile,
      hostName,
      latencyMs,
      telemetry,
      macros,
      installedApps,
      loadingApps,
      toast,
      connect,
      disconnect,
      forgetSavedProfile,
      sendCommand,
      fetchInstalledApps,
      saveMacro,
      deleteMacro,
      getScreenWsUrl,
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
