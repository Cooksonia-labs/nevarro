import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import type { IssueEventType } from '@nevarro/api-client';

// Haptics only exist on device. Guard web/simulator and swallow errors so a
// missing Taptic Engine never throws into a gesture/refresh handler.
const supported = Platform.OS === 'ios' || Platform.OS === 'android';

function run(fn: () => Promise<unknown>): void {
  if (!supported) return;
  void fn().catch(() => {
    /* best-effort: haptics are non-critical feedback */
  });
}

/** A single decisive "thunk" — used when a swipe crosses its commit threshold. */
function impact(style: Haptics.ImpactFeedbackStyle): void {
  run(() => Haptics.impactAsync(style));
}

export const haptics = {
  /** Light tick as a pull-to-refresh begins. */
  refresh: () => impact(Haptics.ImpactFeedbackStyle.Light),
  /** Selection change — chrome toggle, prev/next, filter switch, tab. */
  select: () => run(() => Haptics.selectionAsync()),
  /** Map a mutation to the feedback that matches its weight. */
  forEvent(type: IssueEventType): void {
    switch (type) {
      case 'SAVED':
        run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
        return;
      case 'ARCHIVED':
        impact(Haptics.ImpactFeedbackStyle.Medium);
        return;
      case 'SNOOZED':
        impact(Haptics.ImpactFeedbackStyle.Soft);
        return;
      case 'UNSUBSCRIBED':
        run(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
        return;
      default:
        run(() => Haptics.selectionAsync());
    }
  },
};
