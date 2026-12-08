# A double must be able to fail the way the real thing fails

**Status: Open — standing guidance, not a task. Read before writing or trusting a test double.**

Sibling to [`absence-is-not-evidence.md`](absence-is-not-evidence.md). That one is
about a query returning nothing and being read as a finding. This one is about a
**suite returning green** and being read as knowledge.

They are duals, and this is the more expensive of the two. An empty result at
least _looks_ like an unknown — it invites a second look. A passing test looks
like a fact. Nobody re-examines a green bar.

> **The rule: a double must be able to fail the way the real thing fails.
> Otherwise the test proves only that the double works.**

Two confirmed instances, then what a sweep of this repo turned up.

---

## Instance 1 — a double shaped like the inverse of its collaborator

`PostgresEntityStore` calls `self._conn.<...>` in four places. Production
(`db.get_entity_store`) hands it a `pg.ResilientConnection`, which exposes
**`run(fn)` and no `cursor()`**.

The test double, `_FakeConn`, exposed **`cursor()` and no `run()`** — exactly the
inverse. So four tests verified calls that raised
`AttributeError: 'ResilientConnection' object has no attribute 'cursor'` the
moment they met the real collaborator, which they did on every production boot.

`main._build_entity_layer` wraps the load in `except Exception` and logs
"loading persisted entities failed; catalog entities only", so the service
degraded to catalog-only entities with no signal. Persisted entities from the
live and crawl legs were never loaded, and the suite was green throughout.

**A double that is easier to satisfy than the real thing tests nothing.**

## Instance 2 — a double that skips the real validator

Both queue producers minted BullMQ job ids of the shape `ingest:<id>` and
`insight:<id>`. BullMQ **rejects** a custom `jobId` containing `:` unless it
splits into exactly three parts — it reserves that shape for repeatable jobs —
so every enqueue threw.

Every test on those paths injects a queue double (`enqueueIngestion` in
`BuildServerOptions`, a fake insights queue), so **BullMQ's validator never ran
in CI**. The failure needs a live Redis to appear, and for the insights producer
the rejected promise was `void`ed, so it surfaced as nothing at all.

Consequences, per `DEPLOY-NOW.md` §1a: inbound mail was stored and answered
`200` and never queued — durably saved, permanently invisible — and the
`inbound-sweeper` written to recover exactly that failure minted the same
rejected id, so the recovery path was broken by the same bug.

Here the double had the right _shape_. What it could not do was **reject**.

---

## The two failure modes

|                          | The double…                                                                 | Caught by                                                         |
| ------------------------ | --------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| **Shape divergence**     | exposes different methods from the real collaborator                        | a type system, or constructing the real collaborator in one test  |
| **Behaviour divergence** | has the right methods but cannot refuse, throw, time out, or partially fail | nothing automatic — you have to write the failing case on purpose |

Shape divergence is the easier one and it is largely solved on the TypeScript
side of this repo by accident of typing: `createFakeSigner(): SignedUrlSigner`
cannot drift, because `tsc` rejects it. **The shape risk is concentrated in the
Python service**, where doubles are duck-typed and nothing checks them.

Behaviour divergence is the expensive one, and it is language-independent.

---

## The constructive counterpart — and why "same root cause" is only half right

The obvious reading of the two `_FakeConn` bugs is that they share a root cause:
two legitimately different connection shapes reached the same store, the store
had to know which it was holding, and a double written against **either** shape
was defensible. There was no single true interface to diverge _from_.

That reading is exactly right for **one** of them, and checking which is what
makes the rule usable.

|                                | Construction sites                                             | Shapes  | Diagnosis                                            |
| ------------------------------ | -------------------------------------------------------------- | ------- | ---------------------------------------------------- |
| `PostgresSearchAnalyticsStore` | `crawl/run.py` (raw psycopg) + `db.py` (`ResilientConnection`) | **two** | Polymorphic-by-accident. No double could be correct. |
| `PostgresEntityStore`          | `db.py` only, `_resilient_connection(...)` **since #276**      | **one** | Not polymorphic. Something else.                     |

`PostgresEntityStore` was born with a single shape and never had another —
`git log -S'PostgresEntityStore('` returns exactly one construction site, in its
introducing commit and every commit since. So the second bug needs a different
explanation, and it is the more common one:

> **The double was derived from the code under test, rather than from the
> collaborator.**

You write the implementation, then you write the double that makes it pass. The
double encodes the implementation's assumption about its collaborator — so it
can never disconfirm that assumption. One true shape existed the whole time; the
code and its double were simply both wrong about what it was, and agreed with
each other.

That is why a green suite was worth so little here. It was not testing the store
against the world; it was testing the store against a second copy of its own
misunderstanding.

### The pair of rules

