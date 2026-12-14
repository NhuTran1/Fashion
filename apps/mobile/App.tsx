import { StatusBar } from 'expo-status-bar';
import React from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppShell } from './src/components/AppShell';
import { AppProvider } from './src/state/AppContext';

/** Root Expo application component wrapping AppProvider and AppShell. */
export default function App(): React.ReactElement {
  const app = (
    <AppProvider>
      <StatusBar style="dark" />
      <AppShell />
    </AppProvider>
  );
  return Platform.OS === 'android' ? <SafeAreaProvider>{app}</SafeAreaProvider> : app;
}
