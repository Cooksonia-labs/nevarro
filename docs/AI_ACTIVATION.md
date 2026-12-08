# AI activation runbook

**What this is:** everything in Nevarro that is built but dormant because no AI
credential is set, what each surface does the moment one lands, and how to turn
them on in order. Written 2026-07-29; revised when the provider abstraction
landed.

**The short version:** Nevarro is provider-agnostic. Every AI surface goes
through one internal interface, and which vendor answers is `AI_PROVIDER`.
Anthropic is the only implemented provider today, so in practice one credential
— `ANTHROPIC_API_KEY` — lights up four surfaces. A separate `TTS_API_KEY` is
needed for spoken audio. No code changes are required to activate anything in
the "Ready" table below.

---

## 0. The AI architecture

```
Assistant ──┐                                (Stack Review, insights and
            ├─→ domain AI service ──→ AI service ──→ AI provider ──→ model
Stack Review┘   (prompts, evidence,     (selection,     (the only
                 validation)             timeout,        vendor-aware
                                         errors,         code)
                                         telemetry)
```

| Layer                                     | Lives in                                | Knows about a vendor? |
| ----------------------------------------- | --------------------------------------- | --------------------- |
| Routes, React components, Prisma          | `routes/`, `apps/web/`, `prisma/`       | No                    |
| Domain AI services (prompts + validation) | `services/{ask,stack-review,insights}/` | No                    |
| AI service (`createAIService`)            | `services/ai/ai-service.ts`             | No                    |
| Provider registry                         | `services/ai/provider-registry.ts`      | Names only            |
| **Provider implementations**              | **`services/ai/providers/`**            | **Yes — only here**   |

The contract is `AIRequest` → `AIResponse` (`services/ai/types.ts`). No vendor
SDK type crosses it. `generate()` is the non-streaming path; `stream()` yields
text deltas and is what Ask uses.

**Adding a provider** (this is the whole Phase-2 job):

1. Write `services/ai/providers/<vendor>-provider.ts` implementing `generate`
   and `stream`. This is the only file allowed to import that vendor's SDK.
2. Add its credential to `config.ts` and teach `hasProviderCredential` about it.
3. Add a case to `resolveProvider`.
4. Drop the provider's name from the `assertProductionReady` guard.

Nothing above `providers/` changes. `gemini-provider.ts` has since been through
all four steps and is a real, production-capable provider — read it as the
worked example rather than as a placeholder.

**The boundary is enforced, not just documented.** `eslint.config.js` restricts
vendor SDK imports to `services/ai/providers/**`, and
`apps/api/tests/vendor-sdk-boundary.test.ts` asserts the same outcome plus the
two things ESLint can't see — a vendor SDK declared in any workspace
`package.json`, and the case where the lint rule itself is deleted.

**Credentials are server-side only.** Every AI call originates in `apps/api`;
no key is ever read by `apps/web`, `apps/mobile`, or `apps/extension`, and no
AI response passes through the browser on its way to a model. The `VITE_`
prefix is the only way a value reaches the web bundle, and no AI variable uses
it. The boundary test's `package.json` check exists so a vendor SDK can't be
added to a browser-bundled workspace by accident.

---

## 1. Configuration

