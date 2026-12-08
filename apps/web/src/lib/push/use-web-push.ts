import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '@nevarro/hooks';
import {
  currentSubscriptionEndpoint,
  isWebPushSupported,
  notificationPermission,
  pushUnsupportedReason,
  subscribeBrowser,
  unsubscribeBrowser,
  type PushPermission,
  type PushUnsupportedReason,
} from './web-push';

export interface WebPushState {
  supported: boolean;
  /**
   * Why push is unavailable, when `supported` is false. `'ios-needs-install'`
   * is recoverable — the user adds the site to their Home Screen — so Settings
   * must not report it as a flat "not supported".
   */
  unsupportedReason: PushUnsupportedReason | null;
  permission: PushPermission;
  enabled: boolean;
  busy: boolean;
  error: string | null;
}

/**
 * Drives browser Web Push from the Settings UI: enable (permission + subscribe
 * + register on the server), disable, and send a test "tickle". Lives in the
 * web app (not @nevarro/hooks) because it touches browser-only APIs.
 */
export function useWebPush() {
  const api = useApi();
  const [state, setState] = useState<WebPushState>(() => ({
    supported: isWebPushSupported(),
    unsupportedReason: pushUnsupportedReason(),
    permission: notificationPermission(),
    enabled: false,
    busy: false,
    error: null,
  }));

  // The VAPID key, fetched ahead of the click so `enable()` usually has it in
  // hand. `subscribeBrowser` still prompts for permission before asking for it
  // (see the note there) — this only removes the round-trip from the path
  // between the prompt being granted and the subscription being made.
  const keyRef = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    const endpoint = await currentSubscriptionEndpoint();
    setState((s) => ({ ...s, permission: notificationPermission(), enabled: endpoint !== null }));
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!isWebPushSupported() || keyRef.current) return;
    // Best-effort warm-up. A failure here is not surfaced: `enable()` refetches
    // and reports properly, and an unconfigured server (503) must not paint an
    // error on a Settings page the user only opened to read.
    void api
      .getWebPushKey()
      .then(({ publicKey }) => {
        keyRef.current = publicKey;
      })
      .catch(() => {});
  }, [api]);

  const enable = useCallback(async (): Promise<boolean> => {
    setState((s) => ({ ...s, busy: true, error: null }));
    try {
      const subscription = await subscribeBrowser(async () => {
        if (keyRef.current) return keyRef.current;
        const { publicKey } = await api.getWebPushKey();
        keyRef.current = publicKey;
        return publicKey;
      });
      await api.subscribeWebPush(subscription);
      setState((s) => ({ ...s, busy: false, enabled: true, permission: notificationPermission() }));
      return true;
    } catch (err) {
      setState((s) => ({
        ...s,
        busy: false,
        error: err instanceof Error ? err.message : 'Could not enable notifications.',
        permission: notificationPermission(),
      }));
      return false;
    }
  }, [api]);

  const disable = useCallback(async () => {
    setState((s) => ({ ...s, busy: true, error: null }));
    try {
      const endpoint = await unsubscribeBrowser();
      if (endpoint) await api.unsubscribeWebPush(endpoint);
      setState((s) => ({ ...s, busy: false, enabled: false }));
    } catch (err) {
      setState((s) => ({
        ...s,
        busy: false,
        error: err instanceof Error ? err.message : 'Could not disable notifications.',
      }));
    }
  }, [api]);

  const sendTest = useCallback(async (): Promise<number> => {
    const { sent } = await api.sendTestWebPush();
    return sent;
  }, [api]);

  return { ...state, enable, disable, sendTest };
}
