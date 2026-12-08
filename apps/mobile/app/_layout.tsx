import { useMemo } from 'react';
import { Slot } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { QueryClientProvider } from '@tanstack/react-query';
import { ApiProvider, AuthProvider, createQueryClient } from '@nevarro/hooks';
import { createMobileApiClient, persistAuthToken } from '../src/lib/api';
import { SwipePrefsProvider } from '../src/lib/swipe-prefs';
import { BRAND_BG } from '../src/lib/theme';

export default function RootLayout() {
  const queryClient = useMemo(() => createQueryClient(), []);
  const apiClient = useMemo(() => createMobileApiClient(queryClient), [queryClient]);

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: BRAND_BG }}>
      <SafeAreaProvider>
        <BottomSheetModalProvider>
          <QueryClientProvider client={queryClient}>
            <ApiProvider client={apiClient}>
              <AuthProvider onTokenChange={persistAuthToken}>
                <SwipePrefsProvider>
                  <StatusBar style="auto" />
                  <Slot />
                </SwipePrefsProvider>
              </AuthProvider>
            </ApiProvider>
          </QueryClientProvider>
        </BottomSheetModalProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
