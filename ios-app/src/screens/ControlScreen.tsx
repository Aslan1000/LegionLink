import React, { useEffect, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import Slider from '@react-native-community/slider';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { StatusBadge } from '../components/StatusBadge';
import { useLegion } from '../context/LegionContext';
import { COLORS, MODE_META, PowerMode } from '../theme';

interface ControlScreenProps {
  onOpenConnect: () => void;
}

const MODES: PowerMode[] = ['quiet', 'balanced', 'performance'];

const SHUTDOWN_PRESETS = [
  { label: '15 мин', seconds: 15 * 60 },
  { label: '30 мин', seconds: 30 * 60 },
  { label: '60 мин', seconds: 60 * 60 },
  { label: '2 часа', seconds: 120 * 60 },
];

function formatCountdown(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export const ControlScreen: React.FC<ControlScreenProps> = ({ onOpenConnect }) => {
  const { status, latencyMs, telemetry, sendCommand } = useLegion();

  const serverVolume = telemetry?.audio.volume ?? 50;
  const isMuted = Boolean(telemetry?.audio.muted);
  const activeMode = (telemetry?.power.power_mode || 'balanced') as PowerMode;
  const conservationOn = Boolean(telemetry?.power.conservation_mode);
  const lltAvailable = Boolean(telemetry?.power.llt_available);
  const shutdownRem = telemetry?.system.shutdown_remaining_sec ?? null;

  const [localVol, setLocalVol] = useState<number>(serverVolume);
  const [draggingVol, setDraggingVol] = useState(false);

  useEffect(() => {
    if (!draggingVol && telemetry?.audio.volume != null) {
      setLocalVol(telemetry.audio.volume);
    }
  }, [draggingVol, telemetry?.audio.volume]);

  const handleSelectMode = (mode: PowerMode) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    sendCommand('set_power_mode', { mode });
  };

  const handleConservationToggle = (value: boolean) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    sendCommand('set_conservation_mode', { enabled: value });
  };

  const handleLock = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    sendCommand('system_lock');
  };

  const handleSleep = () => {
    Alert.alert(
      'Перевести ноутбук в сон?',
      'Соединение LegionLink будет приостановлено до пробуждения ПК.',
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'В сон',
          style: 'destructive',
          onPress: () => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
            sendCommand('system_sleep');
          },
        },
      ]
    );
  };

  const handleScheduleShutdown = (label: string, seconds: number) => {
    Alert.alert(
      `Выключение через ${label}?`,
      'Вы сможете отменить таймер в любой момент до выключения.',
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Запланировать',
          style: 'destructive',
          onPress: () => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
            sendCommand('system_shutdown', { delay_seconds: seconds });
          },
        },
      ]
    );
  };

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>Управление Legion</Text>
          <Text style={styles.subtitle}>Охлаждение, питание, звук и медиа</Text>
        </View>
        <StatusBadge status={status} latencyMs={latencyMs} onPress={onOpenConnect} />
      </View>

      {/* Thermal / Performance Modes */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <Text style={styles.cardTitle}>Режим производительности</Text>
          <View
            style={[
              styles.backendBadge,
              {
                borderColor: lltAvailable ? 'rgba(0, 212, 255, 0.4)' : COLORS.borderLight,
                backgroundColor: lltAvailable ? COLORS.cyanSoft : COLORS.surfaceElevated,
              },
            ]}
          >
            <Text
              style={[
                styles.backendBadgeText,
                { color: lltAvailable ? COLORS.cyan : COLORS.textSecondary },
              ]}
            >
              {lltAvailable ? 'LLT CLI' : 'Windows powercfg'}
            </Text>
          </View>
        </View>

        <View style={styles.modesGrid}>
          {MODES.map((modeKey) => {
            const meta = MODE_META[modeKey];
            const isActive = activeMode === modeKey;
            return (
              <Pressable
                key={modeKey}
                onPress={() => handleSelectMode(modeKey)}
                style={({ pressed }) => [
                  styles.modeTile,
                  isActive && {
                    backgroundColor: meta.softBg,
                    borderColor: meta.color,
                  },
                  pressed && { opacity: 0.8 },
                ]}
              >
                <View
                  style={[
                    styles.modeIconRing,
                    {
                      borderColor: isActive ? meta.color : COLORS.borderLight,
                      backgroundColor: isActive ? `${meta.color}25` : COLORS.bg,
                    },
                  ]}
                >
                  <Ionicons
                    name={meta.icon as keyof typeof Ionicons.glyphMap}
                    size={22}
                    color={isActive ? meta.color : COLORS.textSecondary}
                  />
                </View>
                <Text
                  style={[styles.modeName, isActive && { color: meta.color }]}
                  numberOfLines={1}
                >
                  {meta.label}
                </Text>
                <Text style={styles.modeSub}>{meta.subtitle}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Battery Conservation Mode (80%) */}
      <View style={styles.card}>
        <View style={styles.conservationRow}>
          <View style={styles.conservationIconBox}>
            <Ionicons
              name="shield-checkmark-outline"
              size={22}
              color={conservationOn ? COLORS.green : COLORS.textSecondary}
            />
          </View>
          <View style={styles.conservationTextWrap}>
            <Text style={styles.cardTitle}>Conservation Mode (80%)</Text>
            <Text style={styles.cardDesc}>
              {lltAvailable
                ? 'Ограничивает заряд АКБ для защиты от износа при работе от сети'
                : 'Требуется Lenovo Legion Toolkit с включённым CLI'}
            </Text>
          </View>
          <Switch
            value={conservationOn}
            onValueChange={handleConservationToggle}
            trackColor={{ false: '#263047', true: 'rgba(16, 185, 129, 0.45)' }}
            thumbColor={conservationOn ? COLORS.green : '#94A3B8'}
          />
        </View>
      </View>

      {/* Volume Control */}
      <View style={styles.card}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.titleIconRow}>
            <Ionicons
              name={isMuted ? 'volume-mute-outline' : 'volume-high-outline'}
              size={19}
              color={isMuted ? COLORS.red : COLORS.cyan}
            />
            <Text style={styles.cardTitle}>Громкость звука</Text>
          </View>
          <Text style={[styles.volReadout, isMuted && { color: COLORS.red }]}>
            {isMuted ? 'MUTE' : `${Math.round(localVol)}%`}
          </Text>
        </View>

        <Slider
          style={styles.slider}
          minimumValue={0}
          maximumValue={100}
          step={1}
          value={localVol}
          minimumTrackTintColor={isMuted ? COLORS.red : COLORS.cyan}
          maximumTrackTintColor="#242C40"
          thumbTintColor={COLORS.white}
          onSlidingStart={() => setDraggingVol(true)}
          onValueChange={(v) => setLocalVol(Math.round(v))}
          onSlidingComplete={(v) => {
            const rounded = Math.round(v);
            setLocalVol(rounded);
            setDraggingVol(false);
            sendCommand('volume_set', { level: rounded }, true);
          }}
        />

        <View style={styles.volBtnRow}>
          <Pressable
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              sendCommand('volume_down', { step: 5 }, true);
            }}
            style={({ pressed }) => [styles.smallActionBtn, pressed && styles.pressed]}
          >
            <Ionicons name="remove" size={20} color={COLORS.textPrimary} />
            <Text style={styles.smallActionText}>-5%</Text>
          </Pressable>

          <Pressable
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              sendCommand('volume_mute');
            }}
            style={({ pressed }) => [
              styles.smallActionBtn,
              isMuted && { backgroundColor: COLORS.redSoft, borderColor: COLORS.red },
              pressed && styles.pressed,
            ]}
          >
            <Ionicons
              name={isMuted ? 'volume-mute' : 'volume-off-outline'}
              size={18}
              color={isMuted ? COLORS.red : COLORS.textPrimary}
            />
            <Text style={[styles.smallActionText, isMuted && { color: COLORS.red }]}>
              {isMuted ? 'Вкл. звук' : 'Мут'}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => {
              Haptics.selectionAsync().catch(() => {});
              sendCommand('volume_up', { step: 5 }, true);
            }}
            style={({ pressed }) => [styles.smallActionBtn, pressed && styles.pressed]}
          >
            <Ionicons name="add" size={20} color={COLORS.textPrimary} />
            <Text style={styles.smallActionText}>+5%</Text>
          </Pressable>
        </View>
      </View>

      {/* Media Player */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Медиаплеер</Text>
        <View style={styles.mediaRow}>
          <Pressable
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              sendCommand('media_prev');
            }}
            style={({ pressed }) => [styles.mediaBtn, pressed && styles.pressed]}
          >
            <Ionicons name="play-skip-back" size={22} color={COLORS.textPrimary} />
          </Pressable>

          <Pressable
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
              sendCommand('media_play_pause');
            }}
            style={({ pressed }) => [styles.mediaPlayBtn, pressed && { opacity: 0.85 }]}
          >
            <Ionicons name="play-outline" size={22} color={COLORS.bg} />
            <Text style={styles.mediaPlayDivider}>/</Text>
            <Ionicons name="pause-outline" size={22} color={COLORS.bg} />
          </Pressable>

          <Pressable
            onPress={() => {
              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              sendCommand('media_next');
            }}
            style={({ pressed }) => [styles.mediaBtn, pressed && styles.pressed]}
          >
            <Ionicons name="play-skip-forward" size={22} color={COLORS.textPrimary} />
          </Pressable>
        </View>
      </View>

      {/* PC Power Controls */}
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Питание и безопасность ПК</Text>

        <View style={styles.powerRow}>
          <Pressable
            onPress={handleLock}
            style={({ pressed }) => [styles.powerBtn, pressed && styles.pressed]}
          >
            <Ionicons name="lock-closed-outline" size={21} color={COLORS.cyan} />
            <Text style={styles.powerBtnLabel}>Блокировка</Text>
          </Pressable>

          <Pressable
            onPress={handleSleep}
            style={({ pressed }) => [styles.powerBtn, pressed && styles.pressed]}
          >
            <Ionicons name="moon-outline" size={21} color={COLORS.purple} />
            <Text style={styles.powerBtnLabel}>Сон</Text>
          </Pressable>
        </View>

        <Text style={styles.timerHeading}>Таймер выключения</Text>

        {shutdownRem != null && shutdownRem > 0 ? (
          <View style={styles.countdownBox}>
            <View style={styles.countdownLeft}>
              <Ionicons name="timer-outline" size={20} color={COLORS.red} />
              <Text style={styles.countdownText}>
                Выключение через {formatCountdown(shutdownRem)}
              </Text>
            </View>
            <Pressable
              onPress={() => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                sendCommand('system_shutdown_cancel');
              }}
              style={styles.cancelTimerBtn}
            >
              <Text style={styles.cancelTimerText}>Отменить</Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.timerGrid}>
            {SHUTDOWN_PRESETS.map((preset) => (
              <Pressable
                key={preset.seconds}
                onPress={() => handleScheduleShutdown(preset.label, preset.seconds)}
                style={({ pressed }) => [styles.timerChip, pressed && styles.pressed]}
              >
                <Ionicons name="power-outline" size={14} color={COLORS.red} />
                <Text style={styles.timerChipText}>{preset.label}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: COLORS.bg },
  content: {
    padding: 16,
    paddingBottom: 112,
    gap: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  title: {
    color: COLORS.textPrimary,
    fontSize: 20,
    fontWeight: '900',
  },
  subtitle: {
    color: COLORS.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 16,
    gap: 12,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardTitle: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '800',
  },
  cardDesc: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  backendBadge: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  backendBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  modesGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  modeTile: {
    flex: 1,
    backgroundColor: COLORS.bg,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 15,
    paddingVertical: 14,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 6,
  },
  modeIconRing: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeName: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '800',
  },
  modeSub: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  conservationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  conservationIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  conservationTextWrap: {
    flex: 1,
  },
  volReadout: {
    color: COLORS.cyan,
    fontSize: 16,
    fontWeight: '900',
  },
  slider: {
    width: '100%',
    height: 36,
  },
  volBtnRow: {
    flexDirection: 'row',
    gap: 10,
  },
  smallActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    borderRadius: 12,
    paddingVertical: 11,
  },
  smallActionText: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  mediaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  mediaBtn: {
    flex: 1,
    height: 52,
    borderRadius: 14,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mediaPlayBtn: {
    flex: 1.4,
    height: 52,
    borderRadius: 14,
    backgroundColor: COLORS.cyan,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  mediaPlayDivider: {
    color: COLORS.bg,
    fontSize: 16,
    fontWeight: '900',
    marginHorizontal: 2,
  },
  powerRow: {
    flexDirection: 'row',
    gap: 10,
  },
  powerBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    borderRadius: 14,
    paddingVertical: 14,
  },
  powerBtnLabel: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '800',
  },
  timerHeading: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 2,
  },
  timerGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  timerChip: {
    flexGrow: 1,
    minWidth: '22%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: 'rgba(255, 42, 75, 0.32)',
    borderRadius: 11,
    paddingVertical: 10,
    paddingHorizontal: 8,
  },
  timerChipText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  countdownBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.redSoft,
    borderWidth: 1,
    borderColor: COLORS.red,
    borderRadius: 12,
    padding: 12,
  },
  countdownLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  countdownText: {
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '800',
  },
  cancelTimerBtn: {
    backgroundColor: COLORS.red,
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  cancelTimerText: {
    color: COLORS.white,
    fontSize: 12,
    fontWeight: '800',
  },
  pressed: {
    backgroundColor: COLORS.surfacePressed,
  },
});
