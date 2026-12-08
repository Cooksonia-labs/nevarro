# Five subscribe paths, four of them unprovisioned

**Status: Fixed 2026-08-21** — `feat/discover-subscribe-through-manager`. Kept as
the record of what the paths were and why they were merged, because the shape of
the mistake is more reusable than the fix.

## What was wrong

Five user-facing surfaces subscribed five different ways. Only one provisioned.

| Call site                       | Path                                           | `Subscription` | catalog row            | provisions | signup       |
| ------------------------------- | ---------------------------------------------- | -------------- | ---------------------- | ---------- | ------------ |
| `NewsletterDiscover`            | materialize **+** search `/subscribe`          | ✅             | ⚠️ 404 for non-catalog | ❌         | catalog only |
| `OnboardingSuggestions`         | materialize **only**                           | ✅             | ❌ never called        | ❌         | ❌           |
| `Signup.tsx` (landing hand-off) | materialize **+** search `/subscribe`          | ✅             | ⚠️ same 404            | ❌         | catalog only |
| `SourcesGrid`                   | `POST /sources/:id/subscribe`                  | ✅             | ✅                     | ✅         | ✅           |
| `DiscoverSpace`                 | `POST /subscriptions` (`useSubscribeToSender`) | ✅             | ❌                     | ❌         | ❌           |

**Mobile and extension were checked and are clean** — mobile offers unsubscribe
only; the extension's `getVerdict` is read-only and its only POSTs are
`/auth/login` and `/auth/extension`.

Two independent mechanisms produced the same symptom, which is why finding one
did not find the other:

1. **The 404.** `/discover` returned results with **no `source` key**, the client
   read an absent key as "in the catalog", sent only an id, and
   `_catalog.by_id` missed for anything crawler-discovered → `404 Unknown
newsletter`. The inbox subscription still succeeded, so Discover showed real
   subscriptions as **not subscribed**.
2. **No call at all.** `OnboardingSuggestions` never contacted the search
   service. This one failed _silently_ — Discover at least surfaced a toast.
   First-run is the worst place for it.

Confirmed in production: `canadaehx.substack.com` and `rossboulton1.substack.com`
(real, via Discover) read `subscribed=false`, while `numlock.com` and `tldr.tech`
(created by probing) read `subscribed=true`. The UI was exactly inverted.

## What shipped

All five now call **`POST /subscriptions/subscribe`** → `subscribeUserToSource`,
so every subscription records `provisionState`, `deliverySource`, an ingest alias
and a `sourceId`, and the search service is always told.

Judgement calls made while building, each with a reason:

- **Record and attempt are now separate.** Routing through the manager inherited
  the `subscription-manager.ts:221` gate, which skipped the _whole_ search call
  when the feed seeded — so the catalog row still would not have been written for
  the common case, and the drift would have survived the fix that existed to
  remove it. `attempt_signup: false` (new, defaults true) records the follow
  without asking a publisher. The gate on the _signup_ is unchanged, which is
  what the decision to keep line 221 was actually about.
- **The bridge keys on `source.domain`, not `source.id`.** Catalog rows are keyed
  by the same id `/discover` results carry — the domain. `source.id` is a Nevarro
  cuid; sending it recorded a row nothing could ever match, and would have pushed
  genuine catalog newsletters down the web-result branch. This was a pre-existing
  bug on the `SourcesGrid` path.
- **One shared burst limiter.** Two subscribe routes each building their own
  would have given a caller the sum of both budgets. `subscribe-guard.ts` holds a
  module-level instance so the limit is the limit however you arrive.
- **`/discover` states `source` rather than letting the client infer it.**
  Membership is tested with the same `by_id` the subscribe applies.

## Still open

- **`/subscriptions/materialize` remains** and is still reachable. It is the
  seeding primitive with its own contract (`issuesSeeded` genuinely means "rows
  inserted by this call", pinned by an idempotency test), but nothing stops a new
  client calling it to subscribe and reintroducing exactly this. Consider making
  it internal, or renaming it so the distinction is unmissable.
- **`useSubscribeToSender` / `POST /subscriptions` still exist** with no caller.
  Left in place rather than deleted in the same change; removing them is a
  separate, safe cleanup.
- **Inbound ingestion and `alternatives.ts`** create subscriptions that will read
  `deliverySource = UNKNOWN`. Inbound arguably has a claim to `PUBLISHER` — mail
  arriving _is_ publisher delivery, and that is the un-stick signal
  [`publisher-delivery-has-no-unstick-signal.md`](publisher-delivery-has-no-unstick-signal.md)
  wants. Not touched here.

## The reusable part

The scope was wrong twice, in the same way: "the path we scoped to wasn't the
path that runs." Both times the enumeration felt complete. What finally settled
it was grepping **every** caller across all four client surfaces and every
server-side write, rather than reasoning from the component that seemed obvious.

The tell each time was the same: a field that was `null` in production for rows
that should have had it (`provisionUpdatedAt`, `sourceId`, `ingestAddress`).
**A column that is null for every row is evidence the writer never ran** — worth
checking before assuming which code path produced the data.
