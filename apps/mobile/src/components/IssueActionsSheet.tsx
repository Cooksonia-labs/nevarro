import { forwardRef, useCallback } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  BottomSheetBackdrop,
  type BottomSheetBackdropProps,
  BottomSheetModal,
  BottomSheetView,
  TouchableOpacity,
} from '@gorhom/bottom-sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { IssueEventType } from '@nevarro/api-client';
import { haptics } from '../lib/haptics';

export interface IssueActionTarget {
  id: string;
  subject: string;
  senderName: string;
}

interface IssueActionsSheetProps {
  target: IssueActionTarget | null;
  onAction: (issueId: string, type: IssueEventType) => void;
}

const ACTIONS: {
  type: IssueEventType;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  danger?: boolean;
}[] = [
  { type: 'SAVED', label: 'Save', icon: 'bookmark-outline' },
  { type: 'SNOOZED', label: 'Snooze', icon: 'time-outline' },
  { type: 'ARCHIVED', label: 'Archive', icon: 'archive-outline' },
  { type: 'UNSUBSCRIBED', label: 'Unsubscribe', icon: 'mail-unread-outline', danger: true },
];

/**
 * Long-press (inbox) / overflow (reader) action menu, presented as a native
 * bottom sheet. Parent owns the ref + target issue and dismisses on action.
 */
export const IssueActionsSheet = forwardRef<BottomSheetModal, IssueActionsSheetProps>(
  function IssueActionsSheet({ target, onAction }, ref) {
    const insets = useSafeAreaInsets();

    const renderBackdrop = useCallback(
      (props: BottomSheetBackdropProps) => (
        <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} />
      ),
      [],
    );

    return (
      <BottomSheetModal
        ref={ref}
        enableDynamicSizing
        backdropComponent={renderBackdrop}
        handleIndicatorStyle={styles.handle}
      >
        <BottomSheetView style={[styles.content, { paddingBottom: insets.bottom + 12 }]}>
          {target ? (
            <>
              <View style={styles.headerBlock}>
                <Text style={styles.title} numberOfLines={1}>
                  {target.subject}
                </Text>
                <Text style={styles.sub} numberOfLines={1}>
                  {target.senderName}
                </Text>
              </View>
              {ACTIONS.map((action) => (
                <TouchableOpacity
                  key={action.type}
                  style={styles.row}
                  onPress={() => {
                    haptics.forEvent(action.type);
                    onAction(target.id, action.type);
                  }}
                  accessibilityRole="button"
                >
                  <Ionicons
                    name={action.icon}
                    size={22}
                    color={action.danger ? '#b91c1c' : '#171717'}
                  />
                  <Text
                    style={[styles.rowLabel, action.danger && styles.danger]}
                    maxFontSizeMultiplier={1.6}
                  >
                    {action.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </>
          ) : null}
        </BottomSheetView>
      </BottomSheetModal>
    );
  },
);

const styles = StyleSheet.create({
  handle: { backgroundColor: '#d4d4d4', width: 36 },
  content: { paddingHorizontal: 8, paddingTop: 4 },
  headerBlock: {
    paddingHorizontal: 12,
    paddingBottom: 8,
    marginBottom: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#e5e5e5',
  },
  title: { fontSize: 15, fontWeight: '600', color: '#0a0a0a' },
  sub: { fontSize: 13, color: '#737373', marginTop: 2 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 12,
    paddingVertical: 14,
    borderRadius: 10,
  },
  rowLabel: { fontSize: 16, color: '#171717' },
  danger: { color: '#b91c1c' },
});
