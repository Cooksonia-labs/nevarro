import { useMemo, useRef, useState } from 'react';
import { router } from 'expo-router';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import type { IssueEventType, IssueFilter, IssueListItem } from '@nevarro/api-client';
import { useIssueEvent, useIssues, type IssueQueryFilters } from '@nevarro/hooks';
import { SwipeableRow } from '../../../src/components/SwipeableRow';
import { IssueActionsSheet, type IssueActionTarget } from '../../../src/components/IssueActionsSheet';
import { useSwipePrefs } from '../../../src/lib/swipe-prefs';
import { haptics } from '../../../src/lib/haptics';
import { BRAND_BG } from '../../../src/lib/theme';

const FILTERS: { value: IssueFilter; label: string }[] = [
  { value: 'inbox', label: 'Inbox' },
  { value: 'saved', label: 'Saved' },
  { value: 'snoozed', label: 'Snoozed' },
  { value: 'archived', label: 'Archived' },
];

export default function InboxScreen() {
  const [filter, setFilter] = useState<IssueFilter>('inbox');
  const filters: IssueQueryFilters = useMemo(() => ({ filter }), [filter]);
  const issuesQuery = useIssues(filters);
  const eventMutation = useIssueEvent(filters);
  const { prefs } = useSwipePrefs();

  const sheetRef = useRef<BottomSheetModal>(null);
  const [sheetTarget, setSheetTarget] = useState<IssueActionTarget | null>(null);

  const issues: IssueListItem[] = useMemo(
    () => issuesQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [issuesQuery.data],
  );

  function fire(issueId: string, type: IssueEventType) {
    eventMutation.mutate({ issueId, type });
  }

  function open(issue: IssueListItem) {
    fire(issue.id, 'OPENED');
    // Pass the active filter so the reader can compute prev/next from this list.
    router.push({ pathname: '/(app)/(home)/issues/[id]', params: { id: issue.id, filter } });
  }

  function openActions(issue: IssueListItem) {
    haptics.select();
    setSheetTarget({ id: issue.id, subject: issue.subject, senderName: issue.sender.fromName });
    sheetRef.current?.present();
  }

  function changeFilter(next: IssueFilter) {
    if (next === filter) return;
    haptics.select();
    setFilter(next);
  }

  function refresh() {
    haptics.refresh();
    void issuesQuery.refetch();
  }

  // Filter chips ride along as the list header so the iOS large title collapses
  // smoothly on scroll instead of fighting a pinned sub-header.
  const filterBar = (
    <View style={styles.filterRow}>
      {FILTERS.map((f) => {
        const active = filter === f.value;
        return (
          <Pressable
            key={f.value}
            onPress={() => changeFilter(f.value)}
            style={[styles.filterChip, active && styles.filterChipActive]}
          >
            <Text
              style={[styles.filterText, active && styles.filterTextActive]}
              maxFontSizeMultiplier={1.4}
            >
              {f.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <View style={styles.container}>
      {issuesQuery.isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator />
        </View>
      ) : (
        <FlatList
          data={issues}
          keyExtractor={(item) => item.id}
          contentInsetAdjustmentBehavior="automatic"
          ListHeaderComponent={filterBar}
          contentContainerStyle={issues.length === 0 ? styles.empty : undefined}
          refreshControl={
            <RefreshControl refreshing={issuesQuery.isRefetching} onRefresh={refresh} />
          }
          onEndReached={() => {
            if (issuesQuery.hasNextPage && !issuesQuery.isFetchingNextPage) {
              issuesQuery.fetchNextPage();
            }
          }}
          ListEmptyComponent={<Text style={styles.emptyText}>No issues here yet.</Text>}
          renderItem={({ item }) => (
            <SwipeableRow
              rightSwipeAction={prefs.rightSwipe}
              leftSwipeAction={prefs.leftSwipe}
              onAction={(action) => fire(item.id, action)}
            >
              <Pressable
                onPress={() => open(item)}
                onLongPress={() => openActions(item)}
                delayLongPress={280}
                android_ripple={{ color: '#f0f0f0' }}
                style={styles.row}
              >
                <View style={styles.rowMain}>
                  <Text
                    style={[styles.sender, item.state === 'unread' && styles.unreadText]}
                    numberOfLines={1}
                  >
                    {item.sender.fromName}
                  </Text>
                  <Text style={styles.subject} numberOfLines={1}>
                    {item.subject}
                  </Text>
                  {item.snippet ? (
                    <Text style={styles.snippet} numberOfLines={1}>
                      {item.snippet}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            </SwipeableRow>
          )}
        />
      )}

      <IssueActionsSheet
        ref={sheetRef}
        target={sheetTarget}
        onAction={(issueId, type) => {
          fire(issueId, type);
          sheetRef.current?.dismiss();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: BRAND_BG },
  filterRow: {
    flexDirection: 'row',
    // Wrap rather than overflow when chips grow at large dynamic-type sizes.
    flexWrap: 'wrap',
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#e5e5e5',
    backgroundColor: '#fff',
  },
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#f5f5f5',
  },
  filterChipActive: { backgroundColor: '#171717' },
  filterText: { color: '#404040', fontSize: 13, fontWeight: '500' },
  filterTextActive: { color: '#fff' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyText: { color: '#737373' },
  row: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#f0f0f0',
    gap: 12,
    // Opaque so the swipe action panel stays hidden behind the row.
    backgroundColor: '#fff',
  },
  rowMain: { flex: 1, minWidth: 0 },
  sender: { fontSize: 13, color: '#525252', marginBottom: 2 },
  unreadText: { color: '#0a0a0a', fontWeight: '600' },
  subject: { fontSize: 15, color: '#171717' },
  snippet: { fontSize: 12, color: '#737373', marginTop: 2 },
});
