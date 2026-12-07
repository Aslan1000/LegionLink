import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions, BarcodeScanningResult } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { useLegion } from '../context/LegionContext';
import { COLORS } from '../theme';
import { ConnectionMode, PCProfile } from '../types';

interface ConnectScreenProps {
  onConnected?: () => void;
}

function parseQrPayload(raw: string): PCProfile | null {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed);
      const ip = String(obj.ip || obj.host || '').trim();
      const port = Number(obj.port || 8765);
      const token = String(obj.token || obj.pin || '').trim();
      const name = obj.name ? String(obj.name) : undefined;
      const remoteUrl = obj.remote_url ? String(obj.remote_url).trim() : undefined;
      if ((ip || remoteUrl) && token) {
        return { ip, port, token, name, remoteUrl, mode: 'auto' };
      }
    } catch {
      return null;
    }
  }

  if (trimmed.toLowerCase().startsWith('legionlink://')) {
    try {
      const normalized = trimmed.replace(/^legionlink:\/\//i, 'http://');
      const u = new URL(normalized);
      const ip = u.hostname;
      const port = Number(u.port || 8765);
      const token = u.searchParams.get('token') || '';
      const name = u.searchParams.get('name') || undefined;
      const remoteUrl = u.searchParams.get('remote_url') || undefined;
      if ((ip || remoteUrl) && token) {
        return { ip, port, token, name, remoteUrl, mode: 'auto' };
      }
    } catch {
      return null;
    }
  }
  return null;
}

const MODE_OPTIONS: Array<{ key: ConnectionMode; label: string; icon: keyof typeof Ionicons.glyphMap }> = [
  { key: 'auto', label: 'Авто', icon: 'sparkles-outline' },
  { key: 'lan', label: 'Wi-Fi', icon: 'wifi-outline' },
  { key: 'internet', label: 'Интернет', icon: 'globe-outline' },
];

