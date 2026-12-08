# Inbox "Suggestions" tab — loose ends

**Status: Open** — shipped on `feat/inbox-suggestions-tab` (PR #215), web only.

## What shipped

A browsable **Suggestions** tab in the web inbox: a ranked list of unread
issues the taste agent backs, each with a per-issue "why". It's the expanded
form of the single "Top pick" card (`topPick === suggestions[0]`).

- **API (no schema change).** `rankUnreadInbox()` in `taste-service.ts` is now
  the shared ranking core; `getTopPick()` takes the first signal-backed pick and
  new `getSuggestions(limit=25)` returns the top-N signal-backed picks as full
  `IssueListItem` rows + a `reason`. Route `GET /inbox/suggestions?limit=`.
  Dismiss reuses the existing `InboxPickFeedback`.
- **Serializer reuse.** Extracted `toIssueListItem` + `buildIssueListItems(userId,
issueIds)` from `listIssues` (`issues-service.ts`) so suggestion rows serialize
  identically to the inbox list.
- **Client/hooks.** `getInboxSuggestions` + `InboxSuggestion` type; `useSuggestions`.
- **Web.** `SuggestionsList` reuses the inbox avatar + `QuickActions` primitives
  with a subtle reason line; the tab carries no glyph and no count badge.
  Tab is web-local (`InboxTab = IssueFilter | 'suggestions'`).
- **Verified live** against the demo user on a throwaway :3100/:5174 stack: 25
  ranked rows render in light + dark, reasons present, tab active.

## Not done / open

1. **Mobile parity.** The tab is web-only. The Expo inbox
   (`apps/mobile/app/(app)/(home)/index.tsx`) has no Suggestions surface. The API
   - `@nevarro/api-client` method are shared, so mobile can consume
     `getInboxSuggestions()` directly — needs a native segment/section + row.
2. **Pagination.** `getSuggestions` returns a single top-N page (default 25, max
   50), no cursor. Fine for a curated surface; add paging only if users want more.
3. **No dedicated suggestions feedback signal beyond dismiss.** Row dismiss reuses
   `InboxPickFeedback` DISMISS (a down-nudge). An explicit "more like this" from a
   suggestion row isn't wired (the Top pick card still owns up/down).
4. **Digest surface.** Suggestions are inbox-only; the email digest doesn't yet
   include a "picked for you" block. Tracked loosely alongside
   `5.1-inbox-taste-agent.md`.

## Safe resume

Branch `feat/inbox-suggestions-tab`; PR #215. All added tests green
(`apps/api/tests/inbox.test.ts`, `apps/web/tests/SuggestionsList.test.tsx`),
full workspace typecheck/lint/format clean.
