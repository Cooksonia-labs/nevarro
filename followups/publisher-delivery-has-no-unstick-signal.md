# `deliverySource = PUBLISHER` is sticky with no way to become un-stuck

**Status: Open** — created 2026-08-20 alongside
`fix/second-subscriber-provision-state`. The stickiness is deliberate and
correct; the **absence of an un-stick signal** is the gap. Not built on purpose.

## Why it is sticky

`decideProvisioning` checks readable editions (rule 1) _before_ a provider
confirmation (rule 2). So any subscription whose publisher also runs a public
feed resolves to `via: 'rss'` on every run after the first. Without stickiness, a
reader genuinely receiving email would be relabelled "via web feed" the next time
they touched the subscription — an observed fact discarded in favour of a weaker
one that merely happens to be evaluated first.

`nextDeliverySource` therefore refuses `PUBLISHER → RSS`.

## The gap this creates

**The same lie, opposite sign.** If publisher delivery ever _stops_, the column
keeps asserting `PUBLISHER` while content quietly comes from RSS again. Nothing
detects it. Three ways it can happen:

1. **A hard bounce** — the address stops accepting, the publisher drops it.
2. **The publisher purges their list** — common for inactive subscribers, and
   invisible to us because there is no "you were removed" signal.
3. **Address rotation** — the reader rotates their inbound address, so the
   address the publisher holds is retired. **This is the cleanest trigger to
   build against.**

## First candidate trigger: address rotation

`AccountAddress.retiredAt` already exists (rotation with a grace window, address
never re-issued — see [`account-entity-loose-ends.md`](account-entity-loose-ends.md)).
A publisher still mailing a **retired** address is exactly the case where
`PUBLISHER` has become false and nothing notices.

Sketch, not a design:

- On rotation, every subscription whose `ingestAddress` derives from the retired
  address is a candidate — its publisher holds an address that will stop working
  once the grace window closes.
- The honest transition is `PUBLISHER → UNKNOWN`, not `PUBLISHER → RSS`: we would
  know email is no longer assured, not that RSS has taken over. Whether RSS is
  delivering is a separate question the next provisioning run answers.
- Alternatively, on inbound delivery **to a retired address**, re-stick the
  subscription — that is a positive signal that the publisher is still mailing,
  just to the wrong place.

## Why it was not urgent — and why that changed on 2026-08-31

**The original reasoning, kept because it was correct at the time:**

> Nothing can be `PUBLISHER` yet. `attemptProviderSignup` has never returned
> `subscribed` in production — only Substack and Ghost have handlers (26.1% of the
> catalog, see [`rss-vs-email-catalog-measurements.md`](rss-vs-email-catalog-measurements.md)),
> and whether either actually works is still unmeasured. Until a real
> `PUBLISHER` row exists this is a latent gap rather than a live wrong answer.

**That premise no longer holds.** The double opt-in confirmation loop
([`confirmation-loop.md`](confirmation-loop.md)) introduced a _second_ way to
reach `PUBLISHER`, one that does not depend on `attemptProviderSignup` returning
`subscribed` at all: `confirmPendingSignup` in `subscription-manager.ts` sets
`deliverySource = 'PUBLISHER'` with `deliverySourceInferred: false` after we
follow a publisher's own confirmation link successfully.

So the first `PUBLISHER` row is now reachable in production without any further
work, and this gap is **live rather than latent** from the moment a reader
completes a confirmed signup. It was left unfixed deliberately in that pass —
the un-stick signal is its own design question, not a rider on the loop.

The candidate triggers listed above are unchanged. `AccountAddress.retiredAt`
remains the most promising.

## Do not read the code comment as reassurance

`nextDeliverySource` is documented as _"sticky until an explicit un-stick signal —
and no such signal exists yet"_ specifically so the next reader does not take it
as "PUBLISHER is permanent truth". If that comment ever gets shortened to
"PUBLISHER is sticky", this file is the reason it should not be.
