# The digest footer rotates — what that left open

**Status: Open (three small items), 2026-10-16** — the rotation itself is done,
tested and eyeballed on `fix/digest-drop-count-rotate-recs`. What follows is the
work it deliberately did not do.

Asked for: "keep changing the recommended at the very bottom of the email, it
should not always be the same."

## What shipped

`digest-service.ts` was computing its own ranking: `newsletterSender.findMany({
take: limit * 4 })` with **no `orderBy`** — an arbitrary twelve rows, so the
platform's most-subscribed newsletter was typically never a candidate — scored
by subscriber count, with no time term at all. Same three names every day.

It now asks `buildRecommendations` for a 24-deep pool and deals a hand per
reader-day: `(hash(userId) + localDayNumber) % 8`, striding the ranking so each
send carries a top-tier, a middling and a deep pick. 8 hands is derived, not
picked — it is the smallest count exceeding the 7-day maximum gap `daysOfWeek`
can express, so consecutive sends are fully disjoint for every schedule the
product allows.

Four latent defects closed for free by using the real ranker: synthetic
`%.flimsi.local` senders (a reader could be recommended **their own** web-clips
or welcome sender), DOWN-voted senders, the `where: { userId }` with no status
filter that made an unsubscribed newsletter permanently unrecommendable, and
the unordered candidate pool.

## Open

- **`RecommendationDismissal` is dead code.** `schema.prisma:1224`,
  `@@unique([userId, senderId])`, and the only reference in the repo is
  `prisma.recommendationDismissal.deleteMany()` in `tests/stats.test.ts:64`.
  Nothing writes it; the hybrid ranker does not read it. The digest deliberately
  does **not** filter on it — a guard against a table nothing populates reads
  like a feature and is not one. Either wire a producer (the Discover card has
  the obvious affordance) or drop the model; leaving it is the state that
  misleads.
- **The footer links are one URL for all three.** `DigestRecommendationProps`
  gained a `url` so the block is not inert text, but every row points at
  `/home?space=discover` because there is no per-sender surface to deep-link to:
  `/newsletter/:slug` is catalog-backed and a recommended sender need not be in
  the static catalog, `/creator/:id` is a person in the search entity graph
  rather than a `NewsletterSender`, and `HomeShell` reads only `space` from the
  query string. Giving Discover a `q` param (or a `sender` param) is the small
  web change that would fix this properly.
- **The reason ladder exists in two files.**
  `apps/api/src/services/recommendations/reason.ts` and
  `DiscoverSpace.tsx`'s `reasonFor` render the same precedence — the components
  are shared, the prose is each surface's own, which is the house pattern
  (`taste/score-inbox.ts` has a third). They cannot share an implementation:
  `apps/api` does not depend on `@nevarro/api-client`. Each names the other in a
  comment and both pin their labels in tests. If a fourth surface appears,
  hoisting the ladder into a shared package becomes worth the workspace
  dependency.

## Worth knowing before touching this

- **Determinism is a requirement, not a preference.** `buildDigestProps` is
  called by the worker _and_ the live preview route, and a BullMQ retry
  re-renders. `Math.random()` would make the preview disagree with the mail that
  went out, and a retried send a different email.
- **`localDayNumber` must read the calendar date, not a floored instant.**
  Measured: in `Europe/London` the two local midnights either side of the
  2026-03-29 BST transition are 23 hours apart, so
  `Math.floor(startOfLocalDay(d, tz).getTime() / 86_400_000)` returns a delta of
  **0** across them and the reader gets the same three recommendations two days
  running, once a year. The calendar version returns 1. Pinned in
  `digest-recommendation-rotation.test.ts`.
- **Thin pools degrade, they do not rotate.** Under 6 candidates there is one
  hand and the top three are served every day; the property test enumerates
  exactly which pool sizes and send gaps can repeat rather than hiding them.

## Safe resume

```bash
pnpm --filter @nevarro/api exec vitest run tests/digest-recommendation-rotation.test.ts
pnpm --filter @nevarro/api exec vitest run tests/digest-recommendations.test.ts   # live PG
pnpm --filter @nevarro/api exec vitest run tests/digest-subject.test.ts
pnpm --filter @nevarro/api exec vitest run email
pnpm typecheck && pnpm lint && pnpm format:check
```

Run the DB-backed files one at a time — two at once produces unrelated-looking
mass failures that are pure contention.

To look at it: there is still no `/dev/emails` route and no
`POSTMARK_SERVER_TOKEN` locally, so render `renderDigestEmail(props)` to files
and serve them over HTTP (not `file://` — the publisher chips fetch
`apiOrigin/logo?…`). Build two props differing only in the day seed; the three
footer rows must change together.