**(a) A double can only be honest if the collaborator has one shape.** Where a
collaborator is polymorphic-by-accident, no double is correct, and a type system
cannot help — both shapes genuinely type-check at their own call sites. The fix
is not a better double. **Remove the category, not the instance:**
`pg.DirectConnection` gives the batch caller the same `run(fn)` surface without
the reconnect it does not want, so there is one interface again and a double has
something true to be measured against.

**(b) Even with one shape, derive the double from the collaborator, not from the
code under test.** Otherwise (a) holds and you still get an inverted double —
which is precisely what happened to `PostgresEntityStore`.

The operational test for (b) is cheap: **construct the real collaborator in at
least one test, and push the fake one layer lower.** Both fixes now do this — the
fake is a psycopg-shaped object (`cursor()` + `closed`), wrapped by the _actual_
`ResilientConnection` / `DirectConnection`. A double standing in for the
third-party driver is honest; a double standing in for our own wrapper is a
second opinion from the same author.

## What to do instead

- **Type the double against the real interface** where the language allows it.
  `createFakeSigner(): SignedUrlSigner & { calls: … }` is the pattern; copy it.
- **Construct the real collaborator in at least one test.** `test_entity_store`
  now drives the store through an actual `ResilientConnection` wrapping a fake
  _psycopg_ connection — the fake sits one layer lower, where a double is honest.
  Change `ResilientConnection`'s API and that test fails, which is the point.
- **Write the refusal.** If the real thing can throw, one test must make the
  double throw. If it can partially succeed, one test must make it partially
  succeed.
- **Prefer the real component on real inputs** when it is pure and cheap. The
  inbound-mail path does this and is the healthiest example in the repo:
  `tests/helpers/eml-fixtures.js` imports the **real** `emlToPostmarkPayload` and
  `parsePostmarkInbound` and runs them over real `.eml` bytes from
  `tests/fixtures/eml/`. There is no MIME double to diverge.
- **When you must mirror an upstream rule, say so and pin it.**
  `queue-job-ids.test.ts` re-implements BullMQ's check rather than calling it, so
  it can run without Redis. That is a defensible trade and the file states it —
  and it guards itself two ways: an explicit anti-vacuity assertion
  (`expect(producedJobIds().length).toBeGreaterThanOrEqual(2)`, commented "if this
  drops to zero the regex has rotted and every assertion below passes vacuously")
  and a test pinning the mirrored rule's own cases. Residual risk is upstream
  drift only: if BullMQ changes its rule, the mirror silently diverges. That is a
  much smaller hole than the one it closed.

---

## Sweep, 2026-08-20 — ranked, not exhaustive

Scoped to doubles standing in for something with real constraints: queues, DB
connections, HTTP clients, the R2 client, the MIME parser. **Nothing here is
fixed.** Ranked by whether it hides a live defect.

### 1. `PostgresSearchAnalyticsStore` — the same bug as instance 1, still live

**Confirmed on `origin/main` and reproduced.**

`db.get_analytics_store` (`db.py:96`) passes a `ResilientConnection`;
`analytics.py` calls `self._conn.cursor()` **five times**, starting at line 134
in the constructor. `test_analytics.py`'s `_FakeConn` exposes `cursor()` — the
same inverted double as `_FakeConn` in `test_entity_store.py`.

```
REPRO: AttributeError: 'ResilientConnection' object has no attribute 'cursor'
```

Two consequences, and they differ:

- **`GET /analytics/searches` (`main.py:789`) is unwrapped → 500.** That endpoint
  cannot ever have worked against a configured database.
- **`/search`'s analytics recording (`main.py:718`) is wrapped** and logs
  `"recording search analytics failed"` at WARNING. So it is visible in logs,
  unlike the entity-store case — but nobody has read them. This is the hop that
  queues zero-result queries **for the crawler to go discover**, so the mechanism
  meant to tell the crawler what the catalog is missing has never recorded
  anything. Worth reading next to the topic-coverage gap (12 of 16 topics below
  bar) rather than as an isolated bug.

`logo_store.py` also calls `.cursor()` four times, but is constructed with a raw
`psycopg.connect(...)` in `logo_resolve.py` — **correct, not a bug**. The
distinguishing question is always _what does the caller pass_, not what the
module calls.

### 2. The R2 signer double cannot fail

`createFakeSigner()` is typed `SignedUrlSigner & { calls: … }`, so its **shape is
type-enforced** — instance-1-style divergence is impossible here.

But **no test anywhere makes `putObject` or `getObject` reject.** Grep for a
throwing/rejecting storage double returns nothing. Real R2 fails on network
errors, 403s and size limits, and several paths have deliberate behaviour on that
failure — the welcome-issue seed uploads _before_ creating the row specifically so
a storage failure cannot strand a row the reader 404s on, and
`POST /subscriptions/materialize` is documented as 503-ing when R2 is
unconfigured. Those error paths are reasoned about in comments and untested.

Worth noting `stubSigner` already has the right instinct: undriven methods are
`missing(name)` and throw. The gap is only the _driven_ methods' failure cases.

### 3. Typesense `import_` always succeeds

`typesense_index.py:182-188` reads per-document results and handles partial
failure:

```python
failed = [r for r in results if not r.get("success")]
if failed: logger.warning("typesense import: %d/%d docs failed", ...)
return len(results) - len(failed)
```

Every `_FakeDocuments.import_` in the suite returns `[{"success": True} for _ in
docs]`. The partial-failure branch — and the count arithmetic that feeds
`reindex()`'s return, which `main.py` logs as "Typesense index ready (%d
newsletters)" — is never exercised. Low blast radius (a warning and a count), but
it is the branch that matters when a schema mismatch causes partial imports, and
Typesense is not currently deployed so nothing has pressure-tested it.