| Var                 | Needed for                                                    | Where to get it                                                   | Required?                              |
| ------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------- |
| `ANTHROPIC_API_KEY` | Stack Review, Ask assistant, issue summaries, Assistant space | [console.anthropic.com](https://console.anthropic.com) → API Keys | **Yes** — this is the one that matters |
| `TTS_API_KEY`       | "Listen to this issue" audio only                             | Any OpenAI-compatible `/audio/speech` provider                    | Optional                               |

Provider selection — all defaulted, none required:

| Var                                                    | Default            | Meaning                                                                                                                                                              |
| ------------------------------------------------------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AI_PROVIDER`                                          | `anthropic`        | Which vendor answers. `gemini` is **implemented** and production-capable (needs `GEMINI_API_KEY`); `fake` is the local double and production refuses it.             |
| `GEMINI_API_KEY`                                       | —                  | Required when `AI_PROVIDER=gemini` — production refuses to boot without it, because every AI surface would be silently disabled.                                     |
| `AI_ENABLED`                                           | `true`             | Master kill switch. `false` disables every AI surface without removing credentials.                                                                                  |
| `AI_REQUEST_TIMEOUT_MS`                                | `60000`            | Whole-request deadline.                                                                                                                                              |
| `AI_MODEL` / `AI_MAX_OUTPUT_TOKENS` / `AI_TEMPERATURE` | — / `2048` / `0.2` | Fallbacks **under Anthropic** — each feature supplies its own model and cap, and those win. **Under Gemini, `AI_MODEL` is the model for every surface** (see below). |

Per-surface switches:

| Var                         | Default | Meaning                                                                                                                                                                                                                          |
| --------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `INSIGHTS_ENABLED`          | `false` | Per-edition AI insights. Off by default because it spends per ingested edition.                                                                                                                                                  |
| `DIGEST_SUBJECT_AI_ENABLED` | `true`  | The daily digest's subject line, written from what actually arrived. **On by default** — it is one short generation per digest sent, and the point is that every reader gets it. Set `false` to fall back to `New from X and Y`. |
| `DIGEST_SUBJECT_TIMEOUT_MS` | `5000`  | Deliberately far below `AI_REQUEST_TIMEOUT_MS`. The digest sweep is sequential on a 5-minute cron, so inheriting 60s makes the worst case `dueUsers × 60s` and pushes later readers past their send slot.                        |

> **Ordering: nothing to merge first.** Every piece is on `main` —
> `services/ai/providers/gemini-provider.ts`, `GEMINI_API_KEY` in `config.ts:242`
> with its boot check at `config.ts:501`, and both smoke scripts
> (`apps/api/scripts/gemini-smoke.ts`, `ai-surfaces-smoke.ts`). Set
> `AI_PROVIDER=gemini` and `GEMINI_API_KEY` and it works.
>
> This paragraph used to say the provider "lands with `feat/gemini-provider`" and
> that `gemini` was an enum value with nothing behind it. That was true when
> written and false by the time anyone read it: the branch's copy of
> `gemini-provider.ts` is byte-identical to main's. It is recorded rather than
> deleted because acting on it means rebasing a superseded branch that would
> reintroduce eight `STRIPE_*` variables and a fatal `PLAN_ENFORCEMENT` boot
> check — see `DEPLOY-NOW.md` §2, which carried the same error.

> **Under `AI_PROVIDER=gemini`, `AI_MODEL` is not a fallback — it is _the_
> model.** The Gemini provider deliberately ignores the per-feature model on the
> request, because forwarding a `claude-*` id to Gemini is an instant 404. So
> every surface shares one model and the cheap `ANTHROPIC_MODEL` split for
> insights does not apply. Set `AI_MODEL` explicitly;
> `DEFAULT_GEMINI_MODEL` (`gemini-2.5-flash`) exists only so a misconfigured
> deploy fails against a real model id with a clear API error.

> `AI_PROVIDER` and `ANTHROPIC_PROVIDER` are different axes and are easy to
> confuse. `AI_PROVIDER` picks the **vendor**. `ANTHROPIC_PROVIDER`
> (`anthropic` / `bedrock` / `aws`) picks **which Anthropic surface** the
> Anthropic provider talks to.

Model choice is already defaulted and needs no action:

| Var                          | Default                     | Used by                                                  |
| ---------------------------- | --------------------------- | -------------------------------------------------------- |
| `ANTHROPIC_ASK_MODEL`        | `claude-sonnet-5`           | Ask + Stack Review — reasons over long retrieved context |
| `ANTHROPIC_MODEL`            | `claude-haiku-4-5-20251001` | Issue summaries + insights — short, cheap, high volume   |
| `ASK_DAILY_MESSAGE_LIMIT`    | `50`                        | Per-user daily Ask cap                                   |
| `TTS_MODEL` / `TTS_BASE_URL` | `tts-1` / OpenAI            | Audio                                                    |

`ANTHROPIC_MODEL` staying Haiku is why `AI_MODEL` is a fallback rather than an
override: a global model id that outranked it would move the per-edition
insights pipeline onto a Sonnet-class model and multiply its cost.

All of these are documented in `.env.example` under the "AI provider" and
"AI voice" section headers.

### Working without any credential

`AI_PROVIDER=fake` runs the whole app against a deterministic in-process
provider — no network, no key — with every AI surface populated. Its canned
output is shaped per surface and is checked in tests against the real
`parseReview`, `parseInsight` and `parseDigestSubject`, so it exercises the
actual validation path. `assertProductionReady` refuses it in production.

`AIFeature` is a closed union and `cannedText` is an exhaustive switch with no
`default`, so **adding a surface fails the build until the fake answers for it
too**. That is the forcing function: a canned value the real validator would
reject turns every development digest into a silent fallback, which is the
opposite of what a double is for.

---

## 2. How to plug it in

### Local

Add one line to `.env` at the repo root, then restart the API:

```bash
echo 'ANTHROPIC_API_KEY=sk-ant-...' >> .env
pnpm dev:api    # must restart — config is read at boot, not per-request
```

> **Note:** `apps/api/src/load-env.ts` **overwrites** shell environment from `.env`, so
> exporting `ANTHROPIC_API_KEY` in your shell will not work — it has to be in the
> `.env` file. (This is the opposite of the Python search service, where the shell
> wins.)

Verify it took:

```bash
curl -s -o /dev/null -w '%{http_code}\n' localhost:3000/stacks/review/rollup
# 401 = key is live (you're just not logged in).  503 = key still not seen.
```

### Production (Railway)

Set `ANTHROPIC_API_KEY` on **the `api` service** (not the worker, not web) and
redeploy. It is read at boot.

Nothing needs to be set at build time — unlike `VITE_API_URL`, no AI key is baked
into the web bundle. Keys stay server-side; the browser never sees one.

---

## 3. What turns on the moment the key lands

### Ready — zero code changes

| Surface           | Where                                                       | Behaviour today (no key)                                                                   | Behaviour with key                                                                  |
| ----------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| **Stack Review**  | `/home?space=stacks` (rollup) and `/stacks/:id` (per-stack) | Both panels render **nothing at all** — the Stacks space looks untouched                   | Topic chips + trend + one-line narrative + cited sources, cached per stack per week |
| **Ask assistant** | `/ask`, Assistant space, reader dock                        | Streams a retrieval-only "here's what I found" preview — real sources, no generated answer | Grounded, cited answers streamed token by token                                     |
| **Issue summary** | `GET /issues/:id/summary`                                   | `503`                                                                                      | 3–4 sentence summary of an edition                                                  |
| **Issue audio**   | `GET /issues/:id/audio`                                     | `503`                                                                                      | Spoken summary — **also needs `TTS_API_KEY`**                                       |

### Needs work after the key — not activation, actual building

| Item                                 | State         | What's missing                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------ | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Server-side spoken audio**         | Unreachable   | `GET /issues/:id/audio` is built and needs `TTS_API_KEY`, but **no client calls it** — there is no `getIssueAudio` on `ApiClient` and no hook, so it cannot be reached from the app. Gemini cannot supply it either: `synthesizeSpeech` wants an OpenAI-shaped `/audio/speech`. See `followups/gemini-tts-audio-route.md`                                                           |
| **Entity AI enrichment**             | **Not built** | `services/search/app/config.py:48` declares `anthropic_api_key`, but **nothing in the Python service reads it** — verified, 1 grep hit repo-wide. `crawl/enrich.py` is purely heuristic HTML extraction, no LLM. The `followups/entity-ai-enrichment.md` claim that this is "built dormant behind the setting" **does not hold on current main**; the setting is a placeholder only |
| **Assistant space capability cards** | Partly shell  | Ask is wired live (#292). Translate / tasks / agent / mentions are still "Soon" cards                                                                                                                                                                                                                                                                                               |
| **Mobile AI surfaces**               | None          | `apps/mobile` has no Ask, no Stacks, no summaries                                                                                                                                                                                                                                                                                                                                   |

---

## 4. Do this first: verify quality, not plumbing

The plumbing is tested. What has **never** been exercised is the model output
itself — every test in the repo injects a fake `fetchImpl`, so no prompt in this
codebase has been run against a real Claude. Check these in order.

**1. Stack Review topic quality.** The one genuinely unproven thing.

```bash
# Log in, create a stack with 3–4 newsletters you receive, then:
open http://localhost:5173/home?space=stacks
```

Look for: concrete topics ("on-device AI", "the iPhone 18 launch") **not** vague
ones ("technology", "news", "developments"). The prompt forbids vague themes and
`parse.ts` drops uncited topics, but whether the model actually obeys is
unmeasured. If topics come back vague, tune `buildReviewSystemPrompt()` in
`apps/api/src/services/stack-review/prompt.ts` — it's pure and unit-tested, so
iterate freely.

**2. Refusal to invent.** Point it at a stack whose newsletters share nothing.
Correct behaviour is an empty `topics` array and a narrative saying the stack was
quiet — **not** a manufactured trend. This is the failure mode that would make
the feature untrustworthy.

**3. Ask citation accuracy.** Ask a question you know the answer to and confirm
the `[n]` markers point at editions that really say it.

**4. Cost, after a day of real use.**

```
Stack Review : 1 call per stack per week, on first view.
               A user with 20 stacks = 20 sequential calls on their
               first Stacks visit that week. No cap exists yet.
Ask          : capped at ASK_DAILY_MESSAGE_LIMIT (50/user/day).
Summaries    : uncapped, but Haiku and short.
```

Stack Review is the only uncapped multiplier. If stacks-per-user grows, add a
per-request ceiling or move generation to a BullMQ worker — noted in
`followups/stack-review-loose-ends.md`.

---

## 5. Cheap check before you have a key

Every AI surface degrades silently and deliberately, so "nothing visible" is the
correct unconfigured state and can't be distinguished from a bug by looking. To
see the Stack Review UI without a key:

```bash
cd apps/web && pnpm exec vite --port 5199 --strictPort
# → http://localhost:5199/dev/stack-review-fixtures?theme=dark
```

That route seeds React Query with canned output and renders the **real**
components, so it exercises the actual rendering path. Both themes verified.

> If you edit a component and the fixture looks unchanged, Vite has probably gone
> stale under file-descriptor pressure — it stops applying edits without
> crashing. Confirm with
> `curl -s localhost:5199/src/components/stacks/TopicChip.tsx | grep spreadLabel`
> and restart if it's missing. This bit me while building this.

---

## 6. Security posture — worth knowing before enabling

These properties hold today and shouldn't be regressed:

- **Keys never leave the server.** No AI key is exposed to the browser or baked
  into the web bundle.
- **Every AI feature is grounded.** Prompts instruct the model to answer only
  from retrieved sources. Ask returns citations that are the retrieved set
  itself — deterministic, not parsed from model output.
- **Stack Review recomputes counts.** `mentions` / `newsletterCount` are derived
  server-side from surviving citations, never read from the response, and a topic
  whose every citation is invalid is dropped. The model cannot inflate evidence.
- **Reviews are owner-only.** Never served on a public share token, because the
  grounding includes the owner's own subscribed editions. Non-owner requests 404
  (not 403), so a stack's existence isn't leaked.
- **Subscription is the access gate.** Having a newsletter in a stack is not
  permission to read its editions; the catalog fallback is snippet-only, so it
  can't relay paid body text to a non-subscriber.
- **Ask citation markers are validated.** The `Citation[]` sent to the client is
  the retrieved set itself, so a citation object can't be hallucinated — but the
  `[n]` markers inside the prose index into that list, and a model writing `[7]`
  over five sources used to render a chip pointing at nothing.
  `sanitizeCitationMarkers` (`services/ai/citations.ts`) strips out-of-range
  markers from the answer before it is persisted and logs what was dropped.
  It runs on the accumulated answer _after_ the stream, not during it — a marker
  can straddle two deltas, so rewriting mid-stream would mean buffering and
  losing the incremental UX.
- **Provider errors never reach a user.** Every failure is normalised to an
  `AIError` with one of seven codes (`configuration`, `unavailable`,
  `authentication`, `rate_limit`, `timeout`, `malformed_response`,
  `unsupported_provider`). A raw vendor error routinely echoes the request body
  back — and the request body is the reader's own newsletter text — so it is
  never surfaced and never logged as the message.
- **Credentials are server-side only.** See §0.

---

## 7. Activation checklist

```
[ ] Pick a provider: AI_PROVIDER=anthropic (default) or =gemini (implemented)
[ ]   gemini → set GEMINI_API_KEY *and* AI_MODEL (prod refuses to boot without the key)
[ ] Create an Anthropic API key   (anthropic path only)
[ ] Local:  add ANTHROPIC_API_KEY to .env  (NOT the shell — load-env overwrites it)
[ ] Local:  restart pnpm dev:api
[ ] Verify: /stacks/review/rollup returns 401 rather than 503
[ ] Check:  Stack Review topic quality on a real stack     ← the unproven part
[ ] Check:  a mismatched stack returns "quiet", not a fake trend
[ ] Check:  Ask citations point at editions that really say it
[ ] Prod:   set the provider credential on the Railway `api` service, redeploy
[ ] Prod:   smoke-test one stack review + one Ask question
[ ]         pnpm --filter @nevarro/api gemini:smoke        (provider level, no DB)
[ ]         pnpm --filter @nevarro/api ai-surfaces-smoke   (real routes, real DB)
[ ] Watch:  provider console spend after a day of real traffic
[ ] Then:   wire the reader "Summarize" button (backend already exists)
[ ] Optional: TTS_API_KEY for issue audio
```

---

## 8. Related notes

- `followups/stack-review-loose-ends.md` — Stack Review's open items
- `followups/assistant-space-not-built.md` — remaining Assistant capability cards
- `followups/entity-ai-enrichment.md` — **caution:** read §3 above first; its "built
  dormant" framing is inaccurate against current main
- `.env.example` (~line 132) — canonical env var reference
