import React, { useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { CircularGauge } from '../components/CircularGauge';
import { ProgressBar } from '../components/ProgressBar';
import { StatusBadge } from '../components/StatusBadge';
import { useLegion } from '../context/LegionContext';
import { COLORS, getLoadColor, getTempColor, MODE_META, PowerMode } from '../theme';

interface DashboardScreenProps {
  onOpenConnect: () => void;
}

function shortCpuName(full: string): string {
  return full
    .replace(/\(R\)|\(TM\)|Processor|CPU/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function shortGpuName(full: string): string {
  return full
    .replace(/NVIDIA\s+GeForce\s+/i, '')
    .replace(/\s+Laptop\s+GPU/i, ' Laptop')
    .trim();
}

function formatMinutes(mins: number | null): string {
  if (mins == null || mins <= 0) return '';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `~${h} ч ${m} мин` : `~${m} мин`;
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({ onOpenConnect }) => {
  const { status, hostName, latencyMs, telemetry, sendCommand } = useLegion();
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = () => {
    setRefreshing(true);
    sendCommand('refresh_telemetry', {}, true);
    setTimeout(() => setRefreshing(false), 600);
  };

  const modeKey = (telemetry?.power.power_mode || 'balanced') as PowerMode;
  const activeModeMeta = MODE_META[modeKey] || MODE_META.balanced;

  const cpuTemp = telemetry?.cpu.temperature_c ?? null;
  const cpuUsage = telemetry?.cpu.usage_percent ?? 0;
  const gpuTemp = telemetry?.gpu.temperature_c ?? null;
  const gpuUsage = telemetry?.gpu.usage_percent ?? 0;
  const ram = telemetry?.ram;
  const battery = telemetry?.battery;
  const display = telemetry?.display;

  const powerBadgeColor =
    battery?.power_source === 'battery'
      ? COLORS.amber
      : battery?.power_source === 'usb_c'
      ? COLORS.blue
      : COLORS.green;

  const powerBadgeIcon: keyof typeof Ionicons.glyphMap =
    battery?.power_source === 'battery'
      ? 'battery-half-outline'
      : battery?.power_source === 'usb_c'
      ? 'flash-outline'
      : 'power-outline';

  return (
    <ScrollView
      style={styles.flex}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={handleRefresh}
          tintColor={COLORS.cyan}
        />
      }
    >
      {/* Top Bar */}
      <View style={styles.header}>
        <Pressable onPress={onOpenConnect} style={styles.headerLeft}>
          <View style={styles.hostSwitcherRow}>
            <Text style={styles.hostTitle} numberOfLines={1}>
              {hostName}
            </Text>
            <Ionicons name="chevron-down" size={16} color={COLORS.cyan} />
          </View>
          <View style={styles.modeTagRow}>
            <View style={[styles.modeDot, { backgroundColor: activeModeMeta.color }]} />
            <Text style={[styles.modeTagText, { color: activeModeMeta.color }]}>
              {activeModeMeta.label.toUpperCase()}
            </Text>
            {display?.refresh_rate_hz ? (
              <Text style={styles.hzPill}> · {display.refresh_rate_hz} Гц</Text>
            ) : null}
          </View>
        </Pressable>

        <StatusBadge status={status} latencyMs={latencyMs} onPress={onOpenConnect} />
      </View>

      {!telemetry ? (
        <View style={styles.emptyCard}>
          <Ionicons name="hardware-chip-outline" size={44} color={COLORS.cyan} />
          <Text style={styles.emptyTitle}>
            {status === 'connected' ? 'Получение телеметрии...' : 'ПК не подключён'}
          </Text>
          <Text style={styles.emptySub}>
            Подключитесь к LegionLink PC Agent по QR-коду, чтобы видеть живые датчики CPU, GPU, ОЗУ и питания.
          </Text>
          {status !== 'connected' && (
            <Pressable onPress={onOpenConnect} style={styles.connectCta}>
              <Ionicons name="qr-code-outline" size={17} color={COLORS.bg} />
              <Text style={styles.connectCtaText}>Подключить ПК</Text>
            </Pressable>
          )}
        </View>
      ) : (
        <>
          {/* CPU & GPU Hero Gauges */}
          <View style={styles.gaugeRow}>
            {/* CPU Card */}
            <View style={styles.gaugeCard}>
              <View style={styles.gaugeCardHeader}>
                <Text style={styles.chipLabel}>CPU</Text>
                {telemetry.cpu.freq_mhz ? (
                  <Text style={styles.chipMetric}>
                    {(telemetry.cpu.freq_mhz / 1000).toFixed(2)} ГГц
                  </Text>
                ) : null}
              </View>

              <CircularGauge
                size={128}
                percent={cpuUsage}
                accentColor={getLoadColor(cpuUsage)}
                tempColor={getTempColor(cpuTemp)}
                primaryText={cpuTemp != null ? `${Math.round(cpuTemp)}°C` : `${Math.round(cpuUsage)}%`}
                secondaryText={cpuTemp != null ? `LOAD ${Math.round(cpuUsage)}%` : 'CPU LOAD'}
              />

              <Text style={styles.hardwareName} numberOfLines={2}>
                {shortCpuName(telemetry.cpu.name)}
              </Text>
              {cpuTemp == null && (
                <Text style={styles.sensorHint}>Запустите LHM для °C</Text>
              )}
            </View>

            {/* GPU Card */}
            <View style={styles.gaugeCard}>
              <View style={styles.gaugeCardHeader}>
                <Text style={[styles.chipLabel, { color: COLORS.red }]}>GPU</Text>
                {telemetry.gpu.power_w != null ? (
                  <Text style={styles.chipMetric}>{Math.round(telemetry.gpu.power_w)} Вт</Text>
                ) : null}
              </View>

              <CircularGauge
                size={128}
                percent={gpuUsage}
                accentColor={telemetry.gpu.available ? COLORS.red : COLORS.textMuted}
                tempColor={getTempColor(gpuTemp)}
                primaryText={
                  gpuTemp != null
                    ? `${Math.round(gpuTemp)}°C`
                    : telemetry.gpu.available
                    ? `${Math.round(gpuUsage)}%`
                    : 'SLEEP'
                }
                secondaryText={
                  telemetry.gpu.available ? `LOAD ${Math.round(gpuUsage)}%` : 'HYBRID iGPU'
                }
              />

              <Text style={styles.hardwareName} numberOfLines={2}>
                {shortGpuName(telemetry.gpu.name)}
              </Text>
              {telemetry.gpu.available && telemetry.gpu.vram_total_gb > 0 && (
                <Text style={styles.sensorHint}>
                  VRAM {telemetry.gpu.vram_used_gb.toFixed(1)} / {telemetry.gpu.vram_total_gb.toFixed(0)} ГБ
                </Text>
              )}
            </View>
          </View>

          {/* RAM Card */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={styles.cardTitleRow}>
                <Ionicons name="server-outline" size={18} color={COLORS.cyan} />
                <Text style={styles.cardTitle}>Оперативная память (ОЗУ)</Text>
              </View>
              <Text style={styles.bigPercent}>{Math.round(ram?.percent ?? 0)}%</Text>
            </View>

            <ProgressBar
              percent={ram?.percent ?? 0}
              color={(ram?.percent ?? 0) >= 85 ? COLORS.red : COLORS.cyan}
              height={10}
            />

            <View style={styles.metaRow}>
              <Text style={styles.metaText}>
                Занято: <Text style={styles.metaHighlight}>{ram?.used_gb.toFixed(1)} ГБ</Text> из{' '}
                {ram?.total_gb.toFixed(1)} ГБ
              </Text>
              <Text style={styles.metaText}>Свободно: {ram?.available_gb.toFixed(1)} ГБ</Text>
            </View>
          </View>

          {/* Battery & Power Card */}
          <View style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={styles.cardTitleRow}>
                <Ionicons name="battery-charging-outline" size={19} color={powerBadgeColor} />
                <Text style={styles.cardTitle}>Батарея и питание</Text>
              </View>
              <Text style={[styles.bigPercent, { color: powerBadgeColor }]}>
                {battery?.percent ?? 100}%
              </Text>
            </View>

            <ProgressBar
              percent={battery?.percent ?? 100}
              color={
                (battery?.percent ?? 100) <= 20 && !battery?.plugged_in
                  ? COLORS.red
                  : powerBadgeColor
              }
              height={9}
            />

            <View style={styles.powerBadgesRow}>
              <View
                style={[
                  styles.infoPill,
                  { borderColor: `${powerBadgeColor}55`, backgroundColor: `${powerBadgeColor}1A` },
                ]}
              >
                <Ionicons name={powerBadgeIcon} size={14} color={powerBadgeColor} />
                <Text style={[styles.infoPillText, { color: powerBadgeColor }]}>
                  {battery?.power_source_label || 'От сети'}
                </Text>
              </View>

              {telemetry.power.conservation_mode && (
                <View
                  style={[
                    styles.infoPill,
                    { borderColor: 'rgba(16, 185, 129, 0.4)', backgroundColor: COLORS.greenSoft },
                  ]}
                >
                  <Ionicons name="shield-checkmark-outline" size={14} color={COLORS.green} />
                  <Text style={[styles.infoPillText, { color: COLORS.green }]}>Лимит 80%</Text>
                </View>
              )}

              {battery?.time_left_min ? (
                <View style={styles.infoPill}>
                  <Ionicons name="time-outline" size={14} color={COLORS.textSecondary} />
                  <Text style={styles.infoPillText}>{formatMinutes(battery.time_left_min)}</Text>
                </View>
              ) : null}
            </View>

            <View style={styles.divider} />

            <View style={styles.kvRow}>
              <Text style={styles.kvLabel}>План электропитания Windows</Text>
              <Text style={styles.kvValue} numberOfLines={1}>
                {telemetry.power.windows_plan}
              </Text>
            </View>
          </View>

          {/* Display & Audio Strip */}
          <View style={styles.stripRow}>
            <View style={styles.stripCard}>
              <Ionicons name="tv-outline" size={20} color={COLORS.cyan} />
              <Text style={styles.stripValue}>
                {display?.refresh_rate_hz ? `${display.refresh_rate_hz} Гц` : '—'}
              </Text>
              <Text style={styles.stripLabel}>
                {display?.width && display?.height
                  ? `${display.width}×${display.height}`
                  : 'Частота экрана'}
              </Text>
            </View>

            <View style={styles.stripCard}>
              <Ionicons
                name={telemetry.audio.muted ? 'volume-mute-outline' : 'volume-high-outline'}
                size={20}
                color={telemetry.audio.muted ? COLORS.red : COLORS.blue}
              />
              <Text style={styles.stripValue}>
                {telemetry.audio.muted
                  ? 'MUTE'
                  : telemetry.audio.volume != null
                  ? `${telemetry.audio.volume}%`
                  : '—'}
              </Text>
              <Text style={styles.stripLabel}>Громкость ПК</Text>
            </View>
          </View>
        </>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: COLORS.bg },
  content: {
    padding: 16,
    paddingBottom: 110,
    gap: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 2,
  },
  headerLeft: { flex: 1 },
  hostSwitcherRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  hostTitle: {
    color: COLORS.textPrimary,
    fontSize: 20,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  modeTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 3,
  },
  modeDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginRight: 6,
  },
  modeTagText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  hzPill: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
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
  connectCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.cyan,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 20,
    marginTop: 6,
  },
  connectCtaText: {
    color: COLORS.bg,
    fontSize: 14,
    fontWeight: '900',
  },
  gaugeRow: {
    flexDirection: 'row',
    gap: 12,
  },
  gaugeCard: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 14,
    alignItems: 'center',
    gap: 8,
  },
  gaugeCardHeader: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  chipLabel: {
    color: COLORS.cyan,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1.2,
  },
  chipMetric: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '700',
  },
  hardwareName: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
    marginTop: 2,
  },
  sensorHint: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 16,
    gap: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cardTitle: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '800',
  },
  bigPercent: {
    color: COLORS.cyan,
    fontSize: 18,
    fontWeight: '900',
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  metaText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  metaHighlight: {
    color: COLORS.textPrimary,
    fontWeight: '800',
  },
  powerBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  infoPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  infoPillText: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  divider: {
    height: 1,
    backgroundColor: COLORS.border,
  },
  kvRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  kvLabel: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  kvValue: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '800',
    flexShrink: 1,
    textAlign: 'right',
  },
  stripRow: {
    flexDirection: 'row',
    gap: 12,
  },
  stripCard: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 14,
    alignItems: 'center',
    gap: 4,
  },
  stripValue: {
    color: COLORS.textPrimary,
    fontSize: 18,
    fontWeight: '900',
    marginTop: 2,
  },
  stripLabel: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
});
