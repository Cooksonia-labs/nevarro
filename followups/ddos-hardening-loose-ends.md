# DDoS & abuse hardening — loose ends

**Status: Open** — application-layer work is merged; item 4 (route-tier drift)
closed 2026-08-14 along with a real unmetered route it surfaced. What remains is
**infrastructure and a scaling caveat, neither of which is a code change**:
edge/L3-L4 protection, a load test against a deployed instance, and the
per-instance limiter (whose stated trigger — more than one replica — has not
happened).

## What shipped

Six commits on `phase-8/11-ddos-hardening`:

| Commit                                                            | What                                                                                                           |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `fix(search): key rate limits on the trusted proxy hop`           | `_client_ip` took the first X-Forwarded-For entry (caller-written) — `/discover/public` limiter was bypassable |
| `fix(api): stop /proxy/image trusting an upstream content-length` | Buffered the whole body then checked size; now counts while reading and cancels at 5MiB                        |
| `feat(api): keep the ask sse stream alive with a heartbeat`       | 15s comment frames so a thinking model doesn't trip the new socket timeout                                     |
| `fix(api): trust exactly one proxy hop, not every hop`            | **The critical one.** `trustProxy: true` made `request.ip` attacker-controlled                                 |
| `fix(api): bound how long a socket may be held open`              | `requestTimeout` / `connectionTimeout` / `keepAliveTimeout` were 0 / 0 / 72s                                   |
| `feat(api): blanket burst rate limiting across the whole surface` | 3 tiers over `plugins/rate-limit.ts`; ~120 routes previously had no ceiling                                    |

## Open — needs a decision or an infra change

### 1. No edge / L3-L4 protection (infra, not code) `[backend]`

Everything above bounds what a request costs **once it reaches Node**. A real
volumetric flood has to be absorbed upstream. Nothing in this repo can do that.

**Action:** put Cloudflare (or Railway's edge equivalent) in front of
`nevarroapp.com` before any traffic that matters. If the proxy chain in front of
the API ever becomes more than one hop, `trustProxy: 1` in
`apps/api/src/server.ts` must be raised to match the new hop count — it is
pinned to exactly one on purpose, and getting it wrong in either direction
re-breaks IP-keyed limiting (too high = spoofable again, too low = every client
collapses into one bucket).

### 2. Limiters are per-instance — scaling multiplies the ceiling `[shaping]`

Chosen deliberately (see `apps/api/src/utils/fixed-window.ts` for the original
reasoning; re-confirmed this session). Counters live in process memory, so they
reset on deploy and do not span replicas. At one instance per Railway service
this is correct and costs nothing.

**Trigger to revisit:** the moment the API runs more than one replica. At N
replicas the effective ceiling is N × the configured value. Redis is already a
hard dependency (BullMQ), so the swap is a store implementation behind the
existing `createFixedWindowLimiter` call sites — but it needs a no-op/in-memory
store under `NODE_ENV=test` or every existing API suite starts opening Redis
connections.

### 3. Untested against a real load generator `[shaping]`

Limits were verified by unit tests and a live smoke test over a real socket
(sequential and small-concurrency bursts). Nobody has pointed `wrk`/`vegeta` at
a deployed instance to confirm the numbers are right under genuine concurrency,
or that 600/min global doesn't clip a heavy real user (an inbox with many
senders fans out `/logo` and `/proxy/image` — those have their own 300/min tier
for exactly this reason, but the interaction is unmeasured under load).

**Action:** after the edge is in place, run a load test against staging and tune
`RATE_LIMIT_*` from evidence rather than the current educated guesses.

### 4. Route-tier drift — RESOLVED 2026-08-14

Both directions are now guarded. `plugins/rate-limit.ts` still fails `ready()`
when a tier names a route that no longer exists; `tests/route-auth-tiers.test.ts`
covers the reverse — a **new** unauthenticated, cost-bearing route now fails the
build the first time it registers, rather than quietly inheriting the loose
global ceiling.

