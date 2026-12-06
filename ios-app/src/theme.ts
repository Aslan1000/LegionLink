export const COLORS = {
  bg: '#0B0D12',
  surface: '#131722',
  surfaceElevated: '#181E2E',
  surfacePressed: '#1F273B',
  border: '#232B3E',
  borderLight: '#2E3952',

  textPrimary: '#F8FAFC',
  textSecondary: '#94A3B8',
  textMuted: '#64748B',

  // Signature Lenovo Legion performance accents
  cyan: '#00D4FF',        // Quiet / Primary neon accent
  cyanSoft: 'rgba(0, 212, 255, 0.14)',
  blue: '#3B82F6',        // Balanced
  blueSoft: 'rgba(59, 130, 246, 0.16)',
  red: '#FF2A4B',         // Performance / Legion Crimson
  redSoft: 'rgba(255, 42, 75, 0.16)',

  // Status colors
  green: '#10B981',
  greenSoft: 'rgba(16, 185, 129, 0.15)',
  amber: '#F59E0B',
  amberSoft: 'rgba(245, 158, 11, 0.15)',
  purple: '#8B5CF6',
  white: '#FFFFFF',
} as const;

export type PowerMode = 'quiet' | 'balanced' | 'performance';

export const MODE_META: Record<
  PowerMode,
  {
    label: string;
    subtitle: string;
    color: string;
    softBg: string;
    icon: string;
  }
> = {
  quiet: {
    label: 'Quiet',
    subtitle: 'Тихий',
    color: COLORS.cyan,
    softBg: COLORS.cyanSoft,
    icon: 'leaf-outline',
  },
  balanced: {
    label: 'Balanced',
    subtitle: 'Баланс',
    color: COLORS.blue,
    softBg: COLORS.blueSoft,
    icon: 'speedometer-outline',
  },
  performance: {
    label: 'Performance',
    subtitle: 'Турбо',
    color: COLORS.red,
    softBg: COLORS.redSoft,
    icon: 'flame-outline',
  },
};

export function getTempColor(tempC: number | null | undefined): string {
  if (tempC == null) return COLORS.textMuted;
  if (tempC >= 85) return COLORS.red;
  if (tempC >= 70) return COLORS.amber;
  return COLORS.cyan;
}

export function getLoadColor(percent: number | null | undefined): string {
  if (percent == null) return COLORS.cyan;
  if (percent >= 85) return COLORS.red;
  if (percent >= 60) return COLORS.amber;
  return COLORS.cyan;
}
