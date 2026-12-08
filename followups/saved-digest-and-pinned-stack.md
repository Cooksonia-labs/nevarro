# Weekly saved-issues digest + pinned stack on Home — loose ends

**Status: Open** — both features are code-complete and green locally
(api 1243 passed / 2 env-only failures, web 790 passed, typecheck + lint +
format clean). What's left is surface parity and real-world verification.

Shipped on `feat/saved-digest-and-pinned-stack` as two commits:

- `feat(api): send a weekly email of the editions you saved`
- `feat(web): pin a stack to the top of Home`

## What's done

**Weekly saved-issues email**

- `UserDigestPreference.savedWeeklyEnabled` / `savedWeeklyDay` /
  `savedWeeklyLastSentAt` (migration `20260830120100_add_saved_weekly_digest`).
- `services/saved-digest-service.ts` — 7-day window, dedupe by issue, a later
  `ARCHIVED` cancels a save (compared by timestamp, so re-saving still counts).
- `runSavedDigestSweep` in `workers/digest-worker.ts`, on the same 5-minute tick
  as the daily sweep via `Promise.allSettled`.
- `packages/email/src/SavedDigestEmail.tsx`, `GET /digest/saved/preview`,
  a "Saved reads" section on `/settings/digest`, `DigestPreview variant="saved"`.
- 16 API tests.

**Pinned stack**

- `User.pinnedStackId` nullable FK (migration `20260830120000_add_pinned_stack`).
- `services/pinned-stack-service.ts`, `GET`/`PUT /stacks/pinned`.
- `components/home/PinnedStackCard.tsx` above the Home hero; pin button on every
  `StackCard`. `HomeIcons` gained `Pin`.
- 11 API tests + 9 web tests.

**Verified live, not just in tests** — API on :3113 + web on :5199 against a
throwaway `flimsi_verify` database, driven with real Chromium:

- Both migrations applied to a fresh database, and `prisma migrate diff` reports
  **no drift** on `users` / `user_digest_preferences` (the residual diff is the
  pre-existing pgvector + FK-ordering noise on tables this branch never touched).
- `PUT`/`GET /stacks/pinned` round-tripped over real HTTP; the card renders on
  `/home` in **both themes**, inside its container (`box.right <= main.right`),
  above the hero. Pin control reads `aria-pressed="true"` in the Stacks space.
- The email renders with real saved editions — 3 issues, newest-save first,
  "about 39 min of reading" — and the settings section shows
  **"Next send: Sun, Sep 6"** rather than firing immediately, which is the
  opt-in-watermark fix visible in the UI (the verification ran on a Sunday
  afternoon, so the un-fixed version would have sent within five minutes).

## What's NOT done

- **No mobile surface for either.** `apps/mobile` has neither the saved-reads
  settings row nor any pin affordance. Matches the existing mobile-parity gap
  tracked in `2.2.11-mobile-parity-loose-ends.md`.
- **No visual baselines and no authed-axe coverage** for the pinned card or the
  new settings section. `/dev/home-fixtures` has no `?pinned=1` variant, so the
  card cannot appear in a baseline shot at all — that fixture flag is the
  prerequisite for both.
- **`apps/web/tests/Digest.test.tsx` is still the pre-existing skipped
  placeholder**, so the settings form itself (including the new Saved reads
  section) has no web test. The behaviour behind it is covered server-side.
  Rewriting that file for `@nevarro/hooks` was out of scope here.
- **The weekly email has never actually been sent.** Like the daily digest it
  refuses to run without `POSTMARK_SERVER_TOKEN`, which is still unconfigured —
  see `public-beta-loose-ends.md` and `deployment-readiness.md`. Nothing about
  this feature is proven end-to-end through a real mailbox.
- **No unsubscribe granularity.** The RFC 8058 one-click header on the weekly
  email points at the same `EMAIL_UNSUBSCRIBE_SECRET` token as every other bulk
  send, so one-click opts the reader out of _all_ mail rather than just this. The
  in-app switch on `/settings/digest` is per-email; the header is not. Worth
  splitting if readers start using one-click on this specifically.
- **A stale pin is never cleaned up.** When a reader unsaves or loses access to a
  pinned stack, `getPinnedStack` returns null and Home stops showing it, but the
  `pinned_stack_id` row keeps pointing at it until they pin something else. It is
  harmless (access is re-checked on every read) — just untidy.

## Safe resume sequence

1. `git fetch && git diff origin/main..HEAD` — if empty, this merged already.
2. Add `?pinned=1` to `/dev/home-fixtures`, then baseline + authed-axe the card.
3. Mobile parity, if/when the mobile surface is being worked generally.