### 4. `bullmqAccepts` mirrors rather than calls — deliberate, documented, low risk

Covered above. Listed so a future sweep does not re-flag it as a finding.

### Healthy, cited as the pattern to copy

- **The MIME path** — real parser, real `.eml` bytes, no double.
- **`test_web_search.py`** — ships a `_RaisingProvider` alongside `_StubProvider`,
  so the failure path is actually driven. This is what #2 and #3 are missing.

---

## Second sweep, 2026-08-21 — the condition, not the symptom

The first sweep asked "which doubles diverge from their collaborator". That is
the symptom. The sharper question is:

> **Where does one consumer accept two different shapes depending on which caller
> constructed it?**

That is the condition that makes an inverted double _possible_, and it is a much
smaller and more findable set — one grep for constructors taking a bare
collaborator, then one grep per constructor for its call sites.

Python service first: TypeScript gets the single-shape case for free, because a
double annotated with the real interface cannot diverge without `tsc` objecting.

### Every `conn`-taking consumer in `services/search`

| Consumer                       | Construction sites                                      | Shapes | Param                           |
| ------------------------------ | ------------------------------------------------------- | ------ | ------------------------------- |
| `PostgresSearchAnalyticsStore` | `crawl/run.py:178` (raw) · `db.py:96` (Resilient)       | **2**  | bare `conn`                     |
| `PostgresEntityStore`          | `db.py:75` (Resilient)                                  | 1      | bare `conn`                     |
| `PostgresLogoStore`            | `logo_resolve.py:369` (raw) · `logo_store.py:185` (raw) | 1      | bare `conn`                     |
| `PostgresDiscoveredStore`      | `crawl/run.py:158` (raw) · `main.py:134` (raw)          | 1      | bare `conn`                     |
| `PostgresSubscriptionStore`    | `db.py:54` (Resilient)                                  | 1      | **`conn: ResilientConnection`** |
| `PostgresAlertStore`           | `db.py:115` (Resilient)                                 | 1      | **`conn: ResilientConnection`** |

**Answer: exactly one consumer was ever polymorphic-by-accident, and it is
fixed.** `PostgresLogoStore` and `PostgresDiscoveredStore` each have two call
sites but both pass a raw psycopg connection, so they are single-shape today —
latent, not live.

### The tell: the annotation

Both consumers with `conn: ResilientConnection` are correct. Both bugs were in
consumers with a bare `conn`. Two bare ones remain.

**But do not over-read that as a fix.** The `test-search` CI job runs
`pip install -r requirements-dev.txt` and `pytest -q` — **no mypy, no pyright**.
An annotation in this service is documentation, not enforcement: it would have
told a reader what to pass, and would not have failed the build. Annotating
`logo_store` and `crawl/store` is still worth doing — it is the cheapest way to
make the intended shape reviewable — but the enforcement has to come from
constructing the real collaborator in a test, per rule (b) above.

### One live latent instance outside connections — self-inflicted

`live_discovery.py` declares `JsonFetch = Callable[[str], dict]`, but
`_default_fetch` is now `(url: str, timeout: float | None = None) -> dict` and is
used **both ways**:

- `:175` — `_default_fetch(url, timeout=min(...))`, two arguments, from the
  budget-aware wrapper.
- `:201` — `fetch = fetch or _default_fetch`, then called as a bare `JsonFetch`.

So one callable serves two shapes and the type alias no longer describes it. It
is safe **only** because the second parameter has a default — remove the default,
or add a third required parameter, and `iter_search_pages` breaks at runtime with
nothing to catch it. Same category as the store bug, one step away.

This one was introduced by the wall-clock-budget change in #388 — i.e. by this
same line of work, three PRs after writing the rule down. Worth recording
precisely because it shows the condition is easy to create accidentally while
looking straight at it.

### Not checked

`apps/api`'s Prisma usage (tests run against a **real** Postgres via
`tests/helpers/test-db.ts`, so the highest-risk category there is already using
the real thing), the Cloudflare email-worker's own suite, `apps/web`'s fetch
stubs, and every double outside the five categories named above. This was a
targeted sweep, not an audit.
