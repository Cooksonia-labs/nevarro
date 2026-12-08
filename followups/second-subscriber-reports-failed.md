# Every subscriber after the first is told the subscription FAILED

**Status: Fixed 2026-08-20** — `fix/second-subscriber-provision-state`. Found while
writing the `deliverySource` tests (#393), fixed in the follow-up PR rather than
bundled into it.

## What happens

Two users subscribe to the same publication. The first is fine. The second is
told the subscription failed — while the edition sits readable in their inbox.

```
a@example.com: issuesSeeded=1 provisionState=ACTIVE
               detail="Seeded 1 recent edition from the publisher's feed."
               INBOX_ITEMS=1

b@example.com: issuesSeeded=0 provisionState=FAILED
               detail="We could not find a feed or a public signup page for this publisher."
               INBOX_ITEMS=1        <-- the edition IS there and readable
```

The `detail` string is not merely unhelpful, it is **false**: the feed was found,
parsed, and is delivering.

## Why

`newsletter-seed-service.ts:200` keys dedupe on

```ts
const contentHash = createHash('sha256').update(`${senderId}:${item.guid}`).digest('hex');
```

That is **global, not per-user** — correct in itself, since master mode stores one
issue per edition and fans it out. But it means the second subscriber to a given
publication creates no new rows, so `materialized.issuesSeeded === 0`.

`subscription-manager.ts` then feeds that straight into the policy:

```ts
const provider = materialized.issuesSeeded > 0 ? unavailable : await attemptProviderSignup(…)
const decision = decideProvisioning({ seededIssues: materialized.issuesSeeded, … })
```

`decideProvisioning` rule 1 (`seededIssues > 0 → ACTIVE via rss`) does not fire,
nothing else matches, and it falls through to the terminal
`FAILED / no_public_signup`. The subscription is `firstProvision`, so the
transition guard lets the demotion through.

**`issuesSeeded` is being used as a proxy for "does this publication deliver",
but it actually measures "did _this call_ create rows".** Those diverge the moment
a publication has more than one subscriber.

## Why nobody has seen it

Production has exactly **one user**. It fires the first time a second user
subscribes to anything already subscribed — i.e. immediately on any real signup
growth, and most likely on the most popular publications first.

## What was actually wrong — three gates, one bad number

`issuesSeeded` was read as "does this publication deliver" in **three** places,
not two. All of them were fixed by the same substitution:

1. the **provider-signup gate** — called the provider for a publication already
   delivering, so every second-and-subsequent subscribe burned a signup attempt
   on a path that should not have been running;
2. **`decideProvisioning` rule 1** — never fired, so the subscription fell to the
   terminal `FAILED / no_public_signup`;
3. the **source-registry status** in `upsertSource` — silently skipped (benign by
   omission, since subscriber #1 had already set it, but the same conflation).

## The fix

`subscribeUserToSource` now computes what the subscriber can actually read:

```ts
const deliverableIssues = await deps.prisma.newsletterIssue.count({
  where: { senderId: materialized.senderId },
});
```

and feeds that to all three gates. `ProvisioningInput.seededIssues` was renamed
`deliverableIssues` to stop the field inviting the same mistake, and the ACTIVE
detail was reworded from "Seeded N recent editions" — false for a subscriber who
seeded nothing — to "N recent editions … are ready to read".

Two things corroborate that this was a correction rather than a redefinition:

- The policy's own test names already described the intended semantics — _"is
  ACTIVE when the feed already put editions in the inbox"_, _"prefers readable
  editions over anything the provider said"_. The policy always meant deliverable;
  the manager fed it the wrong number.
- `checkSubscriptionStatus` (the **read** path) already counted issues by sender.
  Only the write path disagreed. The fix aligns them.

`materializeSubscription`'s own `issuesSeeded` is untouched — there it genuinely
means "rows inserted by this call", and its idempotency test asserts exactly that.

## One thing the fix exposed

Making the denominator correct broke a test from #393 that had been passing for
the wrong reason: it relied on the re-subscribe decision being `FAILED` to skip
the `deliverySource` write. With the correct number a re-subscribe legitimately
re-evaluates to ACTIVE-via-rss and would have relabelled an observed `PUBLISHER`
as `RSS`.

`decideProvisioning` checks readable editions (rule 1) _before_ a provider
confirmation (rule 2), so any publisher who also runs a feed resolves to
`via: 'rss'` on every subsequent run. `nextDeliverySource` therefore makes
`PUBLISHER` **sticky** — the two are not mutually exclusive, and email is the
better channel when we know it exists.

## Re-provisioning

Rows written between #393 and this fix carry `delivery_source = 'UNKNOWN'` where
they should say `RSS`. See the re-provision note in the fix PR.
