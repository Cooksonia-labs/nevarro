# Recommendation dismissals — superseded by DOWN votes, table still present

**Status: Open** — the unreachable half was deleted; the Prisma model and its
table remain and want a deliberate drop migration.

## What was wrong

Two mechanisms existed for one intent — "stop recommending this newsletter" —
and only one of them worked.

**`RecommendationFeedback` with `signal: 'DOWN'`** is the live one. It has an
api-client method, a hook with optimistic removal, and two UIs
(`pages/Recommendations.tsx`, `components/home/DiscoverSpace.tsx`). The hybrid
ranker excludes down-voted senders. It is an upsert, so a later `UP` reverses it.

**`RecommendationDismissal`** meant the same thing and was dead at both ends:

- `POST /recommendations/:senderId/dismiss` existed but had **no api-client
  method and no UI** — nothing in web, mobile or the extension called it.
- Its only reader was `getRecommendations` in `recommendations-service.ts`,
  which had **zero callers** once the v2 hybrid ranker took over
  `GET /recommendations`. So the endpoint wrote rows nothing ever read.
- **Nothing cleared a dismissal any more.** `subscribeToSender` used to delete
  the row on subscribe; it was removed along with `POST /subscriptions` when the
  subscribe paths were unified, and the unified path never learned to. There is
  no `undismiss` and never was.

`apps/api/tests/stats.test.ts` carried an `it.skip` documenting the gap,
prescribing "re-enable once the hybrid ranker grows dismissal-aware filtering".

## Why that prescription was not followed

Teaching the ranker to honour dismissals would have made behaviour **worse**,
not better: a dismissal would become a **permanent, un-clearable** exclusion
from Discover, written by an endpoint no client can reach, with no undo
anywhere — strictly worse than `DOWN`, which at least can be reversed.

So the unreachable half was deleted instead, leaving `DOWN` as the single
mechanism: the dismiss route, `dismissRecommendation`, the dead v1
`getRecommendations`, the `RecommendationItem` / `RecommendationsQuery` schemas,
and the skipped test plus the tests for the removed endpoint.

## What is still open

- **The `RecommendationDismissal` model and its `recommendation_dismissals`
  table still exist.** Nothing reads or writes them now. Dropping a table is
  destructive and deserves its own migration and its own decision, rather than
  riding along on a cleanup — hence left in place.
- Any rows already written by the endpoint are inert. There is no known
  production writer (no client ever called it), so the table is expected to be
  empty, but that has not been checked against a live database.

## Safe resume sequence

1. Confirm `SELECT count(*) FROM recommendation_dismissals;` is 0 (or that the
   rows are disposable) on every environment that matters.
2. Drop the model from `schema.prisma` and write the `DROP TABLE` migration.
3. If a "dismiss" affordance is ever wanted that is distinct from a down-vote,
   design it as a state on `RecommendationFeedback` rather than a second table —
   the whole failure here was two rows meaning one thing.

## Also noticed, not fixed

`TopSenderQuery` in `apps/api/src/schemas/stats.ts` is likewise unreferenced,
but from an unrelated route. Left alone to keep this change one concern.
