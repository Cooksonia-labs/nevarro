# The emailed edition is the product; RSS is the bootstrap

**Status: Open** — the signup gate is reversed, feed refresh is suppressed once a
reader is on `PUBLISHER`, and **the cross-source duplicate case was closed
2026-09-01** at the read layer (this banner said "NOT closed" until then). What
stays open is upstream of all of it: no provider signup has ever succeeded
against a real publisher, so nothing has reached `PUBLISHER` in production yet.

## The decision

The maintainer, 2026-08-31:

> Nevarro is an inbox for newsletters, not a feed reader. RSS is the bootstrap so
> a new account isn't empty; the emailed edition is the product. A working feed
> blocking the email path has the priority backwards.

This reverses the 2026-08-20 reasoning recorded in
[`rss-vs-email-catalog-measurements.md`](rss-vs-email-catalog-measurements.md),
which treated RSS as an equivalent source.

## What changed

**1. A working feed no longer suppresses publisher signup.**
`subscription-manager.ts` set `recordOnly = deliverableIssues > 0` and sent
`attempt_signup: false`, so any publication whose feed parsed was never asked for
an email subscription. Removed. Recording the follow is unchanged — that half was
always correct and is still asserted.

The old gate justified itself as "every subscriber after the first pays for a
signup on a publication already delivering to them". That does not survive
per-reader aliases: subscriber #2 holds their own `u-XXXX+slug@` address and is
not subscribed at the publisher merely because subscriber #1 is. Their signup was
never a duplicate — skipping it is what left them on excerpts.

Effect: reachable email delivery rises from ~9% of the catalog toward the 26.1%
ceiling (the substack + ghost slice that has a handler at all).

**2. Feed refresh stops for a reader on `PUBLISHER`.**
`feed-refresh-worker.ts`, in three places — sender selection, the `lastIssueAt`
advance, and the new-edition notification. **Per-subscription, not per-sender:**
one publication can have one reader on `PUBLISHER` and another still on `RSS`, and
a sender-wide skip would silently empty the second reader's inbox. A test covers
exactly that case.

`lastIssueAt` is excluded too, because claiming freshness on the strength of an
edition a reader never received would mask a publisher that had gone quiet.

## Cross-source duplicates — CLOSED 2026-09-01 at the read layer

The analysis below was right that the copies cannot be **merged**, and wrong to
conclude that nothing could be done. Merging was never the only option:
suppressing per reader, at the read layer, leaves both rows untouched and so
keeps the invariant intact in both directions.

Shipped in `services/subscriptions/publisher-supersedes.ts`:

- **Read path** — `listIssues` hides a feed sender's editions for a reader who
  holds a `PUBLISHER` subscription with the same `sourceId`. `sourceId`, not
  domain: `upsertSender` takes a sender's domain from the `From:` header, so
  every Substack publication shares `substack.com`.
- **Refresh path** — `supersededUserIdsForSender` excludes those readers from the
  `lastIssueAt` bump and the new-edition push.

**Two things this taught, both worth keeping.**

1. **The cutoff is load-bearing.** Suppressing the sender outright destroys the
   back catalogue — the seeded feed editions are the only thing in the inbox
   until the publisher's first email lands, so hiding them at the flip is the
   `inbox 8 → 1` regression again, in a new place.
   `alias-handed-to-owner.test.ts` ("keeps the reader's feed back catalogue when
   the first email arrives") **failed and caught it**. Suppression now applies
   only from `provisionUpdatedAt` on the `PUBLISHER` subscription; no cutoff
   means no suppression.
2. **The #446 feed-refresh check was necessary but not sufficient.** It tested
   `deliverySource` on the discovery sender's _own_ subscription — but that row
   stays `RSS` and a _separate_ subscription on the publisher's real sender is
   the one promoted. It never fired for the case it was written for. Same
   sender-split blind spot as the dedupe analysis below.

`readableEditionWhere` was not touched. That predicate is the sealed-box
invariant — "may this reader see this row at all". Which of two copies to prefer
is a product rule and belongs beside it, not inside it.

## The original analysis, kept — why merging was rejected

The brief asked for dedupe on a non-body-hash key, preferring the emailed copy.
On inspection the two copies do not merely hash differently — they hang off
**different `NewsletterSender` rows**:

- the RSS copy sits under the synthetic `feed+<slug>@discovered…` sender;
- the emailed copy sits under the publisher's real sending domain.

`email-ingestion-worker.js` creates the second subscription deliberately (see its
"**Added, not moved**" comment — re-pointing the one subscription measured
inbox 8 → 1 on a real database). So any dedupe scoped by `senderId` matches
nothing, and a cross-sender key needs the discovery↔real sender relationship,
which is exactly the **sender split** that
[`new-user-content-path.md`](new-user-content-path.md) measured and left open as
a product call.

There is a second, harder constraint. A personalized emailed copy carries
`deliveredToUserId`; the RSS copy is global (`null`). Merging the emailed body
into the global RSS row would publish one reader's personalized edition — with
their name, referral code and `List-Unsubscribe` authority — to every subscriber
of that sender. **That is a sealed-box violation**, so "prefer the emailed copy"
cannot be implemented as an in-place upgrade of the shared row. It has to be a
per-reader preference applied at read time.

**Suppression (change 2) is therefore the mechanism that actually prevents
duplicates going forward** — no new RSS twin is created for a reader once the
publisher is mailing them. What remains uncovered:

- editions seeded **before** the flip to `PUBLISHER`, which stay in the inbox
  under the discovery sender;
- the window between a confirmed signup and the first emailed edition.

Both are historical/transitional rather than ongoing duplication. Closing them
needs the sender split resolved first, then a read-time preference — its own pass,
not a rider on this one.

## Test note

All four new/changed assertions fail when the source changes are stashed —
including the co-subscriber case (`[rssReader, emailReader]` vs `[rssReader]`) and
the `lastIssueAt` case. This is a genuine differential, not a set of
absence-assertions that pass trivially.

`subscription-second-subscriber.test.ts` previously required
`attempt_signup: false`. That assertion is **inverted, not deleted** — the "follow
is always recorded" half it also guarded is preserved and still asserted. The
comment there explains the reversal so the next reader does not restore it.

## Related

- [`publisher-delivery-has-no-unstick-signal.md`](publisher-delivery-has-no-unstick-signal.md)
  — `PUBLISHER` is sticky and this pass makes it far more reachable.
- [`confirmation-loop.md`](confirmation-loop.md) — the double opt-in half.
- `provider-signup.ts` still accepts `attemptSignup: false` on the wire. Nothing
  sets it now; the seam is left in place rather than ripped out, since a genuine
  record-only path may want it.
