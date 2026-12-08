# The derived-column clobber keeps recurring — collapse the two columns

> **Status: Open.** Three occurrences on 2026-09-03, each found by a test rather
> than by review. This is an argument for finishing Task 6's cutover, not a bug
> to fix a fourth time.

## The shape

`commitTransition` writes **both** columns by design — one decided, one derived:

```ts
subscribeState: to,
provisionState: toProvisionState(to),   // derived
```

That is correct and is the whole point of the design: the two cannot drift
because only one is decided. But during the transition period a second writer
still exists — the legacy paths that set `provisionState` directly, for reasons
that are also correct (`docs/ACCOUNT-ARCHITECTURE.md` §3: `provisionState`
answers "can the reader see content", and the RSS short-circuit makes that
genuinely `ACTIVE` while no publisher has heard of the reader).

So every call site that does both must **order them**: state machine first,
legacy write last. Get it backwards and the derived value silently overwrites a
decision that was correct.

## Three occurrences, same day

1. **`confirmPendingSignup`.** The walk to `VERIFYING` derived `PENDING` and
   overwrote `provisionState: ACTIVE`, flipping a just-confirmed subscription's
   chip back to _Connecting_. Caught by `confirmation-loop-ingestion.test.js`.

2. **`subscribeUserToSource`.** The hand-off walk ran after the final update, so
   `AWAITING_CONFIRMATION` derived `PENDING` and overwrote the decision the
   function had just made — leaving the **DB saying PENDING while the DTO
   returned to the caller said ACTIVE**. Hidden until the queue guard was
   removed, because before that the walk never ran at all.

3. **`planExtraFills`** is not this bug, but it is the same _class_: two things
   distinguished by a field that is empty in the real world (`name: ""`), so an
   equality test silently matched the wrong one.

## Why sequencing is not a durable fix

Each fix is a comment saying "ORDER MATTERS" above two adjacent writes. That
works until someone adds a third call site, or moves one of the two lines, or —
as in case 2 — removes an unrelated guard that was accidentally suppressing the
whole path. None of those are unreasonable changes, and none of them look
dangerous.

The invariant "these two columns agree" is currently maintained by convention at
every call site. It should be structural.

## The recommendation

Finish the Task 6 cutover: make `subscribeState` the only decided value and
`provisionState` a **read-time projection** rather than a stored column that
anything writes. Then:

- there is no second writer to order against,
- `toProvisionState` has exactly one caller,
- and the RSS short-circuit keeps working, because it can set the _reader-facing_
  answer without touching the machine.

Interim guard worth having either way: a test asserting
`toProvisionState(row.subscribeState) === row.provisionState` for every row
after any write. It cannot be written today because it fails at row birth — see
`provision-state-birth-divergence.md`, which is the same two-columns problem
from the creation side.

## Related

- `provision-state-birth-divergence.md` — the columns disagree at insert, for
  the same underlying reason.
- `docs/ACCOUNT-ARCHITECTURE.md` §3 — why the RSS short-circuit is load-bearing
  and must not be changed to fix this.
