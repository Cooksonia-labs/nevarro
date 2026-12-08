# Intelligence is unconfigured in production — not broken

**Status: Open (blocked on account access) — 2026-09-02.** The pipeline is
built, wired and tested end to end. Nothing generates because the deployed
services carry no AI configuration at all.

## The symptom

A real user on nevarroapp.com opens the Intelligence space and gets:

> Intelligence isn't switched on yet — When it is, Nevarro will summarise each
> edition as it arrives … Until then nothing is being generated, so there's
> nothing waiting here.

That copy is `apps/web/src/components/intelligence/IntelligenceSpace.tsx`, and
it renders on `feed.data.configured === false`. The flag comes from the server,
never inferred client-side, so it is a faithful report: the server really is
unconfigured.

## What was measured

The gate is `apps/api/src/config.ts`:

```
isInsightsConfigured = isAiEnabled(config)
                    && hasProviderCredential(config)
                    && config.INSIGHTS_ENABLED
```

Read from Railway `Nevarro Production` on 2026-09-02:

| Service  | AI variables present                                                                   |
| -------- | -------------------------------------------------------------------------------------- |
| `api`    | **none** — no `AI_PROVIDER`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `INSIGHTS_ENABLED` |
| `worker` | **none** — same                                                                        |

Local `apps/api/.env` has all four, which is exactly why this works on the
laptop and not for users. Note `INSIGHTS_ENABLED` defaults to **`false`**, so a
credential alone is not enough — and `ANTHROPIC_API_KEY` does not exist anywhere
on this machine, so Gemini is the only provider with a real key behind it.

**The same predicate gates Ask.** Ask is therefore degraded in production too:
`routes/ask.ts` streams the retrieved sources with a `warming_up` event and no
synthesized answer. Fixing the variables fixes both surfaces at once.

## The resume sequence

**1. Set the variables on _both_ `api` and `worker`.** The worker is what
enqueues and generates; the api only serves the feed. Both are deployed and
online. Use `--stdin` so the key is never echoed:

```bash
railway variable set AI_PROVIDER=gemini --service api --skip-deploys
railway variable set AI_MODEL=gemini-3.1-flash-lite --service api --skip-deploys
railway variable set INSIGHTS_ENABLED=true --service api --skip-deploys
grep '^GEMINI_API_KEY=' apps/api/.env | cut -d= -f2- | tr -d '\n' \
  | railway variable set GEMINI_API_KEY --stdin --service api
# …then the same four against --service worker
```

Gemini rather than Anthropic because it is the provider that has actually been
run end to end (`followups/ai-provider-abstraction.md`, _Gemini connected
2026-08-16_). **This starts real per-edition spend on every ingested
newsletter.** Under Gemini every AI feature shares one model, so `AI_MODEL` is
the only cost knob.

**2. Backfill, or the feed is still empty.** The switch only affects editions
arriving _after_ it. Without a backfill users move from "isn't switched on yet"
to "Nothing yet today" — no better. `apps/api/scripts/sample-insights.ts` is the
only thing that processes existing rows (`where: { insight: null }`, `--commit`
to persist). Run it over a bounded recent window.

**3. Validate the prompt against a real model — this has never been done.**
`docs/AI_ACTIVATION.md` §4 is explicit that no prompt in this codebase has run
against a live model; every test injects a fake `fetchImpl`. For insights the
thing to check is the **importance-score distribution**: the feed ranks by
`importanceScore desc` and the Home chip counts `minImportance: 8`, so if scores
cluster at 7+ the ranking is meaningless and the chip fires every day. Inspect
the spread from the backfill before calling this done.

## Why it is not done here

Writing production environment variables is denied to the agent by the
permission classifier. Everything that did not depend on it shipped — see the
RSS gap below.

## Related, and already fixed

`fix/rss-editions-generate-insights` (PR #472) wires `onIssueStored` into the
feed refresh worker. Only the inbound-email path had it, so RSS-derived
editions never enqueued an insight — a reader whose subscriptions all came from
discovery would have seen an empty Intelligence space _even after_ the variables
above are set. Web clips stay deliberately unwired (`sample-insights.ts` filters
`kind: 'NEWSLETTER'`).
