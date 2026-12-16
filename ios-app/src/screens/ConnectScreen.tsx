import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
    profile,
    savedProfiles,
    connect,
    disconnect,
    removeProfile,
    showToast,
  } = useLegion();

  // Default to "Мои ПК" list if user already has saved PCs, otherwise QR scanner!
  const [tabMode, setTabMode] = useState<'list' | 'qr' | 'manual'>(
    savedProfiles.length > 0 ? 'list' : 'qr'
  );
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [pcName, setPcName] = useState('');
  const [ip, setIp] = useState('');
  const [port, setPort] = useState('8765');
  const [remoteUrl, setRemoteUrl] = useState('');
  const [token, setToken] = useState('');
  const [connMode, setConnMode] = useState<ConnectionMode>('auto');

  useEffect(() => {
    if (status === 'connected' && scanned && onConnected) {
      setScanned(false);
      onConnected();
    }
  }, [status, scanned, onConnected]);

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
    connect(parsed);
  };

  const handleEditPc = (pc: PCProfile) => {
    Haptics.selectionAsync().catch(() => {});
    setEditingId(pc.id);
    setPcName(pc.name || '');
    setIp(pc.ip || '');
    setPort(String(pc.port || 8765));
    setRemoteUrl(pc.remoteUrl || '');
    setToken(pc.token || '');
    setConnMode(pc.mode || 'auto');
    setTabMode('manual');
  };

  const handleNewManual = () => {
    setEditingId(undefined);
    setPcName('');
    setIp('');
    setPort('8765');
    setRemoteUrl('');
    setToken('');
    setConnMode('auto');
    setTabMode('manual');
  };

  const handleDeletePc = (pc: PCProfile) => {
    if (!pc.id) return;
    Alert.alert(
      `Удалить «${pc.name || pc.ip || 'ПК'}»?`,
      'Компьютер будет удалён из списка сохранённых ПК.',
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Удалить',
          style: 'destructive',
          onPress: () => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
            removeProfile(pc.id!);
          },
        },
      ]
    );
  };

  const handleManualSubmit = () => {
    const cleanIp = ip.trim();
    const cleanRemote = remoteUrl.trim().replace(/\/+$/, '');
    const cleanToken = token.trim();
    const cleanPort = parseInt(port.trim(), 10) || 8765;

    if (!cleanIp && !cleanRemote) {
      showToast('Введите локальный IP или Интернет-адрес (Serveo URL)', false);
      return;
    }
    if (cleanToken.length < 6) {
      showToast('Введите 6-значный PIN-код безопасности', false);
      return;
    }

    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    connect({
      id: editingId,
      name: pcName.trim() || undefined,
      ip: cleanIp,
      port: cleanPort,
      remoteUrl: cleanRemote || undefined,
      token: cleanToken,
      mode: connMode,
    });
    setEditingId(undefined);
    setTabMode('list');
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
            <Text style={styles.brandSub}>Список ПК · Wi-Fi и Интернет (4G / 5G)</Text>
          </View>
        </View>

        {/* 3-way Segment Switcher: Мои ПК | QR-код | Вручную */}
        <View style={styles.segmentWrap}>
          <Pressable
            onPress={() => setTabMode('list')}
            style={[styles.segmentBtn, tabMode === 'list' && styles.segmentBtnActive]}
          >
            <Ionicons
              name="laptop-outline"
              size={16}
              color={tabMode === 'list' ? COLORS.cyan : COLORS.textSecondary}
            />
            <Text style={[styles.segmentText, tabMode === 'list' && styles.segmentTextActive]}>
              Мои ПК ({savedProfiles.length})
            </Text>
          </Pressable>

          <Pressable
            onPress={() => {
              setTabMode('qr');
              setScanned(false);
            }}
            style={[styles.segmentBtn, tabMode === 'qr' && styles.segmentBtnActive]}
          >
            <Ionicons
              name="qr-code-outline"
              size={16}
              color={tabMode === 'qr' ? COLORS.cyan : COLORS.textSecondary}
            />
            <Text style={[styles.segmentText, tabMode === 'qr' && styles.segmentTextActive]}>
              + QR
            </Text>
          </Pressable>

          <Pressable
            onPress={handleNewManual}
            style={[styles.segmentBtn, tabMode === 'manual' && styles.segmentBtnActive]}
          >
            <Ionicons
              name="add-circle-outline"
              size={16}
              color={tabMode === 'manual' ? COLORS.cyan : COLORS.textSecondary}
            />
            <Text style={[styles.segmentText, tabMode === 'manual' && styles.segmentTextActive]}>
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

        {/* TAB 1: Saved PCs List */}
        {tabMode === 'list' && (
          <View style={styles.listSection}>
            {savedProfiles.length === 0 ? (
              <View style={styles.emptyCard}>
                <Ionicons name="desktop-outline" size={44} color={COLORS.cyan} />
                <Text style={styles.emptyTitle}>Список ПК пуст</Text>
                <Text style={styles.emptySub}>
                  Отсканируйте QR-код из системного трея на ноутбуке или добавьте ПК вручную — можно сохранить сколько угодно компьютеров и переключаться в 1 клик.
                </Text>
                <View style={styles.emptyBtnRow}>
                  <Pressable
                    onPress={() => {
                      setTabMode('qr');
                      setScanned(false);
                    }}
                    style={[styles.primaryBtn, { flex: 1, marginTop: 0 }]}
                  >
                    <Ionicons name="qr-code-outline" size={17} color={COLORS.bg} />
                    <Text style={styles.primaryBtnText}>Сканировать QR</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <>
                {savedProfiles.map((pc) => {
                  const isCurrent = Boolean(profile?.id && pc.id && profile.id === pc.id);
                  const isConnectedHere = isCurrent && status === 'connected';
                  const isConnectingHere = isCurrent && status === 'connecting';

                  return (
                    <View
                      key={pc.id || `${pc.ip}:${pc.port}`}
                      style={[
                        styles.pcCard,
                        isConnectedHere && styles.pcCardActive,
                      ]}
                    >
                      <View style={styles.pcCardTop}>
                        <View style={styles.pcTitleWrap}>
                          <View
                            style={[
                              styles.pcIconBox,
                              isConnectedHere && {
                                borderColor: COLORS.green,
                                backgroundColor: COLORS.greenSoft,
                              },
                            ]}
                          >
                            <Ionicons
                              name="laptop-outline"
                              size={19}
                              color={isConnectedHere ? COLORS.green : COLORS.cyan}
                            />
                          </View>
                          <View style={{ flex: 1 }}>
                            <View style={styles.pcNameRow}>
                              <Text style={styles.pcName} numberOfLines={1}>
                                {pc.name || pc.ip || 'Компьютер Windows'}
                              </Text>
                              {isConnectedHere && (
                                <View style={styles.onlineChip}>
                                  <View style={styles.onlineDot} />
                                  <Text style={styles.onlineChipText}>
                                    {activeTransport === 'internet' ? 'WEB' : 'LAN'}
                                  </Text>
                                </View>
                              )}
                            </View>
                            {pc.ip ? (
                              <Text style={styles.pcMeta} numberOfLines={1}>
                                Wi-Fi: {pc.ip}:{pc.port} · PIN {pc.token.slice(0, 2)}••••
                              </Text>
                            ) : null}
                            {pc.remoteUrl ? (
                              <Text style={styles.pcRemote} numberOfLines={1}>
                                🌐 {pc.remoteUrl.replace(/^https?:\/\//i, '')}
                              </Text>
                            ) : null}
                          </View>
                        </View>

                        <View style={styles.cardToolIcons}>
                          <Pressable
                            onPress={() => handleEditPc(pc)}
                            hitSlop={8}
                            style={styles.smallIconBtn}
                          >
                            <Ionicons name="create-outline" size={16} color={COLORS.textSecondary} />
                          </Pressable>
                          <Pressable
                            onPress={() => handleDeletePc(pc)}
                            hitSlop={8}
                            style={styles.smallIconBtn}
                          >
                            <Ionicons name="trash-outline" size={16} color={COLORS.textMuted} />
                          </Pressable>
                        </View>
                      </View>

                      <View style={styles.pcActionsRow}>
                        {isConnectedHere ? (
                          <>
                            <Pressable
                              onPress={() => onConnected && onConnected()}
                              style={[styles.openDashBtn, { flex: 1 }]}
                            >
                              <Ionicons name="speedometer-outline" size={16} color={COLORS.bg} />
                              <Text style={styles.openDashText}>Открыть</Text>
                            </Pressable>
                            <Pressable onPress={disconnect} style={styles.disconnectSmallBtn}>
                              <Ionicons name="power-outline" size={16} color={COLORS.red} />
                              <Text style={styles.disconnectText}>Откл.</Text>
                            </Pressable>
                          </>
                        ) : (
                          <>
                            <Pressable
                              onPress={() => {
                                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                                if (isConnectingHere) {
                                  disconnect();
                                } else {
                                  connect({ ...pc, mode: 'auto' });
                                }
                              }}
                              style={[styles.quickReconnectBtn, { flex: 1 }]}
                            >
                              {isConnectingHere ? (
                                <>
                                  <ActivityIndicator size="small" color={COLORS.cyan} />
                                  <Text style={styles.quickReconnectText}>Отмена</Text>
                                </>
                              ) : (
                                <>
                                  <Ionicons name="flash-outline" size={16} color={COLORS.cyan} />
                                  <Text style={styles.quickReconnectText}>Авто</Text>
                                </>
                              )}
                            </Pressable>

                            {pc.ip ? (
                              <Pressable
                                onPress={() => {
                                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                                  connect({ ...pc, mode: 'lan' });
                                }}
                                style={styles.quickReconnectBtn}
                              >
                                <Ionicons name="wifi-outline" size={15} color={COLORS.cyan} />
                                <Text style={styles.quickReconnectText}>Wi-Fi</Text>
                              </Pressable>
                            ) : null}

                            {pc.remoteUrl ? (
                              <Pressable
                                onPress={() => {
                                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                                  connect({ ...pc, mode: 'internet' });
                                }}
                                style={styles.webQuickBtn}
                              >
                                <Ionicons name="globe-outline" size={15} color={COLORS.green} />
                                <Text style={styles.webQuickText}>4G</Text>
                              </Pressable>
                            ) : null}
                          </>
                        )}
                      </View>
                    </View>
                  );
                })}

                <Pressable
                  onPress={() => {
                    setTabMode('qr');
                    setScanned(false);
                  }}
                  style={styles.addAnotherBtn}
                >
                  <Ionicons name="add-circle-outline" size={19} color={COLORS.cyan} />
                  <Text style={styles.addAnotherText}>Добавить ещё один ПК по QR-коду</Text>
                </Pressable>
              </>
            )}
          </View>
        )}

        {/* TAB 2: QR Scanner */}
        {tabMode === 'qr' && (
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
                  Разрешите камеру, чтобы быстро добавить ПК по QR-коду из системного трея.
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
              Новый ПК автоматически сохранится в раздел «Мои ПК» вместе с Wi-Fi и постоянным Интернет-адресом.
            </Text>
          </View>
        )}

        {/* TAB 3: Manual + Edit Form */}
        {tabMode === 'manual' && (
          <View style={styles.card}>
            <Text style={styles.formHeaderTitle}>
              {editingId ? 'Редактирование ПК' : 'Добавить новый ПК'}
            </Text>

            <Text style={styles.inputLabel}>НАЗВАНИЕ ПК</Text>
            <TextInput
              value={pcName}
              onChangeText={setPcName}
              placeholder="Например: Legion Pro 5 / Домашний ПК"
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
            />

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

            <Text style={styles.inputLabel}>ИНТЕРНЕТ-АДРЕС (SERVEO / 4G / 5G)</Text>
            <TextInput
              value={remoteUrl}
              onChangeText={setRemoteUrl}
              placeholder="https://legion-xxxx.serveousercontent.com"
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
              keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'url'}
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
              style={({ pressed }) => [styles.primaryBtn, pressed && { opacity: 0.85 }]}
            >
              <Ionicons name="checkmark-circle-outline" size={19} color={COLORS.bg} />
              <Text style={styles.primaryBtnText}>
                {editingId ? 'Сохранить и подключиться' : 'Добавить и подключиться'}
              </Text>
            </Pressable>
          </View>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: COLORS.bg },
  scrollContent: {
    padding: 16,
    paddingBottom: 112,
    gap: 14,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    marginTop: 4,
  },
  logoMark: {
    width: 44,
    height: 44,
    borderRadius: 13,
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.cyan,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoLetter: {
    color: COLORS.white,
    fontSize: 22,
    fontWeight: '900',
  },
  logoAccentDot: {
    position: 'absolute',
    top: 7,
    right: 7,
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
    fontSize: 21,
    fontWeight: '900',
    letterSpacing: 1.4,
  },
  brandCyan: {
    color: COLORS.cyan,
    fontSize: 21,
    fontWeight: '900',
    letterSpacing: 1.4,
  },
  brandSub: {
    color: COLORS.textSecondary,
    fontSize: 12,
    marginTop: 1,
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
    gap: 5,
    paddingVertical: 10,
    borderRadius: 10,
  },
  segmentBtnActive: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: 'rgba(0, 212, 255, 0.35)',
  },
  segmentText: {
    color: COLORS.textSecondary,
    fontSize: 12,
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
  listSection: {
    gap: 12,
  },
  emptyCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 24,
    alignItems: 'center',
    gap: 12,
  },
  emptyTitle: {
    color: COLORS.textPrimary,
    fontSize: 17,
    fontWeight: '800',
  },
  emptySub: {
    color: COLORS.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  emptyBtnRow: {
    flexDirection: 'row',
    width: '100%',
    marginTop: 4,
  },
  pcCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 14,
    gap: 12,
  },
  pcCardActive: {
    borderColor: 'rgba(16, 185, 129, 0.55)',
    backgroundColor: '#121B22',
  },
  pcCardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  pcTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  pcIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pcNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  pcName: {
    color: COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '800',
    flexShrink: 1,
  },
  onlineChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.greenSoft,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  onlineDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: COLORS.green,
  },
  onlineChipText: {
    color: COLORS.green,
    fontSize: 10,
    fontWeight: '900',
  },
  pcMeta: {
    color: COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    marginTop: 2,
  },
  pcRemote: {
    color: COLORS.green,
    fontSize: 11,
    fontWeight: '700',
    marginTop: 2,
  },
  cardToolIcons: {
    flexDirection: 'row',
    gap: 6,
  },
  smallIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pcActionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  openDashBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: COLORS.cyan,
    borderRadius: 11,
    paddingVertical: 10,
  },
  openDashText: {
    color: COLORS.bg,
    fontSize: 13,
    fontWeight: '900',
  },
  disconnectSmallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: COLORS.redSoft,
    borderWidth: 1,
    borderColor: 'rgba(255, 42, 75, 0.4)',
    borderRadius: 11,
    paddingVertical: 10,
    paddingHorizontal: 14,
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
    paddingVertical: 10,
  },
  quickReconnectText: {
    color: COLORS.cyan,
    fontSize: 13,
    fontWeight: '800',
  },
  webQuickBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: COLORS.greenSoft,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.45)',
    borderRadius: 11,
    paddingVertical: 10,
    paddingHorizontal: 13,
  },
  webQuickText: {
    color: COLORS.green,
    fontSize: 12,
    fontWeight: '800',
  },
  disconnectText: {
    color: COLORS.red,
    fontSize: 13,
    fontWeight: '800',
  },
  addAnotherBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: 'rgba(0, 212, 255, 0.35)',
    borderStyle: 'dashed',
    backgroundColor: 'rgba(0, 212, 255, 0.05)',
    paddingVertical: 14,
    marginTop: 2,
  },
  addAnotherText: {
    color: COLORS.cyan,
    fontSize: 13,
    fontWeight: '800',
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 16,
    gap: 10,
  },
  formHeaderTitle: {
    color: COLORS.textPrimary,
    fontSize: 16,
    fontWeight: '900',
    marginBottom: 2,
  },
  connModeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 2,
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
  camera: { flex: 1 },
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
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.7,
    marginBottom: 3,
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
    paddingVertical: 13,
    paddingHorizontal: 18,
    marginTop: 4,
  },
  primaryBtnText: {
    color: COLORS.bg,
    fontSize: 14,
    fontWeight: '900',
  },
});
