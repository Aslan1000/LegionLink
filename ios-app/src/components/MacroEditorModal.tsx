import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { useLegion } from '../context/LegionContext';
import { COLORS } from '../theme';
import { InstalledApp, MacroItem } from '../types';

interface MacroEditorModalProps {
  visible: boolean;
  editingMacro: MacroItem | null;
  onClose: () => void;
}

const ACCENT_COLORS = [
  '#00D4FF',
  '#3B82F6',
  '#5865F2',
  '#8B5CF6',
  '#EC4899',
  '#FF2A4B',
  '#FF7A00',
  '#F59E0B',
  '#10B981',
  '#14B8A6',
  '#38BDF8',
  '#F8FAFC',
];

const ICON_LIBRARY: Array<keyof typeof Ionicons.glyphMap> = [
  // Gaming & Fun
  'game-controller-outline',
  'rocket-outline',
  'flame-outline',
  'trophy-outline',
  'skull-outline',
  'shield-outline',
  'planet-outline',
  'flash-outline',
  'star-outline',
  'heart-outline',
  // Creative & Dev
  'cube-outline',
  'layers-outline',
  'brush-outline',
  'color-palette-outline',
  'aperture-outline',
  'code-slash-outline',
  'terminal-outline',
  'construct-outline',
  'hammer-outline',
  'hardware-chip-outline',
  // Apps & Brands
  'logo-discord',
  'logo-steam',
  'logo-youtube',
  'logo-twitch',
  'logo-chrome',
  'logo-github',
  'logo-windows',
  'logo-python',
  // Audio / Media / Streaming
  'headset-outline',
  'mic-outline',
  'mic-off-outline',
  'videocam-outline',
  'camera-outline',
  'musical-notes-outline',
  'play-outline',
  'pause-outline',
  'volume-high-outline',
  'volume-mute-outline',
  // Productivity & System
  'desktop-outline',
  'laptop-outline',
  'browsers-outline',
  'folder-open-outline',
  'document-text-outline',
  'crop-outline',
  'copy-outline',
  'clipboard-outline',
  'cut-outline',
  'arrow-undo-outline',
  'pulse-outline',
  'globe-outline',
  'chatbubbles-outline',
  'mail-outline',
  'send-outline',
  'download-outline',
  'cloud-outline',
  'settings-outline',
  'lock-closed-outline',
  'power-outline',
];

const QUICK_MODIFIERS = ['ctrl', 'shift', 'alt', 'win'];
const QUICK_COMMON_KEYS = ['esc', 'tab', 'enter', 'space', 'd', 'e', 'c', 'v', 'z', 's', 'f4', 'f5', 'f11', 'f12'];

