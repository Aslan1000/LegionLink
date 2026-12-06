import React, { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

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

  const handleRunMacro = (macro: MacroItem) => {
    setActiveId(macro.id);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    sendCommand('run_macro', { id: macro.id });
    setTimeout(() => {
      setActiveId((prev) => (prev === macro.id ? null : prev));
    }, 320);
  };

  const handleReload = () => {
    Haptics.selectionAsync().catch(() => {});
    sendCommand('get_macros');
  };

  // Enforce clean 3x4 deck layout (up to 12 primary slots, or more if user added extra)
  const deckItems = macros.slice(0, Math.max(12, macros.length));

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.title}>Макро-пульт</Text>
          <Text style={styles.subtitle}>Stream Deck 3×4 · macros.json</Text>
        </View>

        <View style={styles.headerActions}>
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

      {/* 3x4 Tactile Stream Deck Grid */}
      <View style={styles.grid}>
        {deckItems.map((macro) => {
          const accent = macro.color || COLORS.cyan;
          const isFiring = activeId === macro.id;
          return (
            <Pressable
              key={macro.id}
              onPress={() => handleRunMacro(macro)}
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

              <Text style={styles.tileLabel} numberOfLines={1}>
                {macro.label}
              </Text>
              <Text style={styles.tileSub} numberOfLines={1}>
                {macro.subtitle || macro.type.toUpperCase()}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Tip Footer */}
      <View style={styles.tipCard}>
        <Ionicons name="information-circle-outline" size={18} color={COLORS.cyan} />
        <Text style={styles.tipText}>
          Чтобы добавить свои программы или горячие клавиши, откройте{' '}
          <Text style={styles.tipMono}>macros.json</Text> через трей на ПК и нажмите ↻ сверху.
        </Text>
      </View>
    </ScrollView>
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
    gap: 8,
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
    fontSize: 12,
    marginTop: 2,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 11,
  },
  tile: {
    width: '31.5%',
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
    fontWeight: '700',
  },
});
