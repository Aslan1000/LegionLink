import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS } from '../theme';
import { ToastMessage } from '../types';

interface ToastBannerProps {
  toast: ToastMessage | null;
}

export const ToastBanner: React.FC<ToastBannerProps> = ({ toast }) => {
  if (!toast) return null;

  return (
    <View style={styles.wrapper} pointerEvents="none">
      <View
        style={[
          styles.card,
          {
            borderColor: toast.ok ? COLORS.cyan : COLORS.red,
          },
        ]}
      >
        <Ionicons
          name={toast.ok ? 'checkmark-circle' : 'alert-circle'}
          size={18}
          color={toast.ok ? COLORS.cyan : COLORS.red}
        />
        <Text style={styles.text} numberOfLines={2}>
          {toast.text}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 92,
    zIndex: 100,
    alignItems: 'center',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(19, 23, 34, 0.96)',
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    maxWidth: '100%',
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
  },
  text: {
    color: COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
  },
});
