import { useState } from 'react';
import { Link, router } from 'expo-router';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { ApiError, ONBOARDING_COMPLETE_STEP } from '@nevarro/api-client';
import { useAuth, useUpdateOnboardingStep } from '@nevarro/hooks';
import { BRAND_BG } from '../../src/lib/theme';

/** The device's IANA zone (Hermes ships Intl), or UTC when unavailable. */
function detectTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export default function SignupScreen() {
  const { signup } = useAuth();
  const updateStep = useUpdateOnboardingStep();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit() {
    setError(null);
    if (password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }
    setSubmitting(true);
    try {
      await signup({ email: email.trim(), password, timezone: detectTimezone() });
      // Mobile has no first-run flow, so signing up *is* finishing it. Two
      // reasons this is a write rather than something the web app special-cases:
      //
      //   1. Crossing ONBOARDING_COMPLETE_STEP is the only thing that seeds the
      //      welcome issue (api `services/onboarding-service.ts`). Without it a
      //      mobile signup lands on a genuinely empty inbox and stays there.
      //   2. It keeps the web gate in HomeShell honest. That gate exists to
      //      rescue web signups abandoned mid-flow, and it can only tell an
      //      abandoned account from a finished one if every client that
      //      finishes first-run says so.
      //
      // Best-effort, mirroring the web flow: a failed write must never block the
      // account the user just created. Worst case they see /onboarding once, on
      // the web, and completing it is harmless.
      try {
        await updateStep.mutateAsync(ONBOARDING_COMPLETE_STEP);
      } catch {
        // Swallowed on purpose — see above.
      }
      router.replace('/(app)');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setError('An account with that email already exists');
      } else {
        setError('Something went wrong creating your account');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.container}
    >
      <Text style={styles.title}>Create your Nevarro account</Text>

      <Text style={styles.label}>Email</Text>
      <TextInput
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        value={email}
        onChangeText={setEmail}
        style={styles.input}
      />

      <Text style={styles.label}>Password</Text>
      <TextInput
        autoCapitalize="none"
        autoComplete="new-password"
        secureTextEntry
        value={password}
        onChangeText={setPassword}
        style={styles.input}
      />

      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Pressable
        accessibilityRole="button"
        onPress={onSubmit}
        disabled={submitting}
        style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
      >
        {submitting ? (
          <ActivityIndicator color="#fff" />
        ) : (
          <Text style={styles.buttonText}>Create account</Text>
        )}
      </Pressable>

      <View style={styles.footer}>
        <Text style={styles.muted}>Already have an account? </Text>
        <Link href="/(auth)/login" style={styles.link}>
          Log in
        </Link>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 24, justifyContent: 'center', backgroundColor: BRAND_BG },
  title: { fontSize: 24, fontWeight: '600', marginBottom: 24, color: '#0a0a0a' },
  label: { fontSize: 13, fontWeight: '500', marginBottom: 4, color: '#404040' },
  input: {
    borderWidth: 1,
    borderColor: '#d4d4d4',
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    marginBottom: 12,
  },
  error: { color: '#b91c1c', marginBottom: 8 },
  button: {
    backgroundColor: '#171717',
    borderRadius: 6,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  buttonPressed: { opacity: 0.85 },
  buttonText: { color: '#fff', fontWeight: '600', fontSize: 15 },
  footer: { flexDirection: 'row', justifyContent: 'center', marginTop: 16 },
  muted: { color: '#737373' },
  link: { color: '#171717', textDecorationLine: 'underline' },
});
