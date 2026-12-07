import React, { useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { MacroEditorModal } from '../components/MacroEditorModal';
import { StatusBadge } from '../components/StatusBadge';
import { useLegion } from '../context/LegionContext';
import { COLORS } from '../theme';
import { MacroItem } from '../types';

interface MacroDeckScreenProps {
  onOpenConnect: () => void;
}

export const MacroDeckScreen: React.FC<MacroDeckScreenProps> = ({ onOpenConnect }) => {
  const { status, latencyMs, macros, sendCommand } = useLegion();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [editorVisible, setEditorVisible] = useState(false);
  const [editingMacro, setEditingMacro] = useState<MacroItem | null>(null);

  const handleRunMacro = (macro: MacroItem) => {
    setActiveId(macro.id);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    sendCommand('run_macro', { id: macro.id });
    setTimeout(() => {
      setActiveId((prev) => (prev === macro.id ? null : prev));
    }, 320);
  };

  const handleOpenCreate = () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setEditingMacro(null);
    setEditorVisible(true);
  };

  const handleOpenEdit = (macro: MacroItem) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
    setEditingMacro(macro);
    setEditorVisible(true);
  };

  const handleReload = () => {
    Haptics.selectionAsync().catch(() => {});
    sendCommand('get_macros');
  };

  return (
    <View style={styles.flex}>
      <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={styles.title}>Макро-пульт</Text>
            <Text style={styles.subtitle}>Нажмите для запуска · Удержите для правки</Text>
          </View>

          <View style={styles.headerActions}>
            <Pressable
              onPress={handleOpenCreate}
              style={({ pressed }) => [styles.addHeaderBtn, pressed && { opacity: 0.75 }]}
              hitSlop={6}
            >
              <Ionicons name="add" size={20} color={COLORS.bg} />
            </Pressable>
            <Pressable
              onPress={handleReload}
              style={({ pressed }) => [styles.reloadBtn, pressed && { opacity: 0.7 }]}
              hitSlop={6}
            >
              <Ionicons name="refresh-outline" size={18} color={COLORS.cyan} />
            </Pressable>
            <StatusBadge status={status} latencyMs={latencyMs} onPress={onOpenConnect} />
          </View>
        </View>

        {/* Tactile Stream Deck Grid (3 columns) */}
        <View style={styles.grid}>
          {macros.map((macro) => {
            const accent = macro.color || COLORS.cyan;
            const isFiring = activeId === macro.id;
            return (
              <Pressable
                key={macro.id}
                onPress={() => handleRunMacro(macro)}
                onLongPress={() => handleOpenEdit(macro)}
                delayLongPress={420}
                style={({ pressed }) => [
                  styles.tile,
                  {
                    borderColor: pressed || isFiring ? accent : COLORS.border,
                    backgroundColor: pressed || isFiring ? `${accent}20` : COLORS.surface,
                    transform: [{ scale: pressed ? 0.96 : 1 }],
                  },
                ]}
              >
                {/* Top Neon Strip */}
                <View style={[styles.topAccentBar, { backgroundColor: accent }]} />

                {macro.image ? (
                  <View style={[styles.customImgWrap, { borderColor: `${accent}66` }]}>
                    <Image
                      source={{ uri: macro.image }}
                      style={styles.customImg}
                      resizeMode="cover"
                    />
                  </View>
                ) : (
                  <View
                    style={[
                      styles.iconBadge,
                      {
                        backgroundColor: `${accent}1F`,
                        borderColor: `${accent}50`,
                      },
                    ]}
                  >
                    <Ionicons
                      name={(macro.icon as keyof typeof Ionicons.glyphMap) || 'flash-outline'}
                      size={25}
                      color={accent}
                    />
                  </View>
                )}

                <Text style={styles.tileLabel} numberOfLines={1}>
                  {macro.label}
                </Text>
                <Text style={styles.tileSub} numberOfLines={1}>
                  {macro.subtitle || macro.type.toUpperCase()}
                </Text>
              </Pressable>
            );
          })}

          {/* Add New Macro Tile */}
          <Pressable
            onPress={handleOpenCreate}
            style={({ pressed }) => [
              styles.tile,
              styles.addTile,
              pressed && { opacity: 0.75 },
            ]}
          >
            <Ionicons name="add-circle-outline" size={30} color={COLORS.cyan} />
            <Text style={styles.addTileText}>Добавить</Text>
            <Text style={styles.tileSub}>Свой макрос</Text>
          </Pressable>
        </View>

        {/* Tip Footer */}
        <View style={styles.tipCard}>
          <Ionicons name="sparkles-outline" size={18} color={COLORS.cyan} />
          <Text style={styles.tipText}>
            Нажмите <Text style={styles.tipMono}>+</Text>, чтобы добавить любое приложение с ПК (с его реальной иконкой), горячую клавишу или своё фото из галереи. Удержите кнопку для редактирования.
          </Text>
        </View>
      </ScrollView>

      <MacroEditorModal
        visible={editorVisible}
        editingMacro={editingMacro}
        onClose={() => setEditorVisible(false)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: COLORS.bg },
  content: {
    padding: 16,
    paddingBottom: 112,
    gap: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  headerLeft: { flex: 1 },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  addHeaderBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: COLORS.cyan,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reloadBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    color: COLORS.textPrimary,
    fontSize: 20,
    fontWeight: '900',
  },
  subtitle: {
    color: COLORS.textSecondary,
    fontSize: 11,
    marginTop: 2,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  tile: {
    width: '31.2%',
    aspectRatio: 0.92,
    borderRadius: 16,
    borderWidth: 1.5,
    paddingHorizontal: 8,
    paddingTop: 14,
    paddingBottom: 10,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    gap: 7,
  },
  addTile: {
    backgroundColor: 'rgba(0, 212, 255, 0.05)',
    borderColor: 'rgba(0, 212, 255, 0.35)',
    borderStyle: 'dashed',
  },
  addTileText: {
    color: COLORS.cyan,
    fontSize: 12,
    fontWeight: '800',
  },
  topAccentBar: {
    position: 'absolute',
    top: 0,
    left: 14,
    right: 14,
    height: 3,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
  },
  iconBadge: {
    width: 46,
    height: 46,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  customImgWrap: {
    width: 48,
    height: 48,
    borderRadius: 14,
    borderWidth: 1.5,
    overflow: 'hidden',
    backgroundColor: COLORS.bg,
  },
  customImg: {
    width: '100%',
    height: '100%',
  },
  tileLabel: {
    color: COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '800',
    textAlign: 'center',
  },
  tileSub: {
    color: COLORS.textMuted,
    fontSize: 10,
    fontWeight: '600',
    textAlign: 'center',
  },
  tipCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 13,
  },
  tipText: {
    color: COLORS.textSecondary,
    fontSize: 12,
    lineHeight: 17,
    flex: 1,
  },
  tipMono: {
    color: COLORS.cyan,
    fontWeight: '800',
  },
});
