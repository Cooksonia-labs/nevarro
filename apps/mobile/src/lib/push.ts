import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import type { ApiClient, PushPlatform } from '@nevarro/api-client';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: false,
    shouldSetBadge: false,
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

function platformOrNull(): PushPlatform | null {
  if (Platform.OS === 'ios') return 'ios';
  if (Platform.OS === 'android') return 'android';
  return null;
}

export interface PushRegistrationResult {
  ok: boolean;
  reason?: 'denied' | 'unsupported' | 'no-project-id';
  token?: string;
}

export async function enablePush(api: ApiClient): Promise<PushRegistrationResult> {
  if (!Device.isDevice) return { ok: false, reason: 'unsupported' };
  const platform = platformOrNull();
  if (!platform) return { ok: false, reason: 'unsupported' };

  const existing = await Notifications.getPermissionsAsync();
  let status = existing.status;
  if (status !== 'granted') {
    const requested = await Notifications.requestPermissionsAsync();
    status = requested.status;
  }
  if (status !== 'granted') return { ok: false, reason: 'denied' };

  const projectId =
    Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) {
    // No EAS projectId means Expo Go without it; still try, but warn.
    return { ok: false, reason: 'no-project-id' };
  }

  const tokenRes = await Notifications.getExpoPushTokenAsync({ projectId });
  const token = tokenRes.data;
  await api.registerPushToken(token, platform);
  return { ok: true, token };
}

export async function disablePush(api: ApiClient, token: string | null): Promise<void> {
  if (token) {
    try {
      await api.unregisterPushToken(token);
    } catch {
      // best effort
    }
  }
}