It could not be done by annotation. Auth is not statically visible:
`plugins/auth.ts` is a global preHandler that only _populates_ `request.user`,
and enforcement is `request.requireUser()` inside each handler, so an
`onRoute`-visible `config: { auth: 'required' }` would be a declaration that can
silently disagree with the handler beside it. The test **observes** instead —
it injects an anonymous request at every registered route and checks whether
`requireUser()` actually fires. `globalThis.fetch` is stubbed to reject, or the
OAuth-callback probes make real outbound calls from the suite.

**Eight unclassified routes on the first run**, all now filed:

| Route                                                                   | Filed as         | Why                                                                   |
| ----------------------------------------------------------------------- | ---------------- | --------------------------------------------------------------------- |
| `/auth/google/callback`, `/auth/apple/callback`, `/auth/gmail/callback` | `PUBLIC_ROUTES`  | outbound token exchange on a fabricated `code`, then a user-row write |
| `/auth/google`, `/auth/apple`                                           | `GLOBAL_TIER_OK` | nonce + cookie + 302; no DB, no network                               |
| `/auth/logout`, `/push/web/key`                                         | `GLOBAL_TIER_OK` | clears a cookie / returns a constant                                  |
| `/webhooks/stripe`                                                      | `GLOBAL_TIER_OK` | HMAC-verifies and 400s before any other work                          |

`/webhooks/stripe` is deliberately **not** in `EXEMPT_ROUTES`: that set is
unbounded by design and every member carries its own limiter, which this route
does not. If Stripe ever runs at a volume the 600/min global ceiling could clip,
move it there and add a limiter in the same change.

The test also flagged `/newsletters/about` and `/stack/:token/subscribe` as
authed routes sitting in `PUBLIC_ROUTES`. That was the **rule** being wrong, not
the code: the tier is keyed on **cost per call**, not on being anonymous, and a
session is not a spending limit. `PUBLIC_ROUTES`' doc now says so, and both are
named in an `AUTHED_ON_PUBLIC_TIER` list so an _accidental_ authed addition
still surfaces.

**Separately, the guard's first run surfaced a real hole it was not looking
for:** `POST /auth/reset-password` had no limiter while its four siblings
(`login`, `register`, `forgot-password`, `waitlist`) all did. The route that
_issues_ a reset token was metered; the one that _spends_ it was not, so
candidate tokens could be sprayed at it indefinitely. Fixed with
`AUTH_RESET_PASSWORD_PER_HOUR` (default 10), keyed on IP — there is no
caller-supplied identity to key on, and keying on the token would meter the one
value an attacker varies every attempt. Note the cost is **attempts, not CPU**:
`resetPassword` validates the token before it hashes anything, so a wrong guess
is one indexed lookup, not an argon2id run.

## Verified this session

- Full API suite: 97 files, 910 passed, 4 skipped.
- Python search suite: 244 passed, 1 skipped.
- `pnpm lint` 0, `pnpm typecheck` 0, `prettier --check` clean for committed content.
- Live smoke on a real socket in production-shaped config: timeouts applied
  (`requestTimeout=30000 timeout=60000 keepAliveTimeout=30000`), `/health`
  exempt across a burst, public tier rejecting at its ceiling, a rotating forged
  `X-Forwarded-For` no longer minting fresh buckets, `Retry-After: 60` present.

## Deliberately not done

- **No `@fastify/rate-limit`.** Adding it would contradict the reasoning already
  recorded in `utils/fixed-window.ts` and buys nothing over the in-process
  limiter without a Redis store — which is item 2, not a dependency decision.
- **No full CSP on the web app.** `apps/web/Caddyfile` records that omission as
  deliberate; unrelated to this work.
- **No auth/session redesign.** Session handling, the revocation watermark and
  the argon2id parameters were reviewed and are sound.
