# AI provider abstraction — Phase 2 loose ends

**Status: Gemini connected 2026-08-16** — Phase 1 (the internal architecture) is
complete and tested, and `gemini` is now implemented and live on
`AI_PROVIDER=gemini` / `AI_MODEL=gemini-3.1-flash-lite`. Ask, Stack Review and
issue summaries were verified end to end through the real HTTP routes
(`pnpm --filter @nevarro/api ai-surfaces-smoke`) and in Chromium in both themes.
Per-edition insights are switched on (`INSIGHTS_ENABLED=true`); TTS remains off
because it needs an OpenAI-shaped `/audio/speech` endpoint that Gemini does not
provide.

**Two behaviours worth knowing before touching this layer:**

1. **Under Gemini every feature shares one model.** The provider ignores
   `AIRequest.model` and reads `AI_MODEL`, because each feature builds its
   request with `ANTHROPIC_ASK_MODEL` / `ANTHROPIC_MODEL` and forwarding a
   `claude-*` id to Gemini is a 404. The consequence: the per-edition insights
   pipeline loses the cheaper dedicated model `ANTHROPIC_MODEL` gave it and runs
   on `AI_MODEL` like everything else. If insight spend matters, that is the
   knob — a per-feature Gemini model var does not exist yet.

2. **A new provider needs a gate audit, not just an implementation.**
   `scripts/sample-insights.ts` refused to run against a fully credentialled
   Gemini deploy because it checked `config.ANTHROPIC_API_KEY` directly instead
   of `hasProviderCredential`. Every runtime path was already provider-aware; a
   one-off script was not. Sweep for the vendor-specific variable name, not just
   for compile errors.

## What landed

Every AI surface now goes through `apps/api/src/services/ai/`:
`AIRequest`/`AIResponse` (`types.ts`), a normalized `AIError` family
(`errors.ts`), `createAIService` (`ai-service.ts`), `resolveProvider`
(`provider-registry.ts`), per-call telemetry (`telemetry.ts`), Ask citation
marker validation (`citations.ts`), and three providers — `anthropic` (the only
implemented one), `fake` (deterministic, no network), `gemini` (placeholder).

All four call sites were migrated: Ask, Stack Review, insights, issue summaries.
`services/ai/providers/` is the only directory that may import a vendor SDK,
enforced by ESLint and by `apps/api/tests/vendor-sdk-boundary.test.ts`.

## Deliberately NOT built — record of decisions, so these aren't rebuilt by reflex

- **No `schemas.ts` in the AI layer.** `stack-review/parse.ts` already holds the
  zod schema for the model's structured output _and_ the validator that enforces
  it, with 24 adversarial tests. Moving the schema away from its validator makes
  the security boundary worse, not better.
- **No `{answer, citations, confidence}` JSON contract for Ask.** Ask streams
  prose; JSON mode would make users watch `{"answer":"The Fed rai…` arrive
  character by character, or kill streaming. And a model-authored citation list
  would be strictly _weaker_ than what ships — `routes/ask.ts` sends the
  retrieved set verbatim, before generation, which cannot hallucinate. What Ask
  genuinely lacked was validation of the `[n]` markers, and that is what
  `citations.ts` does. Revisit only alongside a decision to add a non-streaming
  Ask path.
- **No `ai_calls` database table.** The schema has no generic event model,
  nothing would query one yet, and a pino line carries the same fields.
  `IssueInsight` is the precedent if that changes.
- **No retries in any provider.** Deliberate; see the header of
  `anthropic-provider.ts`. Stack Review's tests pin exact call counts.

## Phase 2

1. **Implement `gemini-provider.ts`.** Steps are in `docs/AI_ACTIVATION.md` §0.
   The placeholder shows where each piece goes. Needs: the SDK (the only file
   allowed to import it), a credential in `config.ts`, a
   `hasProviderCredential` case, a `resolveProvider` case, and removal from the
   `assertProductionReady` guard.
2. **Usage tokens on the streaming path.** `readAnswerStream` ignores the
   Anthropic SSE events carrying usage (`message_start` / `message_delta`), so
   Ask reports no `inputTokens`/`outputTokens`. Threading a second channel out
   of an `AsyncGenerator` was judged not worth it in Phase 1. Non-streaming
   calls already report both.
3. **Stack Review rollup on a worker.** `stack-review-service.ts` generates
   missing per-stack reviews sequentially inside the request precisely so a
   reader with eight stacks doesn't fire eight concurrent model calls on one
   page load. The `insights.generate` BullMQ pattern is the natural home; the
   `(stackId, windowStart)` unique + P2002 catch already makes it concurrency-safe.
4. **Nothing has ever hit a real model.** Every test injects a fake, and no
   credential has been provisioned. The prompts remain unproven against live
   output — see §4 of `docs/AI_ACTIVATION.md`, which is still the open item.

## Related — a security fix found while mapping the Assistant

**Fixed** (`fix(api): gate this_issue Ask retrieval on a subscription`).

`retrieveThisIssue` (`apps/api/src/services/ask/retrieval.ts`) loaded an issue by
id with **no subscription or ownership check**, and `retrieve()` never passed it
the `userId` it already had. The id reaches it from
`AskConversation.boundIssueId`, set straight from the request body at
conversation creation and validated only as a non-empty string — so any
signed-in reader could bind a `this_issue` conversation to an arbitrary
`NewsletterIssue.id` and get that edition's body fetched from R2, chunked, and
returned as `sources` snippets. Paid, unsubscribed editions included. Every
other issue-body path already gated on a subscription (`getIssueDetail`,
`highlights.ts`, `gatherCorpus`); `retrieveLibrary` scoped correctly. This one
mode was the gap.

The check mirrors `getIssueDetail`: subscription grants access, `UNSUBSCRIBED`
revokes it, and a miss returns exactly what an unknown id returns so the
existence of an unsubscribed newsletter isn't leaked. Four cases added, all
mutation-checked; two assert the body loader was never called, since returning
`[]` after already fetching and chunking the edition would be cosmetic.
