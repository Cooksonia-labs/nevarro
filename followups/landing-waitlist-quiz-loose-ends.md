# Landing — Waitlist + Quiz (loose ends)

**Status: Open** — Waitlist shipped on `feat/landing-waitlist-quiz`; the Quiz
half is **not built** because its spec never arrived.

## What shipped

Feature 1 of the "Flimsi — Feature Implementation Spec" (prepared 2026-06-30),
Waitlist portion only:

- **DB.** `WaitlistEntry` model + migration `20260701000000_add_waitlist_entries`
  (`waitlist_entries`: `id`, unique `email`, nullable `source`, `created_at`).
- **API.** Public `POST /auth/waitlist` (`apps/api/src/routes/auth.ts`) —
  `WaitlistBody` Zod (`email` + optional `source`), no auth. Idempotent:
  lowercases the email, `create` and catches P2002 → returns `{ created: false }`
  instead of erroring. New email → `{ created: true }`. 3 tests in
  `apps/api/tests/auth.test.ts` (create / case-insensitive dup / invalid email).
- **Client + hook.** `joinWaitlist(email, source?)` on `@nevarro/api-client`
  (`WaitlistResponse`), `useJoinWaitlist()` in `@nevarro/hooks`.
- **Web.** `apps/web/src/pages/marketing/Waitlist.tsx` at `/waitlist` — no chrome,
  centered email capture, `ErrorState` on submit failure, distinct copy for
  fresh signup vs. already-on-list, reads `?utm_source=` for attribution, reuses
  `ProblemSection` below the fold, links to `/quiz`.

Gates green: typecheck (all workspaces), lint (all), api 38/38 (auth file),
web 236/238 (2 pre-existing skips).

## Not done / open

- **The Quiz page (`/quiz`) is NOT built.** Section 1.2 of the spec was
  truncated in the prompt — only the Waitlist (1.1) came through. `Quiz.tsx`
  and the `/quiz` route do not exist, so the "Take the 60-second quiz →" link on
  `/waitlist` currently falls through to the branded 404. **Resume:** get the
  1.2 Quiz spec, then add `apps/web/src/pages/marketing/Quiz.tsx` + the `/quiz`
  route (branch already named `feat/landing-waitlist-quiz` to cover both).
- **Social proof count is hardcoded** `WAITLIST_COUNT = 0` (bump by hand, or wire
  a real `GET /auth/waitlist/count`). At 0 it reads "Be among the first…".
- **`source` is first-touch** — a repeat submit doesn't overwrite the original
  utm_source (create-with-catch, not upsert). Fine for attribution; note if
  last-touch is ever wanted.
- **No rate limiting** on the public endpoint — an abuser could stuff the table.
  Add a limiter before real launch.
- **Not in the a11y/visual CI route lists** — `/waitlist` isn't in
  `playwright.a11y.config.ts` or `public-screens.spec.ts`. Add it if we want
  axe/visual coverage (page uses AA tokens throughout).
- **Remaining spec features** (Auth, Onboarding, Inbox, Cost intelligence) were
  also truncated from the prompt — none started.

## UTM passthrough (Task 2.3, on `feat/landing-conversion`)

- **Capture.** `apps/web/src/lib/utm.ts` — `captureUtm()` snapshots
  `utm_source/medium/campaign/content` off the landing URL into `sessionStorage`
  (per-tab, cleared on tab close); `getStoredUtm()` returns only the keys seen.
  Called once in `main.tsx` on load, before the router strips the query string.
  Covered by `apps/web/tests/utm.test.ts` (4 tests).
- **Waitlist persistence — full, end-to-end.** `WaitlistEntry.metadata Json?` +
  migration `20260701010000_add_waitlist_metadata`; `WaitlistBody` accepts an
  optional `metadata` string-record (values capped 1024); the handler stores it.
  `joinWaitlist(email, source?, metadata?)` + `useJoinWaitlist` thread it, and
  both `Waitlist.tsx` and `Quiz.tsx` send `getStoredUtm()`. New api test asserts
  the round-trip (`auth.test.ts`, now 39 passing).
- **Signup threads it but does NOT persist — deferred by choice.** `Signup.tsx`
  sends `metadata` on `/auth/register` and `SignupInput` carries it, but
  `SignupBody` has no `metadata` field, so Zod silently strips it — nothing lands
  on the `User`. Chosen (over the user) to avoid a core-`User`-table migration in
  this step. **To wire later:** add `metadata Json?` to `User` (or a dedicated
  `SignupAttribution` table) + migration, add `metadata` to `SignupBody`, and
  store it in `registerUser`. The client already sends it, so only the backend
  needs touching.

## Safe-resume sequence

1. `git fetch && git diff origin/main..feat/landing-waitlist-quiz` (confirm not
   already merged by a parallel session).
2. Migration is unapplied on any real DB — `prisma migrate deploy` when deploying.
3. Get the Quiz (1.2) spec + the rest of the doc, build `Quiz.tsx` on the same
   branch.
