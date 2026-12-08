# `GET /admin/delivery-metrics` — four numbers so "is delivery working" stops costing an investigation

**Status: Shipped 2026-09-13.** Open items at the bottom.

## Why it exists

"Has a publisher actually delivered an edition to a reader?" was, until this
landed, a question that cost a database session, a permission prompt, and a
correct understanding of which of **four** writers set `deliveredToUserId`. It
was asked, answered by hand, and would have been asked again.

The raw count is the trap. Four writers set the column:

| writer                                | kind         | sender                    |
| ------------------------------------- | ------------ | ------------------------- |
| `onboarding-service.ts:161` welcome   | `NEWSLETTER` | `welcome.flimsi.local`    |
| `clips-service.ts:125` web clip       | `WEB_CLIP`   | `web-clips.flimsi.local`  |
| `share-direct.ts:166` direct share    | `SHARED`     | `shared.flimsi.local`     |
| `email-ingestion-worker.js:462` alias | `NEWSLETTER` | **real publisher domain** |

Only the last means a publisher delivered something. `SELECT count(*) … WHERE
delivered_to_user_id IS NOT NULL` sums all four and answers nothing.

## The four numbers

`editionsDeliveredByPublisher` · `editionsDeliveredTotal` ·
`lastPublisherDeliveryAt` · `distinctPublishersDelivered`

Admin-only (`request.requireUser()` then `user.isAdmin`, 403 otherwise — the
same real check `/admin/editorial` and `/admin/feedback` use, not an unlinked
route). **Counts and one timestamp only.** No subject, sender name, address,
alias or body: a personalized edition carries the reader's name and a
`List-Unsubscribe` link that is authority to change their subscription with the
publisher, so this endpoint reports that deliveries exist without disclosing
anything about them. A test asserts the response has exactly those four keys, so
a field added later that carries a name fails in CI rather than in production.

## Two decisions worth not undoing

**`Subscription.deliverySource = PUBLISHER` is deliberately not joined.** It
corroborates a publisher delivery but is a column of `subscriptions` — a
different row, which can be absent, `UNKNOWN`, or deleted while the edition it
describes still sits in the table. Joining it would let a subscription edit
silently decrement a count of editions that were genuinely delivered. The
predicate here is intrinsic to the edition. Measured against production on
2026-09-13, both readings gave **9**, so this costs nothing today.

**The synthetic-sender test is one suffix, not a list.** Every sender Nevarro
manufactures ends `.flimsi.local` (`welcome`, `web-clips`, `shared`,
`discovered`, `import`). Matching the suffix means a sixth synthetic kind does
not silently start counting as a publisher.

## The guard was mutation-tested, and one half failed the first time

- Dropping the **domain** filter: `editionsDeliveredByPublisher` 1 → 2 (the
  welcome issue starts counting). Caught.
- Dropping **`kind: 'NEWSLETTER'`**: suite stayed **green**. With today's writers
  the domain filter alone is sufficient — clips and shares both hang off
  synthetic per-user senders, so `kind` never bit. It was untested defence.

The fix was a case constructing the arrangement `kind` exists for: a `WEB_CLIP`
and a `SHARED` row on a **real publisher** sender. No writer produces that today;
one added later would be miscounted without it. With that case, dropping `kind`
fails 0 → 2. Both halves now bite.

## Production reading at ship time (2026-09-13)

544 `newsletter_issues` total; 10 with `delivered_to_user_id` set — **9**
publisher deliveries (all one publication, daily, 2026-09-04 → 09-13) and 1
onboarding welcome. So the honest headline was never "10".

The payload, from running this service's exact predicate against the production
database inside the Railway `api` container:

```json
{
  "editionsDeliveredByPublisher": 9,
  "editionsDeliveredTotal": 10,
  "lastPublisherDeliveryAt": "2026-09-13T10:04:23.000Z",
  "distinctPublishersDelivered": 1
}
```

**Not yet read back over HTTP from the deployed endpoint**, because it is not
deployed: every GitHub Actions run is `startup_failure` at 0s and
`branches/main/protection` answers `403 Upgrade to GitHub Pro` — the plan has
lapsed, so CI cannot report, and Railway gates deploys on CI check suites. The
numbers above are the same query against the same database; the HTTP round-trip
is the one part still owed, and it unblocks itself when billing is restored. See
[`a-lapsed-github-plan-kills-ci.md`](../.claude/projects/-Users-me/memory/feedback_a_lapsed_github_plan_kills_ci_and_protection.md).

## Open

- **No UI surface.** It is an endpoint, not a card. Reading it is a `curl` with an
  admin session.
- **No alerting.** Nothing watches `lastPublisherDeliveryAt` going stale, which is
  the signal that ingestion has actually stopped. That is the natural next step
  and the reason the timestamp is in the payload at all.
- **`schema.prisma` should point at this endpoint** in the `deliveredToUserId`
  comment. Left out on purpose: PR #612 rewrites that same comment block, and
  editing it here would conflict two of my own open PRs. One line to add once
  #612 merges.
- Only ever measured against a database with one real publisher in it. The
  `distinctPublishersDelivered` number has not been seen above 1 in production.
