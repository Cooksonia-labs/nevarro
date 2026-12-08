import { type ReactNode, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Swipeable, {
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import { Ionicons } from '@expo/vector-icons';
import { haptics } from '../lib/haptics';
import type { SwipeActionKind } from '../lib/swipe-prefs';

const ACTION_META: Record<
  SwipeActionKind,
  { label: string; icon: keyof typeof Ionicons.glyphMap; bg: string }
> = {
  ARCHIVED: { label: 'Archive', icon: 'archive-outline', bg: '#15803d' },
  SAVED: { label: 'Save', icon: 'bookmark-outline', bg: '#2563eb' },
  SNOOZED: { label: 'Snooze', icon: 'time-outline', bg: '#b45309' },
};

function ActionPanel({ kind, align }: { kind: SwipeActionKind; align: 'flex-start' | 'flex-end' }) {
  const meta = ACTION_META[kind];
  return (
    <View style={[styles.action, { backgroundColor: meta.bg, alignItems: align }]}>
      <View style={styles.actionInner}>
        <Ionicons name={meta.icon} size={22} color="#fff" />
        <Text style={styles.actionLabel} maxFontSizeMultiplier={1.4}>
          {meta.label}
        </Text>
      </View>
    </View>
  );
}

interface SwipeableRowProps {
  children: ReactNode;
  /** Action revealed by dragging the row to the right (finger moves →). */
  rightSwipeAction?: SwipeActionKind;
  /** Action revealed by dragging the row to the left (finger moves ←). */
  leftSwipeAction?: SwipeActionKind;
  onAction: (action: SwipeActionKind) => void;
}

/**
 * A newsletter row that commits an action on a decisive swipe, the way Mail /
 * Reeder do. Gesture-handler's terminology is mirror-flipped from the user's:
 * its `renderLeftActions` panel is what a *rightward* drag reveals, and
 * `onSwipeableOpen('left', …)` fires for that same rightward drag. We translate
 * here so the public props read in finger-direction terms.
 */
export function SwipeableRow({
  children,
  rightSwipeAction,
  leftSwipeAction,
  onAction,
}: SwipeableRowProps) {
  const ref = useRef<SwipeableMethods>(null);

  function commit(action: SwipeActionKind | undefined, swipeable: SwipeableMethods) {
    swipeable.close();
    if (!action) return;
    haptics.forEvent(action);
    onAction(action);
  }

  return (
    <Swipeable
      ref={ref}
      friction={2}
      overshootFriction={8}
      leftThreshold={72}
      rightThreshold={72}
      renderLeftActions={
        rightSwipeAction ? () => <ActionPanel kind={rightSwipeAction} align="flex-start" /> : undefined
      }
      renderRightActions={
        leftSwipeAction ? () => <ActionPanel kind={leftSwipeAction} align="flex-end" /> : undefined
      }
      onSwipeableOpen={(direction, swipeable) => {
        commit(direction === 'left' ? rightSwipeAction : leftSwipeAction, swipeable);
      }}
    >
      {children}
    </Swipeable>
  );
}

const styles = StyleSheet.create({
  action: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  actionInner: {
    alignItems: 'center',
    gap: 2,
    minWidth: 64,
  },
  actionLabel: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '600',
  },
});
