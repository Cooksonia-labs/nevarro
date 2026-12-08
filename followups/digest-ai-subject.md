# The digest subject is written by a model

**Status: Shipped 2026-10-17** on `feat/digest-ai-subject`. Tone judged against
the live model; the real-inbox send is the one step left.

Asked for: "i want the digest subject line to be unique, basically it looks at
what's in your inbox and then gives a unique cheeky title. we already have ai
api, configure this so it works for all users."

## What it does

`generateDigestSubject` asks the model for one line about the editions this
reader actually received, and `parseDigestSubject` decides whether it may be
sent. Anything doubtful returns `null` and the deterministic
`digestEmailSubject` is used instead.

Real output, against `gemini-3.1-flash-lite`:

```
AI supply chains, Apple’s legal walls, and weird credit
The group chat has officially replaced your personality
Compute walls, housing myths, and patient capital
Wet boots and the virtue of slow code
A blank page, for once.
```

On by default (`DIGEST_SUBJECT_AI_ENABLED`), so every reader gets it with no env
change.

## The three things that were nearly wrong

- **The deadline was set at the median.** `DIGEST_SUBJECT_TIMEOUT_MS` started at
  5s. Measured latency is p50 4.3s / p90 9.6s / max 12.7s, so about half of
  every reader's digests silently took the fallback. **The entire unit suite was
  green throughout** — the fallback is correct behaviour, so nothing could have
  caught it except generating real subjects and counting. 5/10 before, 9/10
  after raising it to 12s.
- **The preheader would have contradicted the envelope.** `digestPreheader`
  falls back to the subject when every edition arrives untitled. Computing a
  subject in the worker without passing it to the template would have shipped
  the model's line on the envelope and the deterministic line in the body's own
  preview text. `DigestEmailProps.subject` closes it; there is a regression test.
- **A throwing call would have retried forever.** The sweep's per-user `catch`
  leaves `lastSentAt` unmoved, `digest.send` sets no `attempts` and no backoff,
  and the cron re-fires every five minutes. A subject call that threw on a bad
  key would burn one model call per reader every five minutes, indefinitely, and
  delay that reader's mail. The adapter cannot throw, and that is a cost control
  rather than politeness.

## Open

- **No real-inbox send yet.** Everything below the envelope has been rendered
  and read; the subject itself has not been seen in a mail client. Production
  has `POSTMARK_SERVER_TOKEN` on `worker` and `api`, so this is a matter of
  pointing a digest preference at a slot a few minutes out and watching it
  land. Gmail truncation in a crowded list is the specific unknown.
- **The accept rate moves with provider load.** Two samples an hour apart gave
  9/10 and 3/5. The surfaces smoke asserts "more often than not" rather than a
  fixed rate for that reason. If it settles persistently low, the fix is the
  deadline or the model, not the prompt.
- **Batch fairness.** `DIGEST_SUBJECT_SWEEP_BUDGET_MS` stops asking once a sweep
  has spent 90s on subjects, so with enough readers the back of the batch always
  gets deterministic subjects. `findDueDigests` has no randomisation, so that
  would be the _same_ readers each day. Irrelevant at one user; worth shuffling
  before it is not.
- **The reader cannot preview their subject.** `DigestPreviewResponse` carries
  none, and generating on the preview route would make every settings-page poll
  a billable call with no quota in front of it. Adding it means caching the
  subject per `(userId, dedupeKey)` first.

## Worth knowing

- **The prompt asks, the validator enforces.** Every rule in the prompt has a
  matching check in `subject-parse.ts`, and all eight were verified by disabling
  each one and confirming only its own fixture went red. Rule 1 is `oneLine` and
  it is a security control: this string becomes a mail header and the model is
  reading untrusted newsletter titles.
- **It rejects rather than clamps**, unlike `insights/parse.ts`. Insights clamps
  because a paid generation with one bad field is still worth keeping and it has
  nothing to fall back to. A subject has a good fallback, and a clamped
  half-sentence in a mail list is worse than a plain one.
- **`AIFeature` is a closed union and `fake-provider`'s switch is exhaustive**,
  so adding a surface fails the build until the double answers for it. The
  canned line is one the real validator accepts — otherwise every development
  digest falls back silently.

## Safe resume

```bash
pnpm --filter @nevarro/api gemini:smoke              # proves the provider; spends money
pnpm --filter @nevarro/api exec tsx scripts/ai-surfaces-smoke.ts   # needs db:seed:demo
pnpm --filter @nevarro/api exec vitest run tests/digest-subject-ai.test.ts
pnpm --filter @nevarro/api exec vitest run tests/digest.test.ts    # live PG, alone
pnpm typecheck && pnpm lint && pnpm format:check
```

`scripts/` is outside the typecheck scope (`apps/api/tsconfig.json` includes
only `src/**`), so a stale call site in either smoke script compiles forever and
fails only at runtime — which is exactly how `gemini-smoke.ts` came to report
`FAIL` for every credential, healthy or not. Run them, don't trust them.
