/**
 * Browser-side Web Push plumbing: feature detection, permission, and the
 * service-worker + PushManager subscription dance. Server calls (VAPID key,
 * subscribe/unsubscribe) live in `use-web-push.ts` via the typed API client —
 * this module stays free of app/network concerns so it's easy to reason about.
 */

import { API_BASE } from '../config';

const SW_URL = `/sw.js?api=${encodeURIComponent(API_BASE)}`;

export interface SerializedSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/**
 * iOS/iPadOS, including every third-party browser there — they are all WebKit,
 * and all inherit Safari's push rules.
 *
 * iPadOS 13+ reports a desktop UA, so the `MacIntel` + touch-points pair is the
 * standard way to catch an iPad that is lying about being a Mac.
 */
export function isIosWebKit(userAgent: string = navigator.userAgent): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
  return (
    typeof navigator !== 'undefined' &&
    navigator.platform === 'MacIntel' &&
    navigator.maxTouchPoints > 1
  );
}

/** True when the page is running as an installed app rather than a browser tab. */
export function isInstalledStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  // `navigator.standalone` is the iOS-only signal; the media query covers the rest.
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return iosStandalone || window.matchMedia?.('(display-mode: standalone)').matches === true;
}

/**
 * Why push is unavailable, when it is — so the UI can offer a way forward
 * instead of a dead end.
 *
 * iOS exposes `PushManager` **only** to a site installed to the Home Screen, so
 * on iOS Safari in a normal tab the capability check fails for a reason the
 * user can actually fix. Everywhere else, unsupported really is unsupported.
 */
export type PushUnsupportedReason = 'ios-needs-install' | 'unsupported';

export function pushUnsupportedReason(): PushUnsupportedReason | null {
  if (isWebPushSupported()) return null;
  if (isIosWebKit() && !isInstalledStandalone()) return 'ios-needs-install';
  return 'unsupported';
}

export type PushPermission = NotificationPermission | 'unsupported';

export function notificationPermission(): PushPermission {
  if (!isWebPushSupported()) return 'unsupported';
  return Notification.permission;
}

/** VAPID public keys are base64url; PushManager wants the raw bytes. */
function urlBase64ToUint8Array(base64Url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const base64 = (base64Url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function serialize(sub: PushSubscription): SerializedSubscription {
  const json = sub.toJSON();
  return {
    endpoint: json.endpoint ?? sub.endpoint,
    keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' },
  };
}

/**
 * Request permission, register the worker, and subscribe (reusing an existing
 * subscription if present). Throws if unsupported or permission is denied.
 *
 * `getVapidKey` is a callback rather than a value **on purpose**, and the order
 * of the two awaits below is load-bearing. Safari only honours
 * `Notification.requestPermission()` while it can still attribute the call to
 * the user's click; an `await` on a network round-trip beforehand can spend that
 * window and the prompt never appears — silently, with no error to catch. So the
 * permission prompt goes first and the key is fetched afterwards, once we know
 * there is a subscription worth making. Keeping the fetch behind a callback also
 * keeps this module free of app/network concerns.
 */
export async function subscribeBrowser(
  getVapidKey: () => Promise<string>,
): Promise<SerializedSubscription> {
  if (!isWebPushSupported()) throw new Error('Notifications are not supported in this browser.');

  const permission = await Notification.requestPermission();
  if (permission === 'denied') {
    // The hook re-reads permission after this throw, so Settings swaps in the
    // per-browser re-enable steps alongside this message.
    throw new Error('Notifications are blocked for this site — see the steps below to allow them.');
  }
  if (permission !== 'granted') {
    throw new Error(
      'Notifications stayed off — choose “Allow” when your browser asks, then try again.',
    );
  }

  const registration = await navigator.serviceWorker.register(SW_URL, { scope: '/' });
  await navigator.serviceWorker.ready;

  const existing = await registration.pushManager.getSubscription();
  const subscription =
    existing ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(await getVapidKey()),
    }));

  return serialize(subscription);
}

/** Tear down the local subscription; returns the endpoint to drop server-side. */
export async function unsubscribeBrowser(): Promise<string | null> {
  if (!isWebPushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  if (!subscription) return null;
  const { endpoint } = subscription;
  await subscription.unsubscribe().catch(() => {});
  return endpoint;
}

/** The endpoint of the active subscription, if this browser is subscribed. */
export async function currentSubscriptionEndpoint(): Promise<string | null> {
  if (!isWebPushSupported() || Notification.permission !== 'granted') return null;
  const registration = await navigator.serviceWorker.getRegistration();
  const subscription = await registration?.pushManager.getSubscription();
  return subscription?.endpoint ?? null;
}
