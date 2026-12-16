import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  GestureResponderEvent,
  Image,
  KeyboardAvoidingView,
  LayoutChangeEvent,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { StatusBadge } from '../components/StatusBadge';
import { useLegion } from '../context/LegionContext';
import { COLORS } from '../theme';

interface RemoteDesktopScreenProps {
  onOpenConnect: () => void;
}

interface MonitorInfo {
  index: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

type QualityPresetKey = 'fast' | 'balanced' | 'hd';

const QUALITY_PRESETS: Record<
  QualityPresetKey,
  { label: string; width: number; quality: number; fps: number }
> = {
  fast: { label: 'Турбо 45', width: 640, quality: 42, fps: 45 },
  balanced: { label: '30 FPS', width: 860, quality: 52, fps: 30 },
  hd: { label: 'HD 20', width: 1200, quality: 68, fps: 20 },
};

const QUICK_KEYS: Array<{ label: string; keys: string[] }> = [
  { label: 'Пробел', keys: ['space'] },
  { label: 'Enter', keys: ['enter'] },
  { label: '⌫', keys: ['backspace'] },
  { label: 'Esc', keys: ['esc'] },
  { label: 'Win', keys: ['win'] },
  { label: 'Tab', keys: ['tab'] },
  { label: 'Alt+Tab', keys: ['alt', 'tab'] },
  { label: 'Ctrl+C', keys: ['ctrl', 'c'] },
  { label: 'Ctrl+V', keys: ['ctrl', 'v'] },
  { label: 'Ctrl+Z', keys: ['ctrl', 'z'] },
  { label: '↑', keys: ['up'] },
  { label: '↓', keys: ['down'] },
  { label: '←', keys: ['left'] },
  { label: '→', keys: ['right'] },
  { label: 'Alt+F4', keys: ['alt', 'f4'] },
];

export const RemoteDesktopScreen: React.FC<RemoteDesktopScreenProps> = ({ onOpenConnect }) => {
  const { status, profile, activeTransport, latencyMs, getScreenWsUrl } = useLegion();

  const [streamState, setStreamState] = useState<'idle' | 'connecting' | 'live' | 'error'>('idle');
  const [frameUri, setFrameUri] = useState<string | null>(null);
  const [srcSize, setSrcSize] = useState<{ w: number; h: number }>({ w: 2560, h: 1600 });
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [activeMonitor, setActiveMonitor] = useState<number>(1);
  const [qualityKey, setQualityKey] = useState<QualityPresetKey>('balanced');
  const [paused, setPaused] = useState<boolean>(false);
  const [liveFps, setLiveFps] = useState<number>(0);

  // Interaction modes
  const [controlMode, setControlMode] = useState<'touch' | 'trackpad'>('touch');
  const [dragHoldMode, setDragHoldMode] = useState<boolean>(false);
  const [showKeyboard, setShowKeyboard] = useState<boolean>(false);
  const [typedText, setTypedText] = useState<string>('');
  const [zoomScale, setZoomScale] = useState<1 | 1.8 | 2.5>(1);

  // Viewport layout for exact Touch-to-PC coordinate mapping
  const viewportLayoutRef = useRef<{ width: number; height: number }>({ width: 1, height: 1 });
  const screenWsRef = useRef<WebSocket | null>(null);
  const frameCountRef = useRef<number>(0);

  // Touch gesture tracking refs
  const lastTapRef = useRef<{ ts: number; x: number; y: number }>({ ts: 0, x: 0, y: 0 });
  const touchStartRef = useRef<{ ts: number; x: number; y: number; moved: boolean }>({
    ts: 0,
    x: 0,
    y: 0,
    moved: false,
  });
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggeredRef = useRef<boolean>(false);
  const lastMoveSentRef = useRef<number>(0);

  // Trackpad delta refs
  const padPrevRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const padMovedRef = useRef<boolean>(false);

  const sendScreenMsg = useCallback((payload: Record<string, unknown>) => {
    const ws = screenWsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(payload));
      } catch {
        // ignore
      }
    }
  }, []);

  const sendInput = useCallback(
    (event: string, extra: Record<string, unknown> = {}) => {
      if (!profile?.token) return;
      sendScreenMsg({
        type: 'input',
        token: profile.token,
        event,
        ...extra,
      });
    },
    [profile?.token, sendScreenMsg]
  );

  // Connect dedicated /ws/screen stream while this tab is mounted
  useEffect(() => {
    if (status !== 'connected' || !profile) {
      setStreamState('idle');
      setFrameUri(null);
      return;
    }

    let closedByCleanup = false;
    const preset = QUALITY_PRESETS[qualityKey];
    const url = getScreenWsUrl({
      raw: 1,
      fps: preset.fps,
      quality: preset.quality,
      width: preset.width,
      monitor: activeMonitor,
    });
    if (!url) {
      setStreamState('error');
      return;
    }

    setStreamState('connecting');
    const ws = new WebSocket(url);
    screenWsRef.current = ws;

    ws.onopen = () => {
      try {
        ws.send(JSON.stringify({ type: 'auth', token: profile.token.trim() }));
      } catch {
        // ignore
      }
      if (!closedByCleanup) setStreamState('live');
    };

    ws.onmessage = (ev) => {
      const payload = String(ev.data);
      // Ultra-fast zero-JSON-parse frame path: "F|<base64 jpeg>"
      if (payload.startsWith('F|')) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send('R');
        }
        setFrameUri(`data:image/jpeg;base64,${payload.slice(2)}`);
        frameCountRef.current += 1;
        return;
      }

      try {
        const msg = JSON.parse(payload);
        if (msg.type === 'monitors' && Array.isArray(msg.monitors)) {
          setMonitors(msg.monitors as MonitorInfo[]);
        } else if (msg.type === 'meta' && msg.src_width && msg.src_height) {
          setSrcSize((prev) =>
            prev.w === msg.src_width && prev.h === msg.src_height
              ? prev
              : { w: msg.src_width, h: msg.src_height }
          );
        } else if (msg.type === 'frame' && typeof msg.data === 'string') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send('R');
          }
          setFrameUri(`data:image/jpeg;base64,${msg.data}`);
          if (msg.src_width && msg.src_height) {
            setSrcSize((prev) =>
              prev.w === msg.src_width && prev.h === msg.src_height
                ? prev
                : { w: msg.src_width, h: msg.src_height }
            );
          }
          frameCountRef.current += 1;
        }
      } catch {
        // ignore
      }
    };

    ws.onerror = () => {
      if (!closedByCleanup) setStreamState('error');
    };

    ws.onclose = () => {
      if (!closedByCleanup) {
        setStreamState('idle');
      }
    };

    const fpsTimer = setInterval(() => {
      setLiveFps(frameCountRef.current);
      frameCountRef.current = 0;
    }, 1000);

    return () => {
      closedByCleanup = true;
      clearInterval(fpsTimer);
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      try {
        ws.close();
      } catch {
        // ignore
      }
      if (screenWsRef.current === ws) {
        screenWsRef.current = null;
      }
    };
  }, [status, activeTransport, profile?.ip, profile?.port, profile?.remoteUrl, profile?.token, getScreenWsUrl]);

  // Push live quality / monitor / pause changes without reconnecting WebSocket
  const applyQuality = (key: QualityPresetKey) => {
    setQualityKey(key);
    Haptics.selectionAsync().catch(() => {});
    const p = QUALITY_PRESETS[key];
    sendScreenMsg({ type: 'config', width: p.width, quality: p.quality, fps: p.fps });
  };

  const togglePause = () => {
    const next = !paused;
    setPaused(next);
    Haptics.selectionAsync().catch(() => {});
    sendScreenMsg({ type: 'config', paused: next });
  };

  const switchMonitor = () => {
    if (monitors.length <= 1) return;
    const nextIdx = (activeMonitor % monitors.length) + 1;
    setActiveMonitor(nextIdx);
    Haptics.selectionAsync().catch(() => {});
    sendScreenMsg({ type: 'config', monitor: nextIdx });
  };

  const cycleZoom = () => {
    Haptics.selectionAsync().catch(() => {});
    setZoomScale((prev) => (prev === 1 ? 1.8 : prev === 1.8 ? 2.5 : 1));
  };

  // --- Direct Touch Screen Handlers (AnyDesk style) ---

  const toNormalized = (evt: GestureResponderEvent): { nx: number; ny: number } => {
    const { width, height } = viewportLayoutRef.current;
    const lx = evt.nativeEvent.locationX;
    const ly = evt.nativeEvent.locationY;
    return {
      nx: Math.max(0, Math.min(1, lx / Math.max(1, width))),
      ny: Math.max(0, Math.min(1, ly / Math.max(1, height))),
    };
  };

  const handleScreenTouchStart = (evt: GestureResponderEvent) => {
    if (controlMode !== 'touch') return;
    const { nx, ny } = toNormalized(evt);
    longPressTriggeredRef.current = false;
    touchStartRef.current = {
      ts: Date.now(),
      x: evt.nativeEvent.locationX,
      y: evt.nativeEvent.locationY,
      moved: false,
    };

    if (dragHoldMode) {
      sendInput('mouse_down', { button: 'left', x: nx, y: ny });
      return;
    }

    sendInput('move', { x: nx, y: ny });

    // Long press -> Right click (context menu)
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      if (!touchStartRef.current.moved) {
        longPressTriggeredRef.current = true;
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
        sendInput('click', { button: 'right', x: nx, y: ny, clicks: 1 });
      }
    }, 450);
  };

  const handleScreenTouchMove = (evt: GestureResponderEvent) => {
    if (controlMode !== 'touch') return;
    const dx = Math.abs(evt.nativeEvent.locationX - touchStartRef.current.x);
    const dy = Math.abs(evt.nativeEvent.locationY - touchStartRef.current.y);
    if (dx > 8 || dy > 8) {
      touchStartRef.current.moved = true;
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    }

    const now = Date.now();
    if (now - lastMoveSentRef.current < 35) return;
    lastMoveSentRef.current = now;

    const { nx, ny } = toNormalized(evt);
    sendInput('move', { x: nx, y: ny });
  };

  const handleScreenTouchEnd = (evt: GestureResponderEvent) => {
    if (controlMode !== 'touch') return;
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }

    const { nx, ny } = toNormalized(evt);

    if (dragHoldMode) {
      sendInput('mouse_up', { button: 'left', x: nx, y: ny });
      return;
    }

    if (longPressTriggeredRef.current || touchStartRef.current.moved) {
      return;
    }

    // Check double-tap
    const now = Date.now();
    const prev = lastTapRef.current;
    const isDouble =
      now - prev.ts < 300 && Math.hypot(nx - prev.x, ny - prev.y) < 0.08;

    lastTapRef.current = { ts: now, x: nx, y: ny };
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    sendInput('click', {
      button: 'left',
      x: nx,
      y: ny,
      clicks: isDouble ? 2 : 1,
    });
  };

  // --- Ergonomic Trackpad PanResponder ---

  const trackpadResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => {
          padPrevRef.current = {
            x: evt.nativeEvent.pageX,
            y: evt.nativeEvent.pageY,
          };
          padMovedRef.current = false;
        },
        onPanResponderMove: (evt) => {
          const curX = evt.nativeEvent.pageX;
          const curY = evt.nativeEvent.pageY;
          const rawDx = curX - padPrevRef.current.x;
          const rawDy = curY - padPrevRef.current.y;
          padPrevRef.current = { x: curX, y: curY };

          if (Math.abs(rawDx) > 1.5 || Math.abs(rawDy) > 1.5) {
            padMovedRef.current = true;
          }

          // Smooth pointer acceleration scaled for high-res Legion displays
          const speed = Math.hypot(rawDx, rawDy) > 10 ? 3.2 : 2.1;
          sendInput('move_rel', {
            dx: Math.round(rawDx * speed),
            dy: Math.round(rawDy * speed),
          });
        },
        onPanResponderRelease: () => {
          if (!padMovedRef.current) {
            Haptics.selectionAsync().catch(() => {});
            sendInput('click', { button: 'left', clicks: 1 });
          }
        },
      }),
    [sendInput]
  );

  const handleSendText = () => {
    if (!typedText) return;
    sendInput('text', { text: typedText });
    setTypedText('');
    Haptics.selectionAsync().catch(() => {});
  };

  const handlePasteText = () => {
    if (!typedText) return;
    sendInput('paste_text', { text: typedText });
    setTypedText('');
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  };

  const handleViewportLayout = (e: LayoutChangeEvent) => {
    viewportLayoutRef.current = {
      width: e.nativeEvent.layout.width,
      height: e.nativeEvent.layout.height,
    };
  };

  const aspectRatio = srcSize.w > 0 && srcSize.h > 0 ? srcSize.w / srcSize.h : 16 / 10;

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 4 : 0}
    >
      <View style={styles.container}>
        {/* Top Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={styles.title}>Удалённый экран</Text>
            <Text style={styles.subtitle}>
              {streamState === 'live'
                ? `${paused ? 'ПАУЗА' : `${liveFps} FPS`} · ${srcSize.w}×${srcSize.h}`
                : 'AnyDesk-режим по локальной сети'}
            </Text>
          </View>
          <StatusBadge status={status} latencyMs={latencyMs} onPress={onOpenConnect} />
        </View>

        {status !== 'connected' ? (
          <View style={styles.emptyCard}>
            <Ionicons name="desktop-outline" size={46} color={COLORS.cyan} />
            <Text style={styles.emptyTitle}>ПК не подключён</Text>
            <Text style={styles.emptySub}>
              Подключитесь к LegionLink PC Agent, чтобы видеть экран ноутбука и управлять мышью и клавиатурой с iPhone.
            </Text>
            <Pressable onPress={onOpenConnect} style={styles.connectBtn}>
              <Ionicons name="qr-code-outline" size={17} color={COLORS.bg} />
              <Text style={styles.connectBtnText}>Подключить ПК</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {/* Compact Toolbar: Quality + Monitor + Pause + Zoom */}
            <View style={styles.toolbarRow}>
              <View style={styles.qualityGroup}>
                {(['fast', 'balanced', 'hd'] as QualityPresetKey[]).map((key) => {
                  const active = qualityKey === key;
                  return (
                    <Pressable
                      key={key}
                      onPress={() => applyQuality(key)}
                      style={[styles.qualityChip, active && styles.qualityChipActive]}
                    >
                      <Text style={[styles.qualityText, active && styles.qualityTextActive]}>
                        {QUALITY_PRESETS[key].label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.toolbarActions}>
                {monitors.length > 1 && (
                  <Pressable onPress={switchMonitor} style={styles.iconToolBtn}>
                    <Ionicons name="albums-outline" size={15} color={COLORS.cyan} />
                    <Text style={styles.iconToolText}>#{activeMonitor}</Text>
                  </Pressable>
                )}

                {controlMode === 'touch' && (
                  <Pressable
                    onPress={cycleZoom}
                    style={[styles.iconToolBtn, zoomScale > 1 && styles.iconToolBtnActive]}
                  >
                    <Ionicons
                      name="search-outline"
                      size={15}
                      color={zoomScale > 1 ? COLORS.cyan : COLORS.textSecondary}
                    />
                    <Text
                      style={[
                        styles.iconToolText,
                        zoomScale > 1 && { color: COLORS.cyan },
                      ]}
                    >
                      {zoomScale}×
                    </Text>
                  </Pressable>
                )}

                <Pressable
                  onPress={togglePause}
                  style={[styles.iconToolBtn, paused && styles.iconToolBtnWarn]}
                >
                  <Ionicons
                    name={paused ? 'play' : 'pause'}
                    size={15}
                    color={paused ? COLORS.amber : COLORS.textPrimary}
                  />
                </Pressable>
              </View>
            </View>

            {/* Live PC Screen Viewport */}
            <View style={styles.screenShell}>
              <ScrollView
                horizontal
                scrollEnabled={zoomScale > 1}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.zoomScrollInner}
              >
                <View
                  style={[
                    styles.viewportBox,
                    {
                      aspectRatio,
                      width: zoomScale === 1 ? '100%' : Math.round(355 * zoomScale),
                    },
                  ]}
                  onLayout={handleViewportLayout}
                  onStartShouldSetResponder={() => controlMode === 'touch'}
                  onMoveShouldSetResponder={() => controlMode === 'touch'}
                  onResponderGrant={handleScreenTouchStart}
                  onResponderMove={handleScreenTouchMove}
                  onResponderRelease={handleScreenTouchEnd}
                >
                  {frameUri ? (
                    <Image
                      source={{ uri: frameUri }}
                      style={styles.screenImage}
                      resizeMode="stretch"
                      fadeDuration={0}
                    />
                  ) : (
                    <View style={styles.loadingOverlay}>
                      <ActivityIndicator color={COLORS.cyan} size="large" />
                      <Text style={styles.loadingText}>Запуск трансляции экрана...</Text>
                    </View>
                  )}

                  {paused && (
                    <View style={styles.pausedBadge}>
                      <Ionicons name="pause-circle" size={16} color={COLORS.amber} />
                      <Text style={styles.pausedText}>Трансляция на паузе</Text>
                    </View>
                  )}
                </View>
              </ScrollView>
            </View>

            {/* Mode Switcher: Direct Touch vs Trackpad + Keyboard + Drag */}
            <View style={styles.modeBar}>
              <Pressable
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setControlMode('touch');
                }}
                style={[styles.modeBtn, controlMode === 'touch' && styles.modeBtnActive]}
              >
                <Ionicons
                  name="finger-print-outline"
                  size={16}
                  color={controlMode === 'touch' ? COLORS.cyan : COLORS.textSecondary}
                />
                <Text style={[styles.modeBtnText, controlMode === 'touch' && styles.modeBtnTextActive]}>
                  Экран (Touch)
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setControlMode('trackpad');
                  setZoomScale(1);
                }}
                style={[styles.modeBtn, controlMode === 'trackpad' && styles.modeBtnActive]}
              >
                <Ionicons
                  name="tablet-landscape-outline"
                  size={16}
                  color={controlMode === 'trackpad' ? COLORS.cyan : COLORS.textSecondary}
                />
                <Text
                  style={[styles.modeBtnText, controlMode === 'trackpad' && styles.modeBtnTextActive]}
                >
                  Тачпад
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setShowKeyboard((v) => !v);
                }}
                style={[styles.kbToggleBtn, showKeyboard && styles.kbToggleBtnActive]}
              >
                <Ionicons
                  name="keypad-outline"
                  size={17}
                  color={showKeyboard ? COLORS.bg : COLORS.textPrimary}
                />
              </Pressable>
            </View>

            {/* Quick Mouse Buttons Row */}
            <View style={styles.mouseActionRow}>
              <Pressable
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  sendInput('click', { button: 'left', clicks: 1 });
                }}
                style={({ pressed }) => [styles.mouseBtn, pressed && styles.pressed]}
              >
                <Text style={styles.mouseBtnText}>ЛКМ</Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                  sendInput('click', { button: 'left', clicks: 2 });
                }}
                style={({ pressed }) => [styles.mouseBtn, pressed && styles.pressed]}
              >
                <Text style={styles.mouseBtnText}>2×Клик</Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  sendInput('click', { button: 'right', clicks: 1 });
                }}
                style={({ pressed }) => [styles.mouseBtn, pressed && styles.pressed]}
              >
                <Text style={styles.mouseBtnText}>ПКМ</Text>
              </Pressable>

              {controlMode === 'touch' && (
                <Pressable
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setDragHoldMode((v) => !v);
                  }}
                  style={[
                    styles.mouseBtn,
                    dragHoldMode && {
                      backgroundColor: COLORS.cyanSoft,
                      borderColor: COLORS.cyan,
                    },
                  ]}
                >
                  <Ionicons
                    name="move-outline"
                    size={15}
                    color={dragHoldMode ? COLORS.cyan : COLORS.textPrimary}
                  />
                  <Text style={[styles.mouseBtnText, dragHoldMode && { color: COLORS.cyan }]}>
                    Drag
                  </Text>
                </Pressable>
              )}

              <Pressable
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  sendInput('scroll', { dy: 3 });
                }}
                style={({ pressed }) => [styles.scrollBtn, pressed && styles.pressed]}
              >
                <Ionicons name="chevron-up" size={18} color={COLORS.textPrimary} />
              </Pressable>

              <Pressable
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  sendInput('scroll', { dy: -3 });
                }}
                style={({ pressed }) => [styles.scrollBtn, pressed && styles.pressed]}
              >
                <Ionicons name="chevron-down" size={18} color={COLORS.textPrimary} />
              </Pressable>
            </View>

            {/* Trackpad Surface OR Touch Gesture Tips */}
            {controlMode === 'trackpad' && !showKeyboard ? (
              <View style={styles.trackpadBox} {...trackpadResponder.panHandlers}>
                <Ionicons name="hand-left-outline" size={26} color={COLORS.borderLight} />
                <Text style={styles.trackpadHint}>
                  Водите пальцем для движения курсора · Тап = ЛКМ
                </Text>
              </View>
            ) : !showKeyboard ? (
              <View style={styles.touchHintBox}>
                <Ionicons name="information-circle-outline" size={16} color={COLORS.cyan} />
                <Text style={styles.touchHintText}>
                  Тап = ЛКМ · Двойной тап = 2×Клик · Удержание = ПКМ · Кнопка Drag = перетаскивание
                </Text>
              </View>
            ) : null}

            {/* Keyboard & Hotkeys Panel */}
            {showKeyboard && (
              <View style={styles.keyboardPanel}>
                <View style={styles.textInputRow}>
                  <TextInput
                    value={typedText}
                    onChangeText={setTypedText}
                    placeholder="Текст (RU / EN с пробелами)..."
                    placeholderTextColor={COLORS.textMuted}
                    style={styles.textInput}
                    returnKeyType="send"
                    onSubmitEditing={handlePasteText}
                    autoCorrect={false}
                    spellCheck={false}
                    autoComplete="off"
                    autoCapitalize="none"
                    textContentType="none"
                    smartInsertDelete={false}
                  />
                  <Pressable
                    onPress={handlePasteText}
                    style={styles.pasteTextBtn}
                    accessibilityLabel="Вставить мгновенно"
                  >
                    <Ionicons name="clipboard-outline" size={16} color={COLORS.bg} />
                  </Pressable>
                  <Pressable
                    onPress={handleSendText}
                    style={styles.sendTextBtn}
                    accessibilityLabel="Ввести посимвольно"
                  >
                    <Ionicons name="send" size={16} color={COLORS.bg} />
                  </Pressable>
                </View>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.quickKeysRow}
                >
                  {QUICK_KEYS.map((item) => (
                    <Pressable
                      key={item.label}
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        sendInput('key', { keys: item.keys });
                      }}
                      style={({ pressed }) => [styles.keyChip, pressed && styles.pressed]}
                    >
                      <Text style={styles.keyChipText}>{item.label}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            )}
          </>
        )}
      </View>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: COLORS.bg },
  container: {
    flex: 1,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 12,
    gap: 10,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerLeft: { flex: 1 },
  title: {
    color: COLORS.textPrimary,
    fontSize: 19,
    fontWeight: '900',
  },
  subtitle: {
    color: COLORS.textSecondary,
    fontSize: 11,
    marginTop: 2,
    fontWeight: '600',
  },
  emptyCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 28,
    alignItems: 'center',
    gap: 12,
    marginTop: 24,
  },
  emptyTitle: {
    color: COLORS.textPrimary,
    fontSize: 18,
    fontWeight: '800',
  },
  emptySub: {
    color: COLORS.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  connectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.cyan,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 20,
    marginTop: 6,
  },
  connectBtnText: {
    color: COLORS.bg,
    fontSize: 14,
    fontWeight: '900',
  },
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  qualityGroup: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 2,
  },
  qualityChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
  },
  qualityChipActive: {
    backgroundColor: COLORS.cyanSoft,
  },
  qualityText: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '700',
  },
  qualityTextActive: {
    color: COLORS.cyan,
  },
  toolbarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconToolBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    borderRadius: 9,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  iconToolBtnActive: {
    borderColor: COLORS.cyan,
    backgroundColor: COLORS.cyanSoft,
  },
  iconToolBtnWarn: {
    borderColor: COLORS.amber,
    backgroundColor: COLORS.amberSoft,
  },
  iconToolText: {
    color: COLORS.textPrimary,
    fontSize: 11,
    fontWeight: '800',
  },
  screenShell: {
    backgroundColor: '#05070B',
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: COLORS.borderLight,
    overflow: 'hidden',
  },
  zoomScrollInner: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  viewportBox: {
    backgroundColor: '#05070B',
    position: 'relative',
    alignSelf: 'center',
  },
  screenImage: {
    width: '100%',
    height: '100%',
  },
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  loadingText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  pausedBadge: {
    position: 'absolute',
    top: 10,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(11, 13, 18, 0.86)',
    borderWidth: 1,
    borderColor: COLORS.amber,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  pausedText: {
    color: COLORS.amber,
    fontSize: 11,
    fontWeight: '800',
  },
  modeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 11,
    paddingVertical: 9,
  },
  modeBtnActive: {
    backgroundColor: COLORS.surfaceElevated,
    borderColor: 'rgba(0, 212, 255, 0.45)',
  },
  modeBtnText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  modeBtnTextActive: {
    color: COLORS.textPrimary,
  },
  kbToggleBtn: {
    width: 44,
    height: 38,
    borderRadius: 11,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  kbToggleBtnActive: {
    backgroundColor: COLORS.cyan,
    borderColor: COLORS.cyan,
  },
  mouseActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  mouseBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    borderRadius: 10,
    paddingVertical: 10,
  },
  mouseBtnText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '800',
  },
  scrollBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  trackpadBox: {
    flex: 1,
    minHeight: 140,
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: COLORS.borderLight,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  trackpadHint: {
    color: COLORS.textMuted,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  touchHintBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  touchHintText: {
    color: COLORS.textSecondary,
    fontSize: 11,
    lineHeight: 16,
    flex: 1,
  },
  keyboardPanel: {
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    padding: 10,
    gap: 8,
  },
  textInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  textInput: {
    flex: 1,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: COLORS.textPrimary,
    fontSize: 14,
  },
  pasteTextBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: COLORS.green,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendTextBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: COLORS.cyan,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickKeysRow: {
    flexDirection: 'row',
    gap: 6,
  },
  keyChip: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    borderRadius: 8,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  keyChipText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  pressed: {
    backgroundColor: COLORS.surfacePressed,
  },
});
