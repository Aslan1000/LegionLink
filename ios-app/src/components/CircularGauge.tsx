import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { COLORS } from '../theme';

interface CircularGaugeProps {
  size?: number;
  strokeWidth?: number;
  percent: number;           // 0..100 for the ring arc
  accentColor: string;
  primaryText: string;       // e.g. "64°C" or "--°C"
  secondaryText: string;     // e.g. "LOAD 42%"
  tempColor?: string;
}

export const CircularGauge: React.FC<CircularGaugeProps> = ({
  size = 128,
  strokeWidth = 9,
  percent,
  accentColor,
  primaryText,
  secondaryText,
  tempColor,
}) => {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  // 260-degree cockpit arc
  const arcFraction = 260 / 360;
  const arcLength = circumference * arcFraction;
  const filledLength = arcLength * (clamped / 100);
  const gapLength = circumference - arcLength;

  return (
    <View style={[styles.container, { width: size, height: size }]}>
      <Svg width={size} height={size} style={styles.svg}>
        {/* Background Track Arc */}
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={COLORS.border}
          strokeWidth={strokeWidth}
          fill="none"
          strokeDasharray={`${arcLength} ${gapLength}`}
          strokeLinecap="round"
          transform={`rotate(140 ${size / 2} ${size / 2})`}
        />
        {/* Active Progress Arc */}
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={accentColor}
          strokeWidth={strokeWidth}
          fill="none"
          strokeDasharray={`${filledLength} ${circumference}`}
          strokeLinecap="round"
          transform={`rotate(140 ${size / 2} ${size / 2})`}
        />
      </Svg>

      <View style={styles.center}>
        <Text style={[styles.primaryValue, { color: tempColor || COLORS.textPrimary }]}>
          {primaryText}
        </Text>
        <Text style={styles.secondaryLabel}>{secondaryText}</Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  svg: {
    position: 'absolute',
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 6,
  },
  primaryValue: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  secondaryLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textSecondary,
    marginTop: 2,
    letterSpacing: 0.6,
  },
});
