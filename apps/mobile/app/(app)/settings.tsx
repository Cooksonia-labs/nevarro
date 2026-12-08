import { useState } from 'react';
import { router } from 'expo-router';
import { Alert, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError } from '@nevarro/api-client';
import {
  useApi,
  useAuth,
  useNotificationPreference,
  useUpdateNotificationPreference,
  useUpdateUsername,
} from '@nevarro/hooks';

const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,20}$/;
import { disablePush, enablePush } from '../../src/lib/push';
import { useSwipePrefs, type SwipeActionKind } from '../../src/lib/swipe-prefs';
import { haptics } from '../../src/lib/haptics';
import { elevation } from '../../src/lib/elevation';
import { BRAND_BG } from '../../src/lib/theme';

const SWIPE_OPTIONS: { value: SwipeActionKind; label: string }[] = [
  { value: 'ARCHIVED', label: 'Archive' },
  { value: 'SAVED', label: 'Save' },
  { value: 'SNOOZED', label: 'Snooze' },
];

export default function SettingsScreen() {
  const { user, logout } = useAuth();
  const api = useApi();
  const prefQuery = useNotificationPreference();
  const updatePref = useUpdateNotificationPreference();
  const { prefs, setPrefs } = useSwipePrefs();
  const insets = useSafeAreaInsets();
  const [busy, setBusy] = useState(false);
  const [pushToken, setPushToken] = useState<string | null>(null);

  const updateUsername = useUpdateUsername();
  const [username, setUsername] = useState(user?.username ?? '');
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [usernameSaved, setUsernameSaved] = useState(false);
  const usernameDirty = username.trim() !== (user?.username ?? '');

  const enabled = prefQuery.data?.notifyOnNewIssues ?? false;

  async function onSaveUsername() {
    const next = username.trim();
    setUsernameError(null);
    setUsernameSaved(false);
    if (!USERNAME_PATTERN.test(next)) {
      setUsernameError('3–20 characters: letters, numbers, and underscores.');
      return;
    }
    try {
      await updateUsername.mutateAsync(next);
      setUsernameSaved(true);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setUsernameError('That username is taken.');
      } else if (err instanceof ApiError && err.status === 400) {
        setUsernameError('That username isn’t allowed.');
      } else {
        setUsernameError('Couldn’t save your username — please try again.');
      }
    }
  }

  async function onToggle(next: boolean) {
    setBusy(true);
    try {
      if (next) {
        const res = await enablePush(api);
        if (!res.ok) {
          const message =
            res.reason === 'denied'
              ? 'Notification permission was denied. Enable it in system settings.'
              : res.reason === 'no-project-id'
                ? 'Expo project id missing — set extra.eas.projectId in app.json.'
                : 'Push notifications need a real device.';
          Alert.alert('Could not enable', message);
          return;
        }
        setPushToken(res.token ?? null);
        await updatePref.mutateAsync({ notifyOnNewIssues: true });
      } else {
        await disablePush(api, pushToken);
        setPushToken(null);
        await updatePref.mutateAsync({ notifyOnNewIssues: false });
      }
    } finally {
      setBusy(false);
    }
  }

  async function onLogout() {
    await logout();
    router.replace('/(auth)/login');
  }

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <Text style={styles.heading}>Settings</Text>

      <View style={styles.card}>
        <Text style={styles.label}>Signed in as</Text>
        <Text style={styles.value}>{user?.email ?? '—'}</Text>
        <Text style={styles.help}>Time zone: {user?.timezone ?? 'UTC'}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Username</Text>
        <Text style={styles.help}>A unique handle for your account. Your email stays your login.</Text>
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="username"
          value={username}
          onChangeText={(t) => {
            setUsername(t);
            setUsernameError(null);
            setUsernameSaved(false);
          }}
          maxLength={20}
          style={styles.input}
        />
        {usernameError ? <Text style={styles.error}>{usernameError}</Text> : null}
        {usernameSaved ? <Text style={styles.saved}>Saved</Text> : null}
        <Pressable
          onPress={onSaveUsername}
          disabled={!usernameDirty || updateUsername.isPending}
          android_ripple={{ color: 'rgba(255,255,255,0.2)' }}
          style={[
            styles.usernameSave,
            (!usernameDirty || updateUsername.isPending) && styles.usernameSaveDisabled,
          ]}
          accessibilityRole="button"
        >
          <Text style={styles.usernameSaveText}>
            {updateUsername.isPending ? 'Saving…' : 'Save username'}
          </Text>
        </Pressable>
      </View>

      {/*
        The "Your Nevarro address" card was removed with the delivery address
        itself: forwarding is not a user-facing pathway (the web dropped it at
        the onboarding rework), and the address is functionally a shared secret,
        so it no longer leaves the server at all.
      */}

      <View style={[styles.card, styles.toggleRow]}>
        <View style={{ flex: 1 }}>
          <Text style={styles.value}>New-issue push notifications</Text>
          <Text style={styles.help}>Send a push when a newsletter you subscribe to arrives.</Text>
        </View>
        <Switch value={enabled} onValueChange={onToggle} disabled={busy || prefQuery.isLoading} />
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>Swipe actions</Text>
        <Text style={styles.help}>Pick what a swipe on an inbox row does.</Text>
        <SwipeSelector
          title="Swipe right"
          value={prefs.rightSwipe}
          onChange={(value) => setPrefs({ ...prefs, rightSwipe: value })}
        />
        <SwipeSelector
          title="Swipe left"
          value={prefs.leftSwipe}
          onChange={(value) => setPrefs({ ...prefs, leftSwipe: value })}
        />
      </View>

      <Pressable
        onPress={onLogout}
        android_ripple={{ color: 'rgba(255,255,255,0.2)' }}
        style={[styles.logout, { marginBottom: Math.max(24, insets.bottom + 8) }]}
        accessibilityRole="button"
      >
        <Text style={styles.logoutText}>Log out</Text>
      </Pressable>
    </SafeAreaView>
  );
}

