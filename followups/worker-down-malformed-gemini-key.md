# The worker went down over a Gemini key that works

**Status: Resolved 2026-10-09 21:50 UTC** — guard removed (PR #647), worker
rebuilt and sweeping. Down 16:18 → 21:50, about five and a half hours.
Originally filed with the opposite diagnosis; that first read was wrong and is
corrected below, because the wrong version was live in `followups/` for an
hour.

The `worker` service crash-looped from **16:18 UTC**:

```
Error: Unsafe production configuration:
  GEMINI_API_KEY is set but does not look like a Google AI Studio key
  (expected "AIza" followed by url-safe base64 characters)
    at assertProductionReady (/app/apps/api/src/config.ts:597:11)
    at main (/app/apps/api/src/workers/index.ts:82:3)
```

That process owns every BullMQ consumer, so while it was down there was no
digest sweep, no `email.send` consumer (no outbound mail at all, password
resets included), no inbound ingestion, no hydration, no feed refresh.

## The key is genuine. The guard was wrong.

The first write-up concluded the guard was working and the credential was a
wrong-vendor paste, because the value is 53 characters, has no `AIza` prefix and
contains a dot — exactly what `isPlausibleGeminiKey` was written to catch, and
exactly what its own docstring cited as the motivating incident.

Asking Google settles it:

| check                                                             | result                        |
| ----------------------------------------------------------------- | ----------------------------- |
| `GET /v1beta/models?key=…`                                        | **200**, 50 models returned   |
| `POST /v1beta/models/gemini-3.1-flash-lite:generateContent?key=…` | **200**, returns a completion |
| local `apps/api/.env` vs Railway `worker`                         | identical (sha256 match)      |

`gemini-3.1-flash-lite` is the configured `AI_MODEL`, so that is the exact call
the app makes. The key authenticates and generates. Google issues keys that do
not match `^AIza[A-Za-z0-9_-]+$`, and this is one.

**Verify a credential by using it, not by looking at it.** The shape check was
inferred from a single sample and the sample was misread — whatever was failing
when that docstring was written, the key's vendor was not the cause.

## Why it took the whole worker down

Three things had to line up, and all three are worth remembering:

1. **The check was boot-blocking.** `assertProductionReady` throws, so a
   false positive is not a degraded feature, it is a process that will not start.
2. **It runs on the worker too**, not just the API — `workers/index.ts:82`. The
   worker has no AI surface a reader can see; it just stopped sending mail.
3. **The worker has no healthcheck** (`railway.worker.json` sets none), so the
   crashing deploy _replaced_ a working one instead of being held back. The api
   has `/ready` and kept serving its pre-guard 16:02 build throughout — which is
   why the site looked fine while every queue was stopped.

A heuristic about a third-party credential format cannot be boot-blocking. The
vendor owns the format and can extend it without telling anyone. The docstring
anticipated this precisely — _"a check that rejects a genuine key locks the
feature out"_ — and guarded the length, which was not the dimension Google
varied.

## The fix

`isPlausibleGeminiKey` is deleted, along with both of its call sites: the
`assertProductionReady` branch and the `hasProviderCredential` conjunct. The
second mattered as much as the first — leaving it would have let the worker boot
and then reported the live key as uncredentialled, 503-ing every AI surface.
Same outage, one layer down.

Not widened to a looser pattern. We do not know the space of shapes Google
issues, which is the whole problem; a new regex is the same bet with a bigger
number.

The intent behind #642 — _stop a bad AI key looking like a flaky backend_ —
survives in the same PR's better mechanism: `statusForAIErrorCode` maps a
rejected credential to a 503 with its own error token, distinct from a throttle
or a timeout. That asks the provider instead of guessing, and it is already
shipped.

Tests: `ODD_LOOKING_KEYS` (the old `IMPLAUSIBLE_KEYS`, two of whose rows
describe the real key) now assert all three of boots / deploys / counts as a
credential, and an absent key still counts as none. Mutation-checked —
reinstating the guard at either call site fails 12 of them.

## Getting it back took a second, unrelated fight

Merging the fix was not enough. Railway's autodeploy fired and the **build**
failed before the code ran:

```
[ERRO] [internal] load metadata for docker.io/library/node:20-slim
Build Failed: failed to resolve source metadata for docker.io/library/node:20-slim:
  failed to authorize: failed to fetch oauth token
```

Docker Hub refusing an anonymous pull on Railway's builder — nothing to do with
this repo. It is worth knowing two things about that:

- **a failed build is almost invisible from `railway status`.** The attempt
  appears as `WAITING`, then vanishes from `activeDeployments` entirely, leaving
  the previous `CRASHED` entry as the newest thing listed. Polling the status
  JSON reads as "nothing is happening". The build log is where it says so —
  `railway logs --service worker` returns the _build_ output when there is no
  running container.
- **`railway redeploy --service <svc> --from-source -y` is the retry.** Plain
  `redeploy` re-runs the existing (crashed) deployment, which here would have
  rebooted the old image and crashed again. `--from-source` pulls the latest
  commit and rebuilds. That succeeded first try, so the Docker Hub failure was
  transient.

Confirmed restored by content, not by status: new container `c5d46617e28b`,
`digest sweep armed … cron="*/5 * * * *"` at 21:50:13, then
`digest sweep complete due=0 queued=0 skippedEmpty=0` at 21:55:05, and zero
`Unsafe production` lines.

## Still open

- **The `api` is stranded on its 16:02 build.** Its queued deploys died on the
  same Docker Hub failure and it is now several merges behind `main` — serving
  fine, but `GET /digest/preview` and everything else on that service is old
  code. One `railway redeploy --service api --from-source` away. Deliberately
  not done here: the api is not down, and that build carries other sessions'
  merged work whose rollout is not mine to sequence.

- **The worker has no healthcheck.** That is what turned a bad deploy into an
  outage instead of a rollback, and it will do so again for any boot failure.
  Worth adding; out of scope for an incident fix.
- **The `GEMINI_API_KEY` is still three independently-pasted copies** across
  `api`, `worker` and `search` — [`shared-gemini-credential.md`](shared-gemini-credential.md)
  — and still wants rotating, since it was pasted into a transcript.
- Whatever AI failure prompted #642's docstring was never actually diagnosed.
  The key was not it.