export const ConnectScreen: React.FC<ConnectScreenProps> = ({ onConnected }) => {
  const {
    status,
    activeTransport,
    errorMessage,
    savedProfile,
    connect,
    disconnect,
    forgetSavedProfile,
    showToast,
  } = useLegion();

  const [tabMode, setTabMode] = useState<'qr' | 'manual'>('qr');
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [ip, setIp] = useState(savedProfile?.ip || '');
  const [port, setPort] = useState(String(savedProfile?.port || 8765));
  const [remoteUrl, setRemoteUrl] = useState(savedProfile?.remoteUrl || '');
  const [token, setToken] = useState(savedProfile?.token || '');
  const [connMode, setConnMode] = useState<ConnectionMode>(savedProfile?.mode || 'auto');

  useEffect(() => {
    if (savedProfile) {
      if (!ip && savedProfile.ip) setIp(savedProfile.ip);
      if (!remoteUrl && savedProfile.remoteUrl) setRemoteUrl(savedProfile.remoteUrl);
      if (!token && savedProfile.token) setToken(savedProfile.token);
      setPort(String(savedProfile.port || 8765));
      if (savedProfile.mode) setConnMode(savedProfile.mode);
    }
  }, [savedProfile]);

  useEffect(() => {
    if (status === 'connected' && onConnected) {
      onConnected();
    }
  }, [status, onConnected]);

  const handleBarcodeScanned = (result: BarcodeScanningResult) => {
    if (scanned) return;
    const parsed = parseQrPayload(result.data);
    if (!parsed) {
      setScanned(true);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      showToast('Этот QR-код не относится к LegionLink', false);
      setTimeout(() => setScanned(false), 1800);
      return;
    }

    setScanned(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
    setIp(parsed.ip);
    setPort(String(parsed.port));
    setRemoteUrl(parsed.remoteUrl || '');
    setToken(parsed.token);
    setConnMode('auto');
    connect(parsed);
  };

  const handleManualSubmit = () => {
    const cleanIp = ip.trim();
    const cleanRemote = remoteUrl.trim().replace(/\/+$/, '');
    const cleanToken = token.trim();
    const cleanPort = parseInt(port.trim(), 10) || 8765;

    if (!cleanIp && !cleanRemote) {
      showToast('Введите локальный IP или Интернет-адрес (Cloudflare URL)', false);
      return;
    }
    if (cleanToken.length < 6) {
      showToast('Введите 6-значный PIN-код безопасности', false);
      return;
    }

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    connect({
      ip: cleanIp,
      port: cleanPort,
      remoteUrl: cleanRemote || undefined,
      token: cleanToken,
      mode: connMode,
    });
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {/* Header Branding */}
        <View style={styles.brandRow}>
          <View style={styles.logoMark}>
            <Text style={styles.logoLetter}>L</Text>
            <View style={styles.logoAccentDot} />
          </View>
          <View style={{ flex: 1 }}>
            <View style={styles.brandTitleRow}>
              <Text style={styles.brandWhite}>LEGION</Text>
              <Text style={styles.brandCyan}>LINK</Text>
            </View>
            <Text style={styles.brandSub}>Доступ по Wi-Fi и через Интернет из любой точки мира</Text>
          </View>
        </View>

        {/* Mode Switcher */}
        <View style={styles.segmentWrap}>
          <Pressable
            onPress={() => {
              setTabMode('qr');
              setScanned(false);
            }}
            style={[styles.segmentBtn, tabMode === 'qr' && styles.segmentBtnActive]}
          >
            <Ionicons
              name="qr-code-outline"
              size={17}
              color={tabMode === 'qr' ? COLORS.cyan : COLORS.textSecondary}
            />
            <Text style={[styles.segmentText, tabMode === 'qr' && styles.segmentTextActive]}>
              QR-сканер
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setTabMode('manual')}
            style={[styles.segmentBtn, tabMode === 'manual' && styles.segmentBtnActive]}
          >
            <Ionicons
              name="globe-outline"
              size={17}
              color={tabMode === 'manual' ? COLORS.cyan : COLORS.textSecondary}
            />
            <Text style={[styles.segmentText, tabMode === 'manual' && styles.segmentTextActive]}>
              Вручную / Интернет
            </Text>
          </Pressable>
        </View>

        {/* Error Alert */}
        {errorMessage && (
          <View style={styles.errorBox}>
            <Ionicons name="warning-outline" size={18} color={COLORS.red} />
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        )}

        {/* QR Scanner Panel */}
        {tabMode === 'qr' ? (
          <View style={styles.card}>
            {!permission ? (
              <View style={styles.cameraFallback}>
                <ActivityIndicator color={COLORS.cyan} />
                <Text style={styles.fallbackText}>Проверка прав доступа к камере...</Text>
              </View>
            ) : !permission.granted ? (
              <View style={styles.cameraFallback}>
                <Ionicons name="camera-outline" size={44} color={COLORS.cyan} />
                <Text style={styles.fallbackTitle}>Нужен доступ к камере</Text>
                <Text style={styles.fallbackText}>
                  Разрешите камеру, чтобы отсканировать QR-код из системного трея на ноутбуке (сразу сохраняет и Wi-Fi, и Интернет-адрес).
                </Text>
                <Pressable onPress={requestPermission} style={styles.primaryBtn}>
                  <Text style={styles.primaryBtnText}>Разрешить камеру</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.cameraWrap}>
                <CameraView
                  style={styles.camera}
                  facing="back"
                  enableTorch={torchOn}
                  barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                  onBarcodeScanned={scanned ? undefined : handleBarcodeScanned}
                />
                <View style={styles.reticleOverlay} pointerEvents="none">
                  <View style={styles.reticleBox}>
                    <View style={[styles.corner, styles.cornerTL]} />
                    <View style={[styles.corner, styles.cornerTR]} />
                    <View style={[styles.corner, styles.cornerBL]} />
                    <View style={[styles.corner, styles.cornerBR]} />
                  </View>
                </View>

                <View style={styles.cameraControls}>
                  <Pressable
                    onPress={() => setTorchOn((v) => !v)}
                    style={[styles.camActionBtn, torchOn && styles.camActionBtnActive]}
                  >
                    <Ionicons
                      name={torchOn ? 'flashlight' : 'flashlight-outline'}
                      size={18}
                      color={torchOn ? COLORS.bg : COLORS.textPrimary}
                    />
                  </Pressable>
                  {scanned && (
                    <Pressable onPress={() => setScanned(false)} style={styles.rescanPill}>
                      <Ionicons name="refresh" size={15} color={COLORS.cyan} />
                      <Text style={styles.rescanText}>Сканировать снова</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            )}
            <Text style={styles.hintText}>
              Один QR-код сохраняет локальный Wi-Fi и Cloudflare Интернет-туннель — вне дома iPhone переключится на 4G/5G автоматически!
            </Text>
          </View>
        ) : (
          /* Manual + Internet Entry Panel */
          <View style={styles.card}>
            <Text style={styles.inputLabel}>РЕЖИМ ПОДКЛЮЧЕНИЯ</Text>
            <View style={styles.connModeRow}>
              {MODE_OPTIONS.map((opt) => {
                const active = connMode === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setConnMode(opt.key);
                    }}
                    style={[styles.connModeChip, active && styles.connModeChipActive]}
                  >
                    <Ionicons
                      name={opt.icon}
                      size={15}
                      color={active ? COLORS.cyan : COLORS.textSecondary}
                    />
                    <Text style={[styles.connModeText, active && styles.connModeTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text style={styles.inputLabel}>ИНТЕРНЕТ-АДРЕС (CLOUDFLARE / 4G / 5G)</Text>
            <TextInput
              value={remoteUrl}
              onChangeText={setRemoteUrl}
              placeholder="https://xxxx.trycloudflare.com"
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              style={styles.input}
            />

            <Text style={styles.inputLabel}>ЛОКАЛЬНЫЙ IP-АДРЕС ПК (WI-FI)</Text>
            <TextInput
              value={ip}
              onChangeText={setIp}
              placeholder="192.168.0.13"
              placeholderTextColor={COLORS.textMuted}
              keyboardType="numbers-and-punctuation"
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.input}
            />

            <View style={styles.rowInputs}>
              <View style={styles.portWrap}>
                <Text style={styles.inputLabel}>ПОРТ</Text>
                <TextInput
                  value={port}
                  onChangeText={setPort}
                  placeholder="8765"
                  placeholderTextColor={COLORS.textMuted}
                  keyboardType="number-pad"
                  style={styles.input}
                />
              </View>
              <View style={styles.pinWrap}>
                <Text style={styles.inputLabel}>PIN-ТОКЕН (6 ЦИФР)</Text>
                <TextInput
                  value={token}
                  onChangeText={(t) => setToken(t.replace(/[^0-9]/g, '').slice(0, 6))}
                  placeholder="704086"
                  placeholderTextColor={COLORS.textMuted}
                  keyboardType="number-pad"
                  maxLength={6}
                  style={[styles.input, styles.pinInput]}
                />
              </View>
            </View>

            <Pressable
              onPress={handleManualSubmit}
              disabled={status === 'connecting'}
              style={({ pressed }) => [
                styles.primaryBtn,
                pressed && { opacity: 0.85 },
                status === 'connecting' && { opacity: 0.65 },
              ]}
            >
              {status === 'connecting' ? (
                <ActivityIndicator color={COLORS.bg} />
              ) : (
                <>
                  <Ionicons name="link-outline" size={19} color={COLORS.bg} />
                  <Text style={styles.primaryBtnText}>Подключиться к ПК</Text>
                </>
              )}
            </Pressable>
          </View>
        )}

        {/* Saved PC Quick Connect Card */}
        {savedProfile && (
          <View style={styles.savedCard}>
            <View style={styles.savedHeader}>
              <View style={styles.savedTitleRow}>
                <Ionicons name="laptop-outline" size={18} color={COLORS.cyan} />
                <Text style={styles.savedTitle}>
                  {savedProfile.name || 'Сохранённый ноутбук Legion'}
                </Text>
              </View>
              <Pressable onPress={forgetSavedProfile} hitSlop={8}>
                <Ionicons name="trash-outline" size={17} color={COLORS.textMuted} />
              </Pressable>
            </View>

            {savedProfile.ip ? (
              <Text style={styles.savedMeta}>
                Wi-Fi: {savedProfile.ip}:{savedProfile.port} · PIN {savedProfile.token.slice(0, 2)}••••
              </Text>
            ) : null}

            {savedProfile.remoteUrl ? (
              <Text style={styles.savedRemote} numberOfLines={1}>
                🌐 {savedProfile.remoteUrl.replace(/^https?:\/\//i, '')}
              </Text>
            ) : null}

            <View style={styles.savedActionsRow}>
              {status === 'connected' ? (
                <Pressable onPress={disconnect} style={[styles.disconnectBtn, { flex: 1 }]}>
                  <Ionicons name="power-outline" size={16} color={COLORS.red} />
                  <Text style={styles.disconnectText}>
                    Отключить ({activeTransport === 'internet' ? 'Интернет' : 'Wi-Fi'})
                  </Text>
                </Pressable>
              ) : (
                <>
                  <Pressable
                    onPress={() => connect({ ...savedProfile, mode: 'auto' })}
                    style={[styles.quickReconnectBtn, { flex: 1 }]}
                  >
                    <Ionicons name="flash-outline" size={16} color={COLORS.cyan} />
                    <Text style={styles.quickReconnectText}>Подключиться</Text>
                  </Pressable>

                  {savedProfile.remoteUrl ? (
                    <Pressable
                      onPress={() => connect({ ...savedProfile, mode: 'internet' })}
                      style={styles.webQuickBtn}
                    >
                      <Ionicons name="globe-outline" size={16} color={COLORS.green} />
                      <Text style={styles.webQuickText}>4G / Web</Text>
                    </Pressable>
                  ) : null}
                </>
              )}
            </View>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: COLORS.bg },
  scrollContent: {
    padding: 18,
    paddingBottom: 110,
    gap: 16,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginTop: 6,
  },
  logoMark: {
    width: 46,
    height: 46,
    borderRadius: 13,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.cyan,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoLetter: {
    color: COLORS.white,
    fontSize: 24,
    fontWeight: '900',
  },
  logoAccentDot: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 7,
    height: 7,
    borderRadius: 2,
    backgroundColor: COLORS.red,
  },
  brandTitleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  brandWhite: {
    color: COLORS.white,
    fontSize: 22,
    fontWeight: '900',
    letterSpacing: 1.5,
  },
  brandCyan: {
    color: COLORS.cyan,
    fontSize: 22,
    fontWeight: '900',
    letterSpacing: 1.5,
  },
  brandSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  segmentWrap: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    padding: 4,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingVertical: 11,
    borderRadius: 10,
  },
  segmentBtnActive: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: 'rgba(0, 212, 255, 0.35)',
  },
  segmentText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '700',
  },
  segmentTextActive: {
    color: COLORS.textPrimary,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: COLORS.redSoft,
    borderWidth: 1,
    borderColor: 'rgba(255, 42, 75, 0.45)',
    borderRadius: 12,
    padding: 12,
  },
  errorText: {
    color: '#FDA4AF',
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 16,
    gap: 11,
  },
  connModeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 4,
  },
  connModeChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    borderRadius: 10,
    paddingVertical: 9,
  },
  connModeChipActive: {
    backgroundColor: COLORS.cyanSoft,
    borderColor: COLORS.cyan,
  },
  connModeText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  connModeTextActive: {
    color: COLORS.cyan,
  },
  cameraWrap: {
    height: 290,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#000',
    position: 'relative',
  },
  camera: {
    flex: 1,
  },
  reticleOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reticleBox: {
    width: 200,
    height: 200,
    position: 'relative',
  },
  corner: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderColor: COLORS.cyan,
  },
  cornerTL: { top: 0, left: 0, borderTopWidth: 3.5, borderLeftWidth: 3.5, borderTopLeftRadius: 8 },
  cornerTR: { top: 0, right: 0, borderTopWidth: 3.5, borderRightWidth: 3.5, borderTopRightRadius: 8 },
  cornerBL: { bottom: 0, left: 0, borderBottomWidth: 3.5, borderLeftWidth: 3.5, borderBottomLeftRadius: 8 },
  cornerBR: { bottom: 0, right: 0, borderBottomWidth: 3.5, borderRightWidth: 3.5, borderBottomRightRadius: 8 },
  cameraControls: {
    position: 'absolute',
    bottom: 12,
    left: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  camActionBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(11, 13, 18, 0.78)',
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  camActionBtnActive: {
    backgroundColor: COLORS.cyan,
    borderColor: COLORS.cyan,
  },
  rescanPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(11, 13, 18, 0.85)',
    borderWidth: 1,
    borderColor: COLORS.cyan,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
  },
  rescanText: {
    color: COLORS.cyan,
    fontSize: 12,
    fontWeight: '700',
  },
  cameraFallback: {
    height: 240,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 16,
  },
  fallbackTitle: {
    color: COLORS.textPrimary,
    fontSize: 16,
    fontWeight: '800',
  },
  fallbackText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  hintText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 17,
  },
  inputLabel: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
    marginBottom: 4,
  },
  input: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 11,
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '600',
  },
  rowInputs: {
    flexDirection: 'row',
    gap: 10,
  },
  portWrap: { flex: 1 },
  pinWrap: { flex: 1.6 },
  pinInput: {
    letterSpacing: 4,
    color: COLORS.cyan,
    fontWeight: '800',
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.cyan,
    borderRadius: 13,
    paddingVertical: 14,
    paddingHorizontal: 20,
    marginTop: 4,
  },
  primaryBtnText: {
    color: COLORS.bg,
    fontSize: 15,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  savedCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 15,
    gap: 7,
  },
  savedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  savedTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  savedTitle: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '800',
  },
  savedMeta: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  savedRemote: {
    color: COLORS.green,
    fontSize: 12,
    fontWeight: '700',
  },
  savedActionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
  },
  quickReconnectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: COLORS.cyanSoft,
    borderWidth: 1,
    borderColor: 'rgba(0, 212, 255, 0.4)',
    borderRadius: 11,
    paddingVertical: 11,
  },
  quickReconnectText: {
    color: COLORS.cyan,
    fontSize: 14,
    fontWeight: '800',
  },
  webQuickBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.greenSoft,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.45)',
    borderRadius: 11,
    paddingVertical: 11,
    paddingHorizontal: 14,
  },
  webQuickText: {
    color: COLORS.green,
    fontSize: 13,
    fontWeight: '800',
  },
  disconnectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: COLORS.redSoft,
    borderWidth: 1,
    borderColor: 'rgba(255, 42, 75, 0.4)',
    borderRadius: 11,
    paddingVertical: 11,
  },
  disconnectText: {
    color: COLORS.red,
    fontSize: 14,
    fontWeight: '800',
  },
});
