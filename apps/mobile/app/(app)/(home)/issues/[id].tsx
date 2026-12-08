import { useEffect, useMemo, useRef, useState } from 'react';
import { router, useLocalSearchParams, Stack } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { WebView } from 'react-native-webview';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import type { InfiniteData } from '@tanstack/react-query';
import { useQueryClient } from '@tanstack/react-query';
import type { IssueFilter, ListIssuesResponse } from '@nevarro/api-client';
import { useIssue, useIssueEvent, issuesQueryKey } from '@nevarro/hooks';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import { IssueActionsSheet } from '../../../../src/components/IssueActionsSheet';
import { haptics } from '../../../../src/lib/haptics';
import { getApiBaseUrl, readAuthToken } from '../../../../src/lib/api';
import { BRAND_BG } from '../../../../src/lib/theme';

// Detect a deliberate tap inside the WebView (not a scroll, not a link) and
// surface it to RN so a center tap can toggle the reading chrome.
const TAP_DETECTOR = `(function () {
  if (window.__nevarroTap) return true;
  window.__nevarroTap = true;
  var sx = 0, sy = 0, st = 0, moved = false;
  document.addEventListener('touchstart', function (e) {
    var t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now(); moved = false;
  }, { passive: true });
  document.addEventListener('touchmove', function (e) {
    var t = e.touches[0];
    if (Math.abs(t.clientX - sx) > 10 || Math.abs(t.clientY - sy) > 10) moved = true;
  }, { passive: true });
  document.addEventListener('touchend', function (e) {
    if (moved || Date.now() - st > 300) return;
    var el = e.target;
    while (el) { if (el.tagName === 'A' || el.tagName === 'BUTTON' || el.tagName === 'INPUT') return; el = el.parentElement; }
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage('tap');
  }, { passive: true });
  true;
})();`;

export default function IssueScreen() {
  const params = useLocalSearchParams<{ id: string; filter?: string }>();
  const id = typeof params.id === 'string' ? params.id : null;
  const filter: IssueFilter = (params.filter as IssueFilter) ?? 'inbox';

  const issueQuery = useIssue(id);
  const eventMutation = useIssueEvent({ filter });
  const queryClient = useQueryClient();

  const sheetRef = useRef<BottomSheetModal>(null);
  const [chromeVisible, setChromeVisible] = useState(true);

  // The issue body is served by an authenticated endpoint (personalized per
  // user), so the WebView must send the bearer token on its top-level request.
  const [authToken, setAuthToken] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    readAuthToken().then((token) => {
      if (active) setAuthToken(token);
    });
    return () => {
      active = false;
    };
  }, []);

  // Neighbours come from whichever list the reader was opened from, read
  // straight out of the query cache — no extra fetch.
  const siblings = useMemo<string[]>(() => {
    const data = queryClient.getQueryData<InfiniteData<ListIssuesResponse>>(
      issuesQueryKey({ filter }),
    );
    return data?.pages.flatMap((page) => page.items.map((item) => item.id)) ?? [];
  }, [queryClient, filter]);

  const index = id ? siblings.indexOf(id) : -1;
  const prevId = index > 0 ? siblings[index - 1] : null;
  const nextId = index >= 0 && index < siblings.length - 1 ? siblings[index + 1] : null;

  // Track time-on-issue and POST a READ event with readingSeconds on exit.
  const openedAt = useRef<number>(Date.now());
  useEffect(() => {
    openedAt.current = Date.now();
    return () => {
      if (!id) return;
      const elapsed = Math.round((Date.now() - openedAt.current) / 1000);
      eventMutation.mutate({ issueId: id, type: 'READ', readingSeconds: elapsed });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  function goTo(targetId: string | null) {
    if (!targetId) return;
    haptics.select();
    router.replace({ pathname: '/(app)/(home)/issues/[id]', params: { id: targetId, filter } });
  }

  function toggleChrome() {
    haptics.select();
    setChromeVisible((visible) => !visible);
  }

  if (!id) {
    return (
      <View style={styles.center}>
        <Text>Missing issue id</Text>
      </View>
    );
  }

  if (issueQuery.isLoading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator />
      </View>
    );
  }

  if (issueQuery.error || !issueQuery.data) {
    return (
      <View style={styles.center}>
        <Text>Couldn&apos;t load this issue.</Text>
      </View>
    );
  }

  const issue = issueQuery.data;

  return (
    <View style={styles.container}>
      <Stack.Screen
        options={{
          title: issue.sender.fromName,
          headerBackTitle: 'Inbox',
          headerShown: chromeVisible,
          headerRight: () => (
            <Pressable
              onPress={() => {
                haptics.select();
                sheetRef.current?.present();
              }}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Issue actions"
            >
              <Ionicons name="ellipsis-horizontal" size={22} color="#171717" />
            </Pressable>
          ),
        }}
      />
      <StatusBar hidden={!chromeVisible} animated style="auto" />

      {chromeVisible ? (
        <Animated.View
          entering={FadeIn.duration(150)}
          exiting={FadeOut.duration(150)}
          style={styles.subjectBar}
        >
          <Text style={styles.subject} numberOfLines={2}>
            {issue.subject}
          </Text>
        </Animated.View>
      ) : null}

      {authToken ? (
        <WebView
          originWhitelist={['*']}
          source={{
            uri: `${getApiBaseUrl().replace(/\/$/, '')}/issues/${encodeURIComponent(id)}/body`,
            headers: { Authorization: `Bearer ${authToken}` },
          }}
          style={styles.webview}
          startInLoadingState
          injectedJavaScript={TAP_DETECTOR}
          onMessage={(event) => {
            if (event.nativeEvent.data === 'tap') toggleChrome();
          }}
        />
      ) : (
        <View style={[styles.webview, styles.center]}>
          <ActivityIndicator />
        </View>
      )}

      {/* Edge tap zones for prev/next, mid-height so corners stay free. */}
      {prevId ? (
        <Pressable
          style={[styles.edgeZone, styles.edgeLeft]}
          onPress={() => goTo(prevId)}
          accessibilityRole="button"
          accessibilityLabel="Previous issue"
        />
      ) : null}
      {nextId ? (
        <Pressable
          style={[styles.edgeZone, styles.edgeRight]}
          onPress={() => goTo(nextId)}
          accessibilityRole="button"
          accessibilityLabel="Next issue"
        />
      ) : null}

      <IssueActionsSheet
        ref={sheetRef}
        target={{ id, subject: issue.subject, senderName: issue.sender.fromName }}
        onAction={(issueId, type) => {
          eventMutation.mutate({ issueId, type });
          sheetRef.current?.dismiss();
          if (type === 'ARCHIVED' || type === 'UNSUBSCRIBED') router.back();
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: BRAND_BG },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  subjectBar: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 8 },
  subject: { fontSize: 18, fontWeight: '600', color: '#0a0a0a' },
  webview: { flex: 1 },
  edgeZone: {
    position: 'absolute',
    top: '18%',
    bottom: '18%',
    width: 36,
  },
  edgeLeft: { left: 0 },
  edgeRight: { right: 0 },
});
