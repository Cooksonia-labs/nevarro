# Stack Review — loose ends

**Status: Open (built, dark in prod until `ANTHROPIC_API_KEY` is set)**

Built on `feat/stack-review`. "What's happening" panels that summarize what the
newsletters in a Stack are actually talking about this week — trending topic
chips (label + trend arrow + spread) plus a one-line narrative, grounded in real
editions and cited.

## What's done

- **`StackReview` model** + hand-written migration `20260729120000_add_stack_reviews`.
  `(stackId, windowStart)` unique is both the cache key and the trend baseline.
- **`apps/api/src/services/stack-review/`** — `window` (UTC-Monday bucketing),
  `corpus` (subscribed editions + Typesense catalog fallback per stack item),
  `prompt`, `parse` (validates/renormalizes model output), `service` (one
  non-streaming Anthropic call), `rollup` (pure cross-stack merge, zero extra
  calls), `stack-review-service` (cache-or-generate + P2002 concurrency guard).
- **Routes** — `GET /stacks/:id/review`, `GET /stacks/review/rollup`. Owner-scoped
  (404 not 403); both 503 when `isAskConfigured` is false.
- **Client** — `packages/api-client/src/stack-reviews.ts`,
  `packages/hooks/src/use-stack-review.ts` (`retry: false`, 30-min `staleTime`).
- **UI** — `ReviewPanel` (one component, two mount points: top of `StacksSpace`
  and top of `StackDetail`), `TopicChip`, plus the two data wrappers. Renders
  **nothing** on loading/error/503/no-topics, so an unconfigured install sees the
  Stacks space exactly as before.
- **`HomeIcons`** gained `TrendingDown` + `Minus` (joining `TrendingUp`) for the
  trend arrows — within that module's documented extension path.
- **Tests** — 55 new: `window` (7), `parse` (22, adversarial), `rollup` (12),
  `prompt`/request-body (14) as pure units; `tests/stack-reviews.test.ts` (10)
  for caching/owner-scoping/503/retry/unsub-exclusion end-to-end; `ReviewPanel`
  (18) + `stack-review-panels` (11) on the web side.
- **`/dev/stack-review-fixtures`** — deterministic fixture page, both themes,
  eyeballed light + dark.

## What's NOT done

- `[backend]` **`ANTHROPIC_API_KEY` is not provisioned**, locally or in prod. Both
  endpoints 503 and **both panels render nothing** — the feature is invisible to
  users until the key is set. Nothing else blocks it. Same blocker as
  [`entity-ai-enrichment.md`](entity-ai-enrichment.md) and the Ask assistant.
- **Never verified against a real model.** Every test injects a fake `fetchImpl`,
  so the prompt has never been run through Claude. The parser is hardened for bad
  output, but _topic quality_ — whether the model picks "on-device AI" over
  "technology" — is unmeasured. Check this first once the key lands.
- **No mobile surface.** Web only; `apps/mobile` has no Stacks screens at all.
- **Not shown on shared stacks** — deliberate (the grounding includes the owner's
  own subscribed editions), decided with the user. Revisiting would need a
  separate catalog-only generation path.
- **Thin in practice today.** Inbox ingestion is blocked on DNS/MX, so most
  stacks have few or no local editions; reviews will lean on the catalog tier
  until real mail flows.
- **No visual-regression baseline.** The fixture route exists and was eyeballed,
  but no spec was added to `apps/web/e2e-visual/`.
- **No cost ceiling.** One call per stack per week, generated on first view. A
  user with 20 stacks triggers 20 sequential calls on their first Stacks visit of
  the week. Fine at current scale; would want a cap or a worker if stacks-per-user
  grows.

## Safe resume

```bash
git worktree add .claude/worktrees/stack-review feat/stack-review   # or reuse
pnpm install --prefer-offline
# with a key set, the honest first check is topic quality, not plumbing:
#   ANTHROPIC_API_KEY=... pnpm dev:api   → open /home?space=stacks
pnpm --filter @nevarro/api exec vitest run tests/stack-reviews.test.ts
pnpm --filter @nevarro/web exec vitest run tests/ReviewPanel.test.tsx
# styling without a key:
pnpm exec vite --port 5199 --strictPort   # from apps/web
#   → http://localhost:5199/dev/stack-review-fixtures?theme=dark
```
