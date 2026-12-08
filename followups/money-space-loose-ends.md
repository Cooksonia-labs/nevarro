# Money space (reading Home) — loose ends

**Status: Open** — the Money space ("Newsletters & spend") shipped on
`feat/home-shell` (PR #227) as a read-only intelligence surface on the real
subscription/spend hooks. `apps/web/src/components/home/MoneySpace.tsx` +
`subscription-value.ts` (+ its unit test). This tracks what it deliberately
defers.

## Done

- KPI row: monthly spend + last-month trend (`useSubscriptionSummary`),
  could-save (from the value ranking), saved-so-far (`useSavings`).
- Value ranking: pure `valueScore()` (engagement discounted by cost-per-read)
  → Keep / Watch / Cancel / New verdict per active sub, unit-tested.
- "Worth pruning": the paid, low-value subs with the cost-per-read that flags
  them. Numbers derive from the same ranking so they can't contradict the
  on-screen verdicts.
- "Cheaper alternatives": `useAlternatives()` for the worst-value paid sub;
  self-omits when the sender has no embedding / no matches.

## Open

1. **Inline cancel / swap.** Cancel / Review / "Compare & swap" currently
   deep-link to the existing `/subscriptions` page, which owns the real
   three-tier unsubscribe cascade (`useUnsubscribeSubscription`) and the swap
   flow (`useSwapAlternative`). Bringing them inline needs the same
   confirm/undo affordances used elsewhere so a destructive cascade isn't one
   stray click away — do it deliberately, not as a drive-by.
2. **Value scorer is a client heuristic.** `valueScore()` is deterministic and
   explainable but ad hoc (read-rate − cost-per-read penalty). A first-class
   server "value/priority" endpoint (brief #3/#12) would let mobile + digest
   share it and would fold in the server's vetted cancel-candidate criteria
   (paid, >60 days subscribed, <25% open) which this space intentionally does
   **not** use — that endpoint returned empty on freshly-seeded data while the
   ranking clearly had low-value paid subs, so the space trusts the visible
   ranking instead.
3. **Renewal alerts (#11) — `[backend]`.** The prototype's "renews in N days" cards need
   renewal dates, which aren't modeled. Omitted (no fake data).
4. **Info-diet health report (#37) — `[backend]`.** The prototype's "+34% vs last month"
   needs a month-over-month info-diet metric. Replaced in the KPI row with the
   real "Saved so far" stat; the health metric is its own backend.
5. **Mobile parity + visual-regression baselines** for the Money surface, with
   the rest of the reading Home (see `reading-home-not-built.md` §D).
