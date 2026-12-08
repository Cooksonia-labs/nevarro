import { Stack } from 'expo-router';
import { Platform } from 'react-native';
import { BRAND_BG } from '../../../src/lib/theme';

/**
 * The inbox tab is a native stack so opening an issue is a real push (slide-in
 * on iOS, shared-axis on Android) with a native back gesture, rather than the
 * old hidden-tab swap. The inbox keeps its own custom filter header; the issue
 * screen gets a native header (back chevron + sender title).
 */
export default function HomeStackLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: true,
        animation: Platform.OS === 'android' ? 'slide_from_right' : 'default',
        headerStyle: { backgroundColor: BRAND_BG },
        contentStyle: { backgroundColor: BRAND_BG },
      }}
    >
      <Stack.Screen
        name="index"
        options={{ title: 'Inbox', headerLargeTitle: Platform.OS === 'ios' }}
      />
      <Stack.Screen name="issues/[id]" />
    </Stack>
  );
}
