# Unwired-MVP sweep — loose ends

**Status: Largely Resolved** — three genuinely-unwired surfaces completed and
merged in **PR #265** (`f69e1b3`, 2026-07-20). Remaining items below are
deliberate scope boundaries, not defects.

## What shipped (PR #265)

1. **Savings milestone** — `nextUnseenMilestone` now takes `{ stats, savings }`
   and fires the "first $20 saved by canceling" moment (`savings-20`, keyed to
   `SavingsSummary.totalSavedCents >= 2000`). `MilestoneWatcher` now mounts in
   `HomeShell` too (not just the legacy `/inbox`).
2. **Account deletion** — `DELETE /auth/me` (password or OAuth-email confirm) →
   cascade delete → clears session; `DeleteAccountDialog` in Danger Zone;
   `hasPassword` added to the user response.
3. **Reader highlights** — `Highlight` model + `GET/POST/DELETE
/issues/:id/highlights` (subscription-gated, IDOR-safe) + offset anchoring
   (`lib/reader/highlights.ts`) wired into the Home `ReaderOverlay`.

## Second sweep — ShareDialog orphan (PR #267, `77567cc`)

A deeper orphan pass (component **exports vs importers**, not just api-client
method callers) found **`ShareDialog` was built + merged (#168) but never
imported** after the reading-Home redesign. Both readers' "Share" buttons
native-shared the **private, auth-gated `/issue/:id` URL** — useless to a
recipient. Mounted `ShareDialog` in `ReaderOverlay` + `IssuePage` so Share now
creates a public `/s/:token` link; `shareIssue()` stays for referral/app shares
(those were always public URLs). Added the (previously missing) `ShareDialog`
test. **Lesson:** the method-caller heuristic missed this — `createShare` read as
"wired" because its _only_ caller (`ShareDialog`) counted, even though the
component itself was unmounted. Orphan-**component** detection is the necessary
complement.

## Sweeps #3 + #4 — orphaned admin backends (PR #269, `993cf63`)

Two more deep searches. #4 (client-interaction completeness) was clean. #3
(backend/data reachability) found **both admin backends that had no UI** and
wired both:

- **Admin newsletter-requests** (`GET/PATCH /admin/newsletter-requests`) —
  users submit "please carry this" (wired) but no admin could review them.
  Added `AdminNewsletterRequests` page + client/hooks/route/cross-links/test.
- **Admin master senders** (`GET/POST /admin/senders`, Phase 6 master-address
  ingest) — register + roster, no UI. Added `AdminSenders` page (form + list) +
  client/hooks/route/cross-links/test.

Both reachable via Settings → "Open admin" → the admin hub. Backends were
already tested server-side. Other #3 checks clean: only dead model is
`OAuthConnection` (OAuth/Gmail token scaffold, key-gated); every BullMQ queue
has a worker + producer; new-edition push fires on every issue-creation path.

**Every non-key-gated unwired thing found across all four sweeps is now fixed
and merged.** The only untouched items require API keys and cannot be built
without them: Plaid, Stripe checkout/portal, Google/Apple/Gmail OAuth, and all
AI (Ask, reader summaries, Assistant space).

## Deliberately skipped (need API keys / AI — per the request)

Plaid card-statement connect, Stripe checkout/portal, Google/Apple/Gmail OAuth
sign-in, and all AI (Ask assistant, reader AI summaries, Assistant space). These
remain "coming soon"/disabled until their keys/config land.

## Open loose ends (minor, non-blocking)

- **Mobile parity** — all three surfaces are web-only. The Expo app has no
  account-deletion, savings-milestone, or highlights UI yet.
- **Highlights are Home-reader-only** — wired into `ReaderOverlay` (the `/home`
  reader), not the standalone `/issue/:id` `IssuePage`. If highlights should
  appear there too, reuse `applyHighlights` + the same hooks against that page's
  body element.
- **Account deletion has no email-confirmation step** — the original UI copy
  promised one; that needs live outbound mail (Postmark), so the shipped flow is
  immediate password/email-confirm instead. Revisit if an email receipt is
  wanted once mail is live.
- **No "undo"/soft-delete** — deletion is immediate and irreversible by design.
