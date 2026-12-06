import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS } from '../theme';
import { ConnectionStatus } from '../types';

interface StatusBadgeProps {
  status: ConnectionStatus;
  latencyMs: number | null;
  onPress?: () => void;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, latencyMs, onPress }) => {
  const config = {
    connected: {
      dot: COLORS.green,
      bg: COLORS.greenSoft,
      text: latencyMs != null ? `ONLINE · ${latencyMs}ms` : 'ONLINE',
      textColor: COLORS.green,
    },
    connecting: {
      dot: COLORS.amber,
      bg: COLORS.amberSoft,
      text: 'ПОДКЛЮЧЕНИЕ...',
      textColor: COLORS.amber,
    },
    error: {
      dot: COLORS.red,
      bg: COLORS.redSoft,
      text: 'ОШИБКА',
      textColor: COLORS.red,
    },
    disconnected: {
      dot: COLORS.textMuted,
      bg: '#1A2030',
      text: 'ОТКЛЮЧЕН',
      textColor: COLORS.textSecondary,
    },
  }[status];

  return (
    <Pressable onPress={onPress} style={[styles.pill, { backgroundColor: config.bg }]}>
      <View style={[styles.dot, { backgroundColor: config.dot }]} />
      <Text style={[styles.label, { color: config.textColor }]}>{config.text}</Text>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    gap: 6,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  label: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
});