export const MacroEditorModal: React.FC<MacroEditorModalProps> = ({
  visible,
  editingMacro,
  onClose,
}) => {
  const { installedApps, loadingApps, fetchInstalledApps, saveMacro, deleteMacro, showToast } =
    useLegion();

  const [label, setLabel] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [type, setType] = useState<'app' | 'hotkey' | 'url' | 'screenshot'>('app');
  const [icon, setIcon] = useState<string>('flash-outline');
  const [color, setColor] = useState<string>('#00D4FF');
  const [imageUri, setImageUri] = useState<string | undefined>(undefined);

  // Action-specific fields
  const [appPath, setAppPath] = useState('');
  const [appKey, setAppKey] = useState('');
  const [appArgs, setAppArgs] = useState<string[]>([]);
  const [hotkeyText, setHotkeyText] = useState('ctrl+shift+esc');
  const [urlText, setUrlText] = useState('https://');
  const [screenshotMode, setScreenshotMode] = useState<'save' | 'snip'>('save');

  // Visual picker & App picker toggles
  const [showPcApps, setShowPcApps] = useState(false);
  const [appSearch, setAppSearch] = useState('');

  useEffect(() => {
    if (!visible) return;
    setShowPcApps(false);
    setAppSearch('');
    if (editingMacro) {
      setLabel(editingMacro.label || '');
      setSubtitle(editingMacro.subtitle || '');
      const t = editingMacro.type;
      setType(t === 'app' || t === 'hotkey' || t === 'url' || t === 'screenshot' ? t : 'hotkey');
      setIcon(editingMacro.icon || 'flash-outline');
      setColor(editingMacro.color || '#00D4FF');
      setImageUri(editingMacro.image || undefined);
      setAppPath(editingMacro.path || '');
      setAppKey(editingMacro.app_key || '');
      setAppArgs([]);
      setHotkeyText(editingMacro.keys?.join('+') || 'ctrl+c');
      setUrlText(editingMacro.url || 'https://');
      setScreenshotMode(editingMacro.mode === 'snip' ? 'snip' : 'save');
    } else {
      setLabel('');
      setSubtitle('');
      setType('app');
      setIcon('rocket-outline');
      setColor('#00D4FF');
      setImageUri(undefined);
      setAppPath('');
      setAppKey('');
      setAppArgs([]);
      setHotkeyText('ctrl+shift+esc');
      setUrlText('https://youtube.com');
      setScreenshotMode('save');
    }
  }, [visible, editingMacro]);

  const filteredApps = useMemo(() => {
    const q = appSearch.trim().toLowerCase();
    if (!q) return installedApps;
    return installedApps.filter(
      (a) => a.name.toLowerCase().includes(q) || a.path.toLowerCase().includes(q)
    );
  }, [installedApps, appSearch]);

  const handleOpenPcApps = () => {
    Haptics.selectionAsync().catch(() => {});
    setShowPcApps((prev) => {
      const next = !prev;
      if (next && installedApps.length === 0) {
        fetchInstalledApps(false);
      }
      return next;
    });
  };

  const handleSelectPcApp = (app: InstalledApp) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setLabel(app.name.slice(0, 28));
    setSubtitle('Приложение');
    setAppPath(app.path);
    setAppKey('');
    setAppArgs(app.args || []);
    if (app.image) {
      setImageUri(app.image);
    }
    setShowPcApps(false);
  };

  const handlePickPhoto = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        showToast('Разрешите доступ к фото в настройках iPhone', false);
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.45,
        base64: true,
      });
      if (res.canceled || !res.assets?.length) return;
      const asset = res.assets[0];
      if (asset.base64) {
        const mime = asset.mimeType || 'image/jpeg';
        setImageUri(`data:${mime};base64,${asset.base64}`);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
    } catch {
      showToast('Не удалось выбрать фото из галереи', false);
    }
  };

  const appendKeyChip = (key: string) => {
    Haptics.selectionAsync().catch(() => {});
    const parts = hotkeyText
      .split('+')
      .map((p) => p.trim().toLowerCase())
      .filter(Boolean);
    if (parts.includes(key)) {
      setHotkeyText(parts.filter((p) => p !== key).join('+'));
    } else {
      setHotkeyText([...parts, key].join('+'));
    }
  };

  const handleSave = () => {
    if (!label.trim()) {
      showToast('Введите название кнопки', false);
      return;
    }

    const payload: Record<string, unknown> = {
      id: editingMacro?.id || '',
      label: label.trim(),
      subtitle: subtitle.trim(),
      icon,
      color,
      type,
      image: imageUri || '',
    };

    if (type === 'app') {
      if (!appPath.trim() && !appKey.trim()) {
        showToast('Выберите приложение с ПК или укажите путь к .exe', false);
        return;
      }
      payload.path = appPath.trim();
      payload.app_key = appKey.trim();
      payload.args = appArgs;
      payload.use_app_icon = !imageUri;
    } else if (type === 'hotkey') {
      const keys = hotkeyText
        .split('+')
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean);
      if (keys.length === 0) {
        showToast('Укажите комбинацию клавиш', false);
        return;
      }
      payload.keys = keys;
    } else if (type === 'url') {
      if (!urlText.trim()) {
        showToast('Введите ссылку URL', false);
        return;
      }
      payload.url = urlText.trim();
    } else if (type === 'screenshot') {
      payload.mode = screenshotMode;
    }

    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    const ok = saveMacro(payload as Partial<MacroItem> & { use_app_icon?: boolean });
    if (ok) onClose();
  };

  const handleDelete = () => {
    if (!editingMacro) return;
    Alert.alert(
      `Удалить «${editingMacro.label}»?`,
      'Кнопка будет удалена из макро-пульта и macros.json на ПК.',
      [
        { text: 'Отмена', style: 'cancel' },
        {
          text: 'Удалить',
          style: 'destructive',
          onPress: () => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
            deleteMacro(editingMacro.id);
            onClose();
          },
        },
      ]
    );
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={[styles.modalRoot, Platform.OS === 'android' && { paddingTop: StatusBar.currentHeight || 0 }]}>
        {/* Top Header */}
        <View style={styles.modalHeader}>
          <Pressable onPress={onClose} hitSlop={10}>
            <Text style={styles.cancelText}>Отмена</Text>
          </Pressable>
          <Text style={styles.modalTitle}>
            {editingMacro ? 'Редактировать макрос' : 'Новый макрос'}
          </Text>
          <Pressable onPress={handleSave} hitSlop={10}>
            <Text style={styles.saveText}>Сохранить</Text>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="handled">
          {/* Live Tile Preview */}
          <View style={styles.previewWrap}>
            <View style={[styles.previewTile, { borderColor: color }]}>
              <View style={[styles.previewBar, { backgroundColor: color }]} />
              {imageUri ? (
                <Image source={{ uri: imageUri }} style={styles.previewImage} resizeMode="cover" />
              ) : (
                <View
                  style={[
                    styles.previewIconBadge,
                    { backgroundColor: `${color}22`, borderColor: `${color}55` },
                  ]}
                >
                  <Ionicons
                    name={(icon as keyof typeof Ionicons.glyphMap) || 'flash-outline'}
                    size={28}
                    color={color}
                  />
                </View>
              )}
              <Text style={styles.previewLabel} numberOfLines={1}>
                {label.trim() || 'Название'}
              </Text>
              <Text style={styles.previewSub} numberOfLines={1}>
                {subtitle.trim() || type.toUpperCase()}
              </Text>
            </View>
          </View>

          {/* Action Type Selector */}
          <Text style={styles.sectionLabel}>ТИП ДЕЙСТВИЯ</Text>
          <View style={styles.typeRow}>
            {(
              [
                { key: 'app', label: 'Приложение', icon: 'apps-outline' },
                { key: 'hotkey', label: 'Клавиши', icon: 'keypad-outline' },
                { key: 'url', label: 'Сайт', icon: 'globe-outline' },
                { key: 'screenshot', label: 'Скрин', icon: 'camera-outline' },
              ] as const
            ).map((t) => {
              const active = type === t.key;
              return (
                <Pressable
                  key={t.key}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setType(t.key);
                  }}
                  style={[styles.typeChip, active && styles.typeChipActive]}
                >
                  <Ionicons
                    name={t.icon}
                    size={16}
                    color={active ? COLORS.cyan : COLORS.textSecondary}
                  />
                  <Text style={[styles.typeChipText, active && styles.typeChipTextActive]}>
                    {t.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Action Specific Inputs */}
          {type === 'app' && (
            <View style={styles.sectionCard}>
              <View style={styles.appPickerHeader}>
                <Pressable onPress={handleOpenPcApps} style={styles.pcAppsBtn}>
                  <Ionicons name="laptop-outline" size={17} color={COLORS.bg} />
                  <Text style={styles.pcAppsBtnText}>
                    {showPcApps ? 'Скрыть список приложений ПК' : 'Выбрать приложение с ПК'}
                  </Text>
                </Pressable>
                {showPcApps && (
                  <Pressable
                    onPress={() => fetchInstalledApps(true)}
                    style={styles.refreshAppsBtn}
                  >
                    <Ionicons name="refresh" size={17} color={COLORS.cyan} />
                  </Pressable>
                )}
              </View>

              {showPcApps && (
                <View style={styles.appsBrowser}>
                  <TextInput
                    value={appSearch}
                    onChangeText={setAppSearch}
                    placeholder="Поиск программ на ноутбуке..."
                    placeholderTextColor={COLORS.textMuted}
                    style={styles.searchInput}
                    autoCorrect={false}
                  />
                  {loadingApps ? (
                    <View style={styles.appsLoading}>
                      <ActivityIndicator color={COLORS.cyan} />
                      <Text style={styles.appsLoadingText}>Сканирование программ на ПК...</Text>
                    </View>
                  ) : filteredApps.length === 0 ? (
                    <Text style={styles.appsEmpty}>
                      Приложения не найдены. Нажмите ↻ или введите путь вручную.
                    </Text>
                  ) : (
                    <ScrollView style={styles.appsList} nestedScrollEnabled>
                      {filteredApps.map((app) => (
                        <Pressable
                          key={app.name + app.path}
                          onPress={() => handleSelectPcApp(app)}
                          style={({ pressed }) => [
                            styles.appRow,
                            pressed && { backgroundColor: COLORS.surfacePressed },
                          ]}
                        >
                          {app.image ? (
                            <Image source={{ uri: app.image }} style={styles.appRowIcon} />
                          ) : (
                            <View style={styles.appRowFallback}>
                              <Ionicons name="apps-outline" size={18} color={COLORS.cyan} />
                            </View>
                          )}
                          <View style={{ flex: 1 }}>
                            <Text style={styles.appRowName} numberOfLines={1}>
                              {app.name}
                            </Text>
                            <Text style={styles.appRowPath} numberOfLines={1}>
                              {app.path}
                            </Text>
                          </View>
                          <Ionicons name="add-circle-outline" size={20} color={COLORS.cyan} />
                        </Pressable>
                      ))}
                    </ScrollView>
                  )}
                </View>
              )}

              <Text style={styles.fieldLabel}>ПУТЬ К .EXE (ЗАПОЛНЯЕТСЯ АВТОМАТИЧЕСКИ)</Text>
              <TextInput
                value={appPath}
                onChangeText={setAppPath}
                placeholder="C:\Program Files\...\app.exe"
                placeholderTextColor={COLORS.textMuted}
                style={styles.input}
                autoCorrect={false}
                autoCapitalize="none"
              />
            </View>
          )}

          {type === 'hotkey' && (
            <View style={styles.sectionCard}>
              <Text style={styles.fieldLabel}>КОМБИНАЦИЯ КЛАВИШ</Text>
              <TextInput
                value={hotkeyText}
                onChangeText={setHotkeyText}
                placeholder="ctrl+shift+esc"
                placeholderTextColor={COLORS.textMuted}
                style={styles.input}
                autoCorrect={false}
                autoCapitalize="none"
              />
              <View style={styles.keyChipsWrap}>
                {QUICK_MODIFIERS.map((k) => {
                  const active = hotkeyText.toLowerCase().split('+').includes(k);
                  return (
                    <Pressable
                      key={k}
                      onPress={() => appendKeyChip(k)}
                      style={[styles.keyChip, active && styles.keyChipActive]}
                    >
                      <Text style={[styles.keyChipText, active && styles.keyChipTextActive]}>
                        {k.toUpperCase()}
                      </Text>
                    </Pressable>
                  );
                })}
                {QUICK_COMMON_KEYS.map((k) => {
                  const active = hotkeyText.toLowerCase().split('+').includes(k);
                  return (
                    <Pressable
                      key={k}
                      onPress={() => appendKeyChip(k)}
                      style={[styles.keyChip, active && styles.keyChipActive]}
                    >
                      <Text style={[styles.keyChipText, active && styles.keyChipTextActive]}>
                        {k.toUpperCase()}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {type === 'url' && (
            <View style={styles.sectionCard}>
              <Text style={styles.fieldLabel}>ССЫЛКА (ОТКРОЕТСЯ В БРАУЗЕРЕ НА ПК)</Text>
              <TextInput
                value={urlText}
                onChangeText={setUrlText}
                placeholder="https://youtube.com"
                placeholderTextColor={COLORS.textMuted}
                style={styles.input}
                autoCorrect={false}
                autoCapitalize="none"
                keyboardType="url"
              />
            </View>
          )}

          {type === 'screenshot' && (
            <View style={styles.sectionCard}>
              <Text style={styles.fieldLabel}>РЕЖИМ СКРИНШОТА</Text>
              <View style={styles.typeRow}>
                <Pressable
                  onPress={() => setScreenshotMode('save')}
                  style={[styles.typeChip, screenshotMode === 'save' && styles.typeChipActive]}
                >
                  <Text
                    style={[
                      styles.typeChipText,
                      screenshotMode === 'save' && styles.typeChipTextActive,
                    ]}
                  >
                    Сохранить PNG
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setScreenshotMode('snip')}
                  style={[styles.typeChip, screenshotMode === 'snip' && styles.typeChipActive]}
                >
                  <Text
                    style={[
                      styles.typeChipText,
                      screenshotMode === 'snip' && styles.typeChipTextActive,
                    ]}
                  >
                    Ножницы (Win+Shift+S)
                  </Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* Label & Subtitle */}
          <View style={styles.sectionCard}>
            <Text style={styles.fieldLabel}>НАЗВАНИЕ КНОПКИ</Text>
            <TextInput
              value={label}
              onChangeText={setLabel}
              placeholder="Например: Telegram, Steam, CS2..."
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
              maxLength={32}
            />
            <Text style={[styles.fieldLabel, { marginTop: 6 }]}>ПОДПИСЬ (НЕОБЯЗАТЕЛЬНО)</Text>
            <TextInput
              value={subtitle}
              onChangeText={setSubtitle}
              placeholder="Например: Запуск или Ctrl+Alt+M"
              placeholderTextColor={COLORS.textMuted}
              style={styles.input}
              maxLength={32}
            />
          </View>

          {/* Custom Photo OR Icon Picker */}
          <View style={styles.sectionCard}>
            <Text style={styles.fieldLabel}>ИКОНКА ИЛИ СВОЁ ФОТО</Text>

            <View style={styles.photoRow}>
              <Pressable onPress={handlePickPhoto} style={styles.photoBtn}>
                <Ionicons name="image-outline" size={18} color={COLORS.cyan} />
                <Text style={styles.photoBtnText}>Выбрать своё фото из галереи</Text>
              </Pressable>

              {imageUri && (
                <Pressable
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setImageUri(undefined);
                  }}
                  style={styles.clearPhotoBtn}
                >
                  <Ionicons name="close" size={18} color={COLORS.red} />
                </Pressable>
              )}
            </View>

            {/* Accent Color Swatches */}
            <Text style={[styles.fieldLabel, { marginTop: 8 }]}>ЦВЕТ ПОДСВЕТКИ</Text>
            <View style={styles.colorRow}>
              {ACCENT_COLORS.map((c) => {
                const selected = color === c;
                return (
                  <Pressable
                    key={c}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setColor(c);
                    }}
                    style={[
                      styles.colorDot,
                      { backgroundColor: c },
                      selected && styles.colorDotSelected,
                    ]}
                  />
                );
              })}
            </View>

            {/* 58-Icon Grid */}
            <Text style={[styles.fieldLabel, { marginTop: 8 }]}>
              БИБЛИОТЕКА ИКОНОК ({ICON_LIBRARY.length})
            </Text>
            <View style={styles.iconGrid}>
              {ICON_LIBRARY.map((ic) => {
                const selected = !imageUri && icon === ic;
                return (
                  <Pressable
                    key={ic}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setImageUri(undefined);
                      setIcon(ic);
                    }}
                    style={[
                      styles.iconCell,
                      selected && {
                        borderColor: color,
                        backgroundColor: `${color}22`,
                      },
                    ]}
                  >
                    <Ionicons name={ic} size={21} color={selected ? color : COLORS.textSecondary} />
                  </Pressable>
                );
              })}
            </View>
          </View>

          {editingMacro && (
            <Pressable onPress={handleDelete} style={styles.deleteBtn}>
              <Ionicons name="trash-outline" size={18} color={COLORS.red} />
              <Text style={styles.deleteBtnText}>Удалить макрос</Text>
            </Pressable>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 15,
    borderBottomWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  modalTitle: {
    color: COLORS.textPrimary,
    fontSize: 16,
    fontWeight: '900',
  },
  cancelText: {
    color: COLORS.textSecondary,
    fontSize: 15,
    fontWeight: '600',
  },
  saveText: {
    color: COLORS.cyan,
    fontSize: 15,
    fontWeight: '900',
  },
  scrollBody: {
    padding: 16,
    paddingBottom: 56,
    gap: 14,
  },
  previewWrap: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  previewTile: {
    width: 118,
    height: 126,
    borderRadius: 18,
    borderWidth: 1.5,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    paddingTop: 12,
    gap: 7,
    overflow: 'hidden',
  },
  previewBar: {
    position: 'absolute',
    top: 0,
    left: 16,
    right: 16,
    height: 3.5,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
  },
  previewIconBadge: {
    width: 52,
    height: 52,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewImage: {
    width: 54,
    height: 54,
    borderRadius: 14,
  },
  previewLabel: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '800',
  },
  previewSub: {
    color: COLORS.textMuted,
    fontSize: 10,
    fontWeight: '600',
  },
  sectionLabel: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
    marginBottom: -6,
  },
  typeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  typeChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 11,
    paddingVertical: 10,
    paddingHorizontal: 6,
  },
  typeChipActive: {
    backgroundColor: COLORS.cyanSoft,
    borderColor: COLORS.cyan,
  },
  typeChipText: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '800',
  },
  typeChipTextActive: {
    color: COLORS.cyan,
  },
  sectionCard: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 14,
    gap: 8,
  },
  fieldLabel: {
    color: COLORS.textMuted,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  input: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    borderRadius: 11,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: COLORS.textPrimary,
    fontSize: 14,
    fontWeight: '600',
  },
  appPickerHeader: {
    flexDirection: 'row',
    gap: 8,
  },
  pcAppsBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.cyan,
    borderRadius: 11,
    paddingVertical: 11,
  },
  pcAppsBtnText: {
    color: COLORS.bg,
    fontSize: 13,
    fontWeight: '900',
  },
  refreshAppsBtn: {
    width: 42,
    borderRadius: 11,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  appsBrowser: {
    backgroundColor: COLORS.bg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    padding: 8,
    gap: 8,
  },
  searchInput: {
    backgroundColor: COLORS.surface,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: COLORS.textPrimary,
    fontSize: 13,
  },
  appsLoading: {
    paddingVertical: 20,
    alignItems: 'center',
    gap: 8,
  },
  appsLoadingText: {
    color: COLORS.textSecondary,
    fontSize: 12,
  },
  appsEmpty: {
    color: COLORS.textMuted,
    fontSize: 12,
    textAlign: 'center',
    paddingVertical: 14,
  },
  appsList: {
    maxHeight: 220,
  },
  appRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 9,
  },
  appRowIcon: {
    width: 30,
    height: 30,
    borderRadius: 7,
  },
  appRowFallback: {
    width: 30,
    height: 30,
    borderRadius: 7,
    backgroundColor: COLORS.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  appRowName: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '700',
  },
  appRowPath: {
    color: COLORS.textMuted,
    fontSize: 10,
  },
  keyChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  keyChip: {
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  keyChipActive: {
    backgroundColor: COLORS.cyanSoft,
    borderColor: COLORS.cyan,
  },
  keyChipText: {
    color: COLORS.textSecondary,
    fontSize: 11,
    fontWeight: '800',
  },
  keyChipTextActive: {
    color: COLORS.cyan,
  },
  photoRow: {
    flexDirection: 'row',
    gap: 8,
  },
  photoBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.cyanSoft,
    borderWidth: 1,
    borderColor: 'rgba(0, 212, 255, 0.45)',
    borderRadius: 11,
    paddingVertical: 11,
  },
  photoBtnText: {
    color: COLORS.cyan,
    fontSize: 13,
    fontWeight: '800',
  },
  clearPhotoBtn: {
    width: 42,
    borderRadius: 11,
    backgroundColor: COLORS.redSoft,
    borderWidth: 1,
    borderColor: COLORS.red,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
    paddingVertical: 2,
  },
  colorDot: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  colorDotSelected: {
    borderColor: COLORS.white,
    transform: [{ scale: 1.15 }],
  },
  iconGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  iconCell: {
    width: '14.5%',
    aspectRatio: 1,
    borderRadius: 11,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: COLORS.redSoft,
    borderWidth: 1,
    borderColor: 'rgba(255, 42, 75, 0.45)',
    borderRadius: 13,
    paddingVertical: 13,
    marginTop: 4,
  },
  deleteBtnText: {
    color: COLORS.red,
    fontSize: 14,
    fontWeight: '800',
  },
});