function SwipeSelector({
  title,
  value,
  onChange,
}: {
  title: string;
  value: SwipeActionKind;
  onChange: (value: SwipeActionKind) => void;
}) {
  return (
    <View style={styles.swipeRow}>
      <Text style={styles.swipeTitle}>{title}</Text>
      <View style={styles.segment}>
        {SWIPE_OPTIONS.map((option) => {
          const active = option.value === value;
          return (
            <Pressable
              key={option.value}
              onPress={() => {
                haptics.select();
                onChange(option.value);
              }}
              android_ripple={{ color: '#e5e5e5' }}
              style={[styles.segButton, active && styles.segButtonActive]}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
            >
              <Text
                style={[styles.segText, active && styles.segTextActive]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.3}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: BRAND_BG, paddingHorizontal: 16 },
  heading: { fontSize: 22, fontWeight: '600', marginVertical: 16, color: '#0a0a0a' },
  card: {
    backgroundColor: '#fff',
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#e5e5e5',
    ...elevation(1),
  },
  toggleRow: { flexDirection: 'row', alignItems: 'center' },
  label: { fontSize: 12, color: '#737373', marginBottom: 4 },
  value: { fontSize: 15, color: '#0a0a0a' },
  help: { fontSize: 12, color: '#737373', marginTop: 4 },
  input: {
    borderWidth: 1,
    borderColor: '#d4d4d4',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    marginTop: 8,
  },
  error: { color: '#b91c1c', fontSize: 12, marginTop: 6 },
  saved: { color: '#15803d', fontSize: 12, marginTop: 6 },
  usernameSave: {
    backgroundColor: '#171717',
    borderRadius: 6,
    paddingVertical: 10,
    alignItems: 'center',
    marginTop: 10,
    overflow: 'hidden',
  },
  usernameSaveDisabled: { opacity: 0.4 },
  usernameSaveText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  swipeRow: { marginTop: 12 },
  swipeTitle: { fontSize: 13, color: '#404040', marginBottom: 6 },
  segment: {
    flexDirection: 'row',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e5e5e5',
    overflow: 'hidden',
  },
  segButton: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    backgroundColor: '#fff',
  },
  segButtonActive: { backgroundColor: '#171717' },
  segText: { fontSize: 13, color: '#404040', fontWeight: '500' },
  segTextActive: { color: '#fff' },
  logout: {
    marginTop: 'auto',
    backgroundColor: '#171717',
    borderRadius: 6,
    paddingVertical: 12,
    alignItems: 'center',
    overflow: 'hidden',
  },
  logoutText: { color: '#fff', fontWeight: '600' },
});
