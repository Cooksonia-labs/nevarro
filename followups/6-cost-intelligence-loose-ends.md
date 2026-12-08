# Task 6 — Cost Intelligence core features

Status: Open — shipped on `feat/cost-intelligence-v2`, real loose ends below.

Delivered the three requested pieces on top of the existing `/subscriptions`
cost surface:

- **6.1 Spend summary** — `GET /subscriptions/summary`
  (`totalMonthlyCents`, `lastMonthTotalCents`, `paidCount`, `freeCount`,
  `bestValue`, `worstValue`). Reuses `listSubscriptionsWithCost` so numbers
  match the list exactly. Rendered by extending `SpendCard` with a best/worst
  value row.
- **6.2 Cancel candidates** — `GET /subscriptions/cancel-candidates`
  (`getCancelCandidates` in `subscriptions-service.ts`): paid, subscribed
  > 60 days, delivered ≥ 1 issue in the last 30 days, open rate < 25%. Max 3,
  > worst engagement first. New `CancelCandidatesSection` replaces the old
  > client-side `CancelCandidateBanner`; each card's **Cancel** button opens the
  > existing `UnsubscribeDialog` (alternatives + three-tier cascade).
- **6.3 Savings** — `UserSaving` model + migration; a row is written
  (idempotent per user+sender) whenever the unsubscribe cascade runs for a
  paid sub. `GET /subscriptions/savings` → `{ totalSavedCents, cancelCount }`,
  shown as a "Saved $X by cancelling" stat in `SpendCard`.

Tests: `apps/api/tests/subscriptions-cost.test.ts` (summary, cancel-candidate
filtering, savings ledger incl. free-sub no-op + idempotency). typecheck + lint

- web suite green.

## Deliberate deviations from the written spec

- **Money is in cents, not dollars/`Float`.** The whole money domain in this
  repo is integer cents (`NewsletterSender.costCents`,
  `Subscription.costCentsOverride`), and the web formatters (`formatDollars`)
  expect cents. So the endpoints return `*Cents` fields and `UserSaving`
  stores `monthlyPriceCents Int` rather than the spec's `monthlyPrice Float`.
  If a dollars-based contract is actually wanted, it's a rename + a `/100`.
- **Cancel-candidate open rate requires ≥ 1 delivered issue in 30 days.**
  Avoids "0% of zero" flags on quiet-but-established paid subs and keeps the
  displayed open rate truthful.

## Real loose ends

- **Wire the "$ saved by cancelling" delight milestone.** It's defined but
  unwired (see CLAUDE.md → Delight & milestones); the backend metric it was
  waiting for now exists (`GET /subscriptions/savings` / `useSavings`).
- **Mobile parity.** The whole cost/subscriptions surface is web-only; the
  Expo app has no equivalent screen. Not a regression, but tracked.
- **Plaid billing import is still a disabled stub** (pre-existing) — real
  spend still comes from `sender.costCents` / `costCentsOverride`, not card
  statements.
- **No real-DB integration/visual baselines** for the new card/section beyond
  the API tests; screenshot baselines not captured.
- **`lastMonthTotalCents` is derived from the 12-month history's prior point**,
  which reflects _today's_ active/paid set rolled back by created-at, not a
  true historical snapshot — same limitation the existing spend delta has.
