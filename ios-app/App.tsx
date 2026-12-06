import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';

import { ToastBanner } from './src/components/ToastBanner';
import { LegionProvider, useLegion } from './src/context/LegionContext';
import { ConnectScreen } from './src/screens/ConnectScreen';
import { ControlScreen } from './src/screens/ControlScreen';
import { DashboardScreen } from './src/screens/DashboardScreen';
import { MacroDeckScreen } from './src/screens/MacroDeckScreen';
import { RemoteDesktopScreen } from './src/screens/RemoteDesktopScreen';
import { COLORS, MODE_META, PowerMode } from './src/theme';

type TabKey = 'dashboard' | 'control' | 'remote' | 'macros' | 'connect';

const TABS: Array<{
  key: TabKey;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
}> = [
  { key: 'dashboard', label: 'Дашборд', icon: 'speedometer-outline', activeIcon: 'speedometer' },
  { key: 'control', label: 'Legion', icon: 'options-outline', activeIcon: 'options' },
  { key: 'remote', label: 'Экран', icon: 'desktop-outline', activeIcon: 'desktop' },
  { key: 'macros', label: 'Макросы', icon: 'grid-outline', activeIcon: 'grid' },
  { key: 'connect', label: 'ПК', icon: 'qr-code-outline', activeIcon: 'qr-code' },
];

const MainShell: React.FC = () => {
  const insets = useSafeAreaInsets();
  const { status, telemetry, toast } = useLegion();
  const [activeTab, setActiveTab] = useState<TabKey>('dashboard');

  const modeKey = (telemetry?.power.power_mode || 'balanced') as PowerMode;
  const tabAccent =
    status === 'connected'
      ? (MODE_META[modeKey]?.color || COLORS.cyan)
      : COLORS.cyan;

  const handleSelectTab = (key: TabKey) => {
    if (key !== activeTab) {
      Haptics.selectionAsync().catch(() => {});
      setActiveTab(key);
    }
  };

  return (
    <SafeAreaView style={styles.root} edges={['top']}>
      <StatusBar style="light" backgroundColor={COLORS.bg} />

      {/* Active Screen */}
      <View style={styles.screenArea}>
        {activeTab === 'dashboard' && (
          <DashboardScreen onOpenConnect={() => handleSelectTab('connect')} />
        )}
        {activeTab === 'control' && (
          <ControlScreen onOpenConnect={() => handleSelectTab('connect')} />
        )}
        {activeTab === 'remote' && (
          <RemoteDesktopScreen onOpenConnect={() => handleSelectTab('connect')} />
        )}
        {activeTab === 'macros' && (
          <MacroDeckScreen onOpenConnect={() => handleSelectTab('connect')} />
        )}
        {activeTab === 'connect' && (
          <ConnectScreen onConnected={() => setActiveTab('dashboard')} />
        )}
      </View>

      {/* Command Feedback Toast */}
      <ToastBanner toast={toast} />

      {/* Lenovo Legion Signature Bottom Navigation */}
      <View
        style={[
          styles.tabBar,
          { paddingBottom: Math.max(insets.bottom, 10) },
        ]}
      >
        {TABS.map((tab) => {
          const isActive = activeTab === tab.key;
          return (
            <Pressable
              key={tab.key}
              onPress={() => handleSelectTab(tab.key)}
              style={styles.tabItem}
            >
              {isActive && (
                <View style={[styles.tabIndicator, { backgroundColor: tabAccent }]} />
              )}
              <Ionicons
                name={isActive ? tab.activeIcon : tab.icon}
                size={22}
                color={isActive ? tabAccent : COLORS.textMuted}
              />
              <Text style={[styles.tabLabel, isActive && { color: tabAccent }]}>
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
};

export default function App() {
  return (
    <SafeAreaProvider>
      <LegionProvider>
        <MainShell />
      </LegionProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  screenArea: {
    flex: 1,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: 'rgba(13, 17, 26, 0.98)',
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 8,
    paddingHorizontal: 8,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 4,
    position: 'relative',
  },
  tabIndicator: {
    position: 'absolute',
    top: -8,
    width: 34,
    height: 3,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
  },
  tabLabel: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '700',
  },
});
