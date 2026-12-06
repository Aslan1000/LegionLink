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
import { PCProfile } from '../types';

interface ConnectScreenProps {
  onConnected?: () => void;
}

function parseQrPayload(raw: string): PCProfile | null {
  const trimmed = raw.trim();
  // 1. JSON payload from LegionLink pc-agent
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed);
      const ip = String(obj.ip || obj.host || '').trim();
      const port = Number(obj.port || 8765);
      const token = String(obj.token || obj.pin || '').trim();
      const name = obj.name ? String(obj.name) : undefined;
      if (ip && token) {
        return { ip, port, token, name };
      }
    } catch {
      return null;
    }
  }

  // 2. Fallback URI format: legionlink://192.168.0.13:8765?token=123456&name=LEGION
  if (trimmed.toLowerCase().startsWith('legionlink://')) {
    try {
      const normalized = trimmed.replace(/^legionlink:\/\//i, 'http://');
      const u = new URL(normalized);
      const ip = u.hostname;
      const port = Number(u.port || 8765);
      const token = u.searchParams.get('token') || '';
      const name = u.searchParams.get('name') || undefined;
      if (ip && token) {
        return { ip, port, token, name };
      }
    } catch {
      return null;
    }
  }
  return null;
}

export const ConnectScreen: React.FC<ConnectScreenProps> = ({ onConnected }) => {
  const {
    status,
    errorMessage,
    savedProfile,
    connect,
    disconnect,
    forgetSavedProfile,
    showToast,
  } = useLegion();

  const [mode, setMode] = useState<'qr' | 'manual'>('qr');
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [ip, setIp] = useState(savedProfile?.ip || '');
  const [port, setPort] = useState(String(savedProfile?.port || 8765));
  const [token, setToken] = useState(savedProfile?.token || '');

  useEffect(() => {
    if (savedProfile) {
      if (!ip) setIp(savedProfile.ip);
      if (!token) setToken(savedProfile.token);
      setPort(String(savedProfile.port || 8765));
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
    setToken(parsed.token);
    connect(parsed);
  };

  const handleManualSubmit = () => {
    const cleanIp = ip.trim();
    const cleanToken = token.trim();
    const cleanPort = parseInt(port.trim(), 10) || 8765;

    if (!cleanIp) {
      showToast('Введите локальный IP-адрес ПК', false);
      return;
    }
    if (cleanToken.length < 6) {
      showToast('Введите 6-значный PIN-код безопасности', false);
      return;
    }

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    connect({ ip: cleanIp, port: cleanPort, token: cleanToken });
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
          <View>
            <View style={styles.brandTitleRow}>
              <Text style={styles.brandWhite}>LEGION</Text>
              <Text style={styles.brandCyan}>LINK</Text>
            </View>
            <Text style={styles.brandSub}>Подключение к ПК по локальной Wi-Fi сети</Text>
          </View>
        </View>

        {/* Mode Switcher */}
        <View style={styles.segmentWrap}>
          <Pressable
            onPress={() => {
              setMode('qr');
              setScanned(false);
            }}
            style={[styles.segmentBtn, mode === 'qr' && styles.segmentBtnActive]}
          >
            <Ionicons
              name="qr-code-outline"
              size={17}
              color={mode === 'qr' ? COLORS.cyan : COLORS.textSecondary}
            />
            <Text style={[styles.segmentText, mode === 'qr' && styles.segmentTextActive]}>
              QR-сканер
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setMode('manual')}
            style={[styles.segmentBtn, mode === 'manual' && styles.segmentBtnActive]}
          >
            <Ionicons
              name="keypad-outline"
              size={17}
              color={mode === 'manual' ? COLORS.cyan : COLORS.textSecondary}
            />
            <Text style={[styles.segmentText, mode === 'manual' && styles.segmentTextActive]}>
              Вручную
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
        {mode === 'qr' ? (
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
                  Разрешите камеру, чтобы быстро отсканировать QR-код из системного трея на ноутбуке.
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
                {/* Neon Corner Reticle Overlay */}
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
              Откройте на ПК иконку LegionLink в трее → «Показать QR-код подключения»
            </Text>
          </View>
        ) : (
          /* Manual Entry Panel */
          <View style={styles.card}>
            <Text style={styles.inputLabel}>ЛОКАЛЬНЫЙ IP-АДРЕС ПК</Text>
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
                  placeholder="482915"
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

            <Text style={styles.savedMeta}>
              {savedProfile.ip}:{savedProfile.port} · PIN {savedProfile.token.slice(0, 2)}••••
            </Text>

            <View style={styles.savedActions}>
              {status === 'connected' ? (
                <Pressable onPress={disconnect} style={styles.disconnectBtn}>
                  <Ionicons name="power-outline" size={16} color={COLORS.red} />
                  <Text style={styles.disconnectText}>Отключиться</Text>
                </Pressable>
              ) : (
                <Pressable
                  onPress={() => connect(savedProfile)}
                  style={styles.quickReconnectBtn}
                >
                  <Ionicons name="flash-outline" size={16} color={COLORS.cyan} />
                  <Text style={styles.quickReconnectText}>Быстрое подключение</Text>
                </Pressable>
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
    gap: 8,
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
    fontSize: 14,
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
    gap: 12,
  },
  cameraWrap: {
    height: 300,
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
    width: 205,
    height: 205,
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
    height: 250,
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
    letterSpacing: 0.8,
    marginBottom: 5,
  },
  input: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: COLORS.textPrimary,
    fontSize: 16,
    fontWeight: '600',
  },
  rowInputs: {
    flexDirection: 'row',
    gap: 10,
  },
  portWrap: {
    flex: 1,
  },
  pinWrap: {
    flex: 1.6,
  },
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
    marginTop: 6,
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
    gap: 8,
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
    fontSize: 13,
    fontWeight: '600',
  },
  savedActions: {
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
