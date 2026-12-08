# Nevarro — architecture

Newsletter ingestion, storage, and reading system. A pnpm monorepo, TypeScript from the database
to the DOM, with one Python service for search.

[![CI](https://github.com/Cooksonia-labs/nevarro/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Cooksonia-labs/nevarro/actions/workflows/ci.yml)

This is the deep technical tour. For what Nevarro is and how to run it, start with the
[README](../README.md); for running your own copy, [SELF-HOSTING.md](SELF-HOSTING.md).

The product was once called Nevarro. A few identifiers that live data depends on keep the old
name on purpose — the `flimsi_session` cookie, the `flimsi_address` column, the `*.flimsi.local`
synthetic sender addresses and the legacy `in.flimsi.app` inbound domain. Renaming any of them
would log users out or break mail routing. Everything else says Nevarro.

---

## Contents

- [What the system does](#what-the-system-does)
- [System shape](#system-shape)
- [Monorepo layout](#monorepo-layout)
- [Data model](#data-model)
- [How a newsletter arrives](#how-a-newsletter-arrives)
- [Ranking](#ranking)
- [The public catalog and directory](#the-public-catalog-and-directory)
- [Pre-rendering and the public HTML](#pre-rendering-and-the-public-html)
- [The AI provider layer](#the-ai-provider-layer)
- [Background jobs](#background-jobs)
- [Subsystems worth reading](#subsystems-worth-reading)
- [Security posture](#security-posture)
- [Testing and CI](#testing-and-ci)
- [Deployment](#deployment)
- [Running it locally](#running-it-locally)
- [Environment](#environment)
- [Dev tooling](#dev-tooling)
- [Resources](#resources)
- [Docs](#docs)

---

## What the system does

Each account owns an internal delivery address (`u-xxxxx@in.nevarroapp.com`). Publishers send to
it, Cloudflare Email Routing accepts the mail, and a Cloudflare Worker relays the raw MIME to the
API. The API stores the raw message first, then a background worker parses it, decides whether it
is a newsletter, sanitises the HTML, uploads the body to object storage, and writes a
`NewsletterIssue` row. Users subscribe through an in-app discovery surface rather than by
configuring mail forwarding.

The **bare account address is surfaced nowhere**, but a reader _is_ shown their own
**per-subscription alias** (`u-xxxxx+<slug>@…`, on `Subscription.ingestAddress`) in the subscribe
modal — and only ever their own. That reversed an earlier "never shown in the UI" rule on purpose:
a reader cannot sign up at a publisher with an address they were never given, so withholding it
meant the honest `VERIFICATION_REQUIRED` handoff opened the publisher's form supplying nothing,
readers typed their personal inbox, and the edition never reached Nevarro at all. The alias is
offered for **publisher signup**, not as an address to forward mail to. What did not change: no
reader ever sees another reader's address, and possession of an address grants no read access to
anything — authorization for an edition is `deliveredToUserId` plus a subscription.

On top of that store sit three read models. **Reading** — a virtualised issue list and a long-form
reader, with per-user events (`UserIssueEvent`) recording opens, reads, saves, and archives.
**Cost** — paid subscriptions joined against those events to produce spend, cost-per-read, and
cancellation candidates. **Habits** — streaks, time-on-issue, and a day×hour reading heatmap
derived from the same event table.

Three clients consume one API: a React SPA, an Expo app, and an MV3 browser extension. They share
a single fetch client and a single set of TanStack Query hooks, so a DTO change surfaces as a type
error in all three at once.

---

## System shape

Five layers, each with a defined contract with the layers above and below it.

```mermaid
flowchart TD
    A["Client<br/>React + Vite + Tailwind"] --> B["API Gateway<br/>Fastify (HTTP + auth + rate limit)"]
    B --> C["Service Layer<br/>Domain logic (inbox, cost, habits, digest)"]
    C --> D["Data Layer<br/>Prisma + PostgreSQL + Redis"]
    C --> E["Integrations<br/>Cloudflare (mail, R2), Postmark, BullMQ workers, OAuth, search"]
    E -.events.-> C
```

The gateway does no domain logic — it routes, validates with zod, authenticates, and rate-limits,
then delegates. The service layer is plain functions over plain data, which is why most of it is
unit-tested with no HTTP server and no Prisma mock. Integrations sit behind interfaces, so
swapping an inbound mail provider never reaches into business rules.

---

## Monorepo layout

```
apps/
  api/           Fastify backend — 39 route modules, 4 inbound mail adapters, 10 BullMQ workers
  web/           React + Vite SPA (the full product surface, plus the pre-rendered public site)
  mobile/        Expo SDK 54, New Architecture, expo-router
  extension/     MV3 browser extension (Chrome + Firefox)
packages/
  api-client/    Platform-agnostic fetch client + every DTO
  hooks/         ApiProvider / AuthProvider / TanStack Query hooks
  ui/            Brand tokens, logo geometry, typography, state surfaces, icon barrels
  email/         React Email templates
  catalog/       The published newsletter catalog + the editorial gate on what gets indexed
services/
  search/        Python + FastAPI search engine (own crawler, index, and ranking)
  email-worker/  Cloudflare Email Worker — relays inbound mail to the API
```

`api-client` and `hooks` are the reason there is one data layer rather than three. Web, mobile,
and the extension import the same client and the same query hooks.

Both `services/` entries sit **outside** the pnpm workspace, which globs only `apps/*` and
`packages/*`. `pnpm -r` therefore skips them: the search service is Python, and the email worker is
npm-managed with its own lockfile and its own CI job.

### Where code lives

| Path                       | Contents                                                                                                              |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `apps/api/src/routes/`     | HTTP surface — one module per resource, plus `admin/` and `webhooks/`                                                 |
| `apps/api/src/services/`   | Domain logic, grouped by feature (`ai/`, `taste/`, `email/`, `ask/`, `stack-review/`, `insights/`, `unsubscribe/`, …) |
| `apps/api/src/workers/`    | BullMQ consumers and the queue definitions (`queues.ts`)                                                              |
| `apps/api/src/core/`       | Plugins, security, logging, plan gating                                                                               |
| `apps/api/prisma/`         | `schema.prisma` + migrations                                                                                          |
| `apps/web/src/pages/`      | Route components, including `directory/` and `compare/` (the public, indexable pages)                                 |
| `apps/web/src/components/` | Grouped by surface — `home/`, `inbox/`, `issue/`, `settings/`, `public/`, `delight/`                                  |
| `apps/web/src/lib/`        | Client-side logic — `reader/`, `inbox/`, `delight/`, `i18n/`, `home/`, `stacks/`, `ask/`, `discover/`                 |
| `apps/web/scripts/`        | Build-time gates — `prerender.mjs`, `assert-prerendered.mjs`, `assert-link-graph.mjs`                                 |
| `packages/catalog/src/`    | `publications.json` (the data), `editorial.ts` (the index gate), `collections.ts` (curated lists)                     |
| `services/search/app/`     | 52 Python modules — API, index, ranking, and `crawl/`                                                                 |

---

## Data model

43 Prisma models across 67 migrations. Models are `PascalCase` singular in the schema and mapped
to `snake_case` plural tables via `@@map`; columns map through `@map`.

The spine:

```
User ── Account ── AccountAddress          (internal delivery address, rotatable, never re-issued)
  │
  └── Subscription ── NewsletterSender ── NewsletterIssue ── UserIssueEvent
                                                │
                                                └── IssueInsight · Highlight · Share
```

`UserIssueEvent` is the load-bearing table. Reading habits, the cost model's read-rate, and the
taste model's affinity terms are all aggregations over it.

Two patterns surprise people reading the schema cold, and both are deliberate:

- **Synthetic per-user senders.** Web clips and the welcome issue each hang off a real
  `NewsletterSender` row scoped to one user (`web-clips+<userId>@…`, `team+<userId>@…`). Issues
  belong to senders, so a single shared sender would broadcast one user's welcome issue to every
  subscriber.
- **Web clips reuse `newsletter_issues`** via a `kind` discriminator (`NEWSLETTER` | `WEB_CLIP`)
  plus three nullable columns (`source_url`, `author`, `published_at`), rather than a parallel
  table that the entire reading stack would have to learn about.

Issue bodies are **not** in Postgres. Sanitised HTML goes to Cloudflare R2 and the row holds
metadata plus the object key; the reader fetches through a short-lived presigned URL.

---

## How a newsletter arrives

```
Cloudflare Email Routing → services/email-worker → POST /api/email/inbound
  └─ SPF / DKIM / DMARC verdict          services/email/spoof-guard.ts
       └─ RawInboundEmail (stored first, always)
            └─ email-ingestion-worker
                 ├─ MIME parse + newsletter detection
                 ├─ sanitize: DOMPurify, strip tracking pixels, rewrite click-trackers
                 ├─ raw HTML → Cloudflare R2
                 └─ NewsletterIssue row → Postgres → web-push tickle
```

**Storing before parsing is the invariant.** `RawInboundEmail` is written on the request path;
everything after it happens on a queue. A parse failure, a storage outage, or a worker restart
therefore loses nothing — the raw message is on disk and can be re-driven.

**Inbound is adapter-shaped** (`services/email/inbound-adapters.ts`). Four providers are
registered — `cloudflare`, `postmark`, `mailgun`, `ses` — and each stays closed until its
credential is set. Cloudflare carries production mail. It is the odd one out because a raw-MIME
body has nowhere to put an envelope, so the Worker carries the recipient, the sender, and the
upstream `Authentication-Results` verdict in HTTP headers instead.

**Sender authentication is not optional.** The ingest address is functionally a shared secret, so
mail failing SPF/DKIM/DMARC is _stored but never ingested_. Without that, a publisher's address
becomes an open relay into someone else's reading list.

Routing is by **sender**, not by recipient alias (`INGEST_MODE=master`). Editions from a sender
the user has unsubscribed from are auto-archived on arrival and retained only for the audit trail.
RSS polling via `feed-refresh-worker` is the second delivery path, for publishers without email.

---

## Ranking

Two independent engines. **Neither calls a language model.**

### The taste model

`apps/api/src/services/taste/` picks the "Start here" and "Top pick" items. `score-inbox.ts` is a
pure, unit-tested function blending four terms:

```
cosine(UserInteractionVector, sender embedding)   nightly collaborative filter, via pgvector
  + realtime engagement affinity                  per-sender / per-category, from UserIssueEvent
  + recency
  − archive / down-vote penalties
```

It emits a deterministic "why" string alongside the pick. The collaborative-filtering term only
contributes once `cf-matrix-worker` has run; until then the realtime layer carries the score
alone. `affinity.ts` reuses the recommendation engine's `weightForEvent` so both systems weight an
event identically.

### The search service

`services/search` (52 Python modules) blends three signals:

- **BM25** keyword relevance, normalised per query. `rank-bm25` in memory is the fallback when
  Typesense is not configured.
- **Semantic similarity** via model2vec static embeddings — pure numpy inference, ~30 MB model, no
  torch — so a query for "AI" reaches a "machine learning" newsletter with no shared keyword.
  Gated by `SEMANTIC_ENABLED`; without an embedder the index is BM25 plus authority.
- **PageRank** over a directed citation graph of newsletters linking to each other, computed with
  dependency-free power iteration. It breaks ties toward the widely cited.

The catalog is grown by a crawler (`app/crawl/`: loader → extract → enrich → expander) and served
by Typesense in production. The service verifies the same session cookie the Node API issues, via
one shared secret, so there is no second auth system.

It also **learns what an unknown query means, off the request path.** A query the lexicon cannot
resolve is answered from what is known, then queued for interpretation; the learned entry is
persisted, so a restart does not throw the vocabulary away. A guess is deliberately priced below a
confirmation everywhere it is used — the blend never lets an inferred meaning outrank a verified
one. `GET /health` exposes the funnel (queries seen, resolved, learned, pending) so the learning
loop is observable rather than assumed.

---

## The public catalog and directory

`packages/catalog` is the set of publications Nevarro is willing to **make public claims about**.
It is deliberately not the search service's catalog: `services/search` ranks 237 seed rows plus
whatever its crawler has since found, while this is the narrower, reviewed projection of that work
into public pages. `scripts/sync-from-seed.mjs` performs the projection and documents each
omission.

**575 publications, 56 indexable pages.** Every publication gets a page — reachable, linked, and
useful to anyone who lands on it. Only a publication with a **hand-written editorial entry** in
`editorial.ts` is marked indexable and appears in the sitemap; everything else is `noindex`. The
seed catalog's own descriptions are one sentence (median nine words), and a few hundred pages of a
name plus nine words and a subscribe link is exactly the thin content that gets a whole domain
discounted. So the real size of the directory is the number of entries someone has written, not
the number of rows in the JSON, and it is meant to grow by hand.

`editorial.ts` also fixes what an entry **may not** say: no readership or subscriber number, no
rating or score, no price, no cadence or reading-time claim (the catalog has no cadence field, and
the one feed sweep measured a feed rather than a newsletter), no claim about the publisher's
business, and no superlative the repo cannot support. These are public factual claims about other
people's businesses, and the tests enforce the rules rather than trusting the author.

Four page families are built from it, all pre-rendered:

| Route                | What it is                                                                 | Count |
| -------------------- | -------------------------------------------------------------------------- | ----- |
| `/newsletter/<slug>` | One publication. Indexable only with an editorial entry                    | 56    |
| `/newsletters[/…]`   | The directory index and per-category pages, paginated                      | 44    |
| `/best/<slug>`       | Curated collections — a short list with a differentiating reason per entry | 5     |
| `/compare/<slug>`    | Honest comparisons against Meco, Feedly, Readwise Reader, and Matter       | 4     |

A **collection is an argument, not a filter.** A category page is everything tagged `ai` in name
order; a collection is a chosen shorter list where every entry carries a sentence saying why it
beats the one above it. A list that cannot be written is not published, and
`MIN_COLLECTION_ENTRIES` reports the shortfall rather than shipping a thin one. Collection slugs
never carry a year — `/best/ai-newsletters`, never `…-2026` — because a year in a URL is permanent
maintenance debt; `COLLECTION_YEAR` is one constant, and bumping it is meant to be the moment
someone re-reads the list.

**Slugs are permanent and derived from the name, never the domain**, so a publisher changing hosts
does not break the URL or the link graph pointing at it.

**Publisher opt-out is a real mechanism, not a promise.** Adding a slug to `OPT_OUT` in
`editorial.ts` drops the publication from the catalog, the directory, and the sitemap on the next
build. No publication has asked yet, so the list is empty — and it is exercised against a fixture
in `apps/web/tests/publisher-opt-out.test.ts` rather than by leaving a real publisher in there to
prove the code path works. [`docs/PUBLISHER-REQUESTS.md`](PUBLISHER-REQUESTS.md) covers the
inbound side: a form at `/publishers/request`, reachable from every publication page, posting to
`POST /publisher-requests` (rate-limited, and best-effort forwarded to a private inbox — the stored
row is the record of truth, so a failed send never comes back as a 500).

**Publication pages offer the publisher no embed snippet, and two attempts at one have been
removed.** The first was a "Put this on your site" badge: a rendered SVG plus a copy-paste `<img>`
snippet pointing at `/badge/<slug>.svg` on this origin. It was withdrawn for two reasons. The
snippet existed to be pasted onto other people's sites, so every render there sent us that site's
readers' IP, user agent, and `Referer` — a third-party tracking pixel under someone else's
masthead, collecting from people who never visited us. And an SVG is only inert inside an `<img>`:
fetched as a document it executes script in the origin that served it, which made `/badge/*` a
permanent, catalog-fed script-injection surface sharing an origin with the signed-in app and its
session cookie. The UI, the generator, the prerender emitter, and the `dist/` writer were removed
together, because dropping only the UI would have left the endpoint and all of its exposure in
place.

The second was "Link to this page from your site" — the same card, with the mark **inline** rather
than fetched, so it had neither of those properties and needed no route. It is gone too, and the
distinction is worth being clear about: it was removed by **product decision**, not because it
repeated the first one's bugs. Nevarro does not hand publishers a copy-paste snippet, in any
markup. Publishers reach us through the correction-and-removal link that sits on every page
instead. `apps/web/tests/no-publisher-badge.test.ts` fails the build on both shapes — rendered
page first, then the source — and `scripts/verify-web-routing.sh` holds the same line against the
served bytes, so neither can return by way of someone re-reading the persuasive comments in git
history. A third version needs a fresh decision, not a fresh justification.

---

## Pre-rendering and the public HTML

Every public route is pre-rendered to real HTML at build time. `pnpm --filter @nevarro/web build`
runs `vite build`, then `vite build --ssr` into `dist-ssr`, then `scripts/prerender.mjs`.

**`public-meta.ts` is the single route table.** Until it existed, "public and indexable" was
asserted in three places that could not see each other: a `usePageMeta` call inside each page, a
hand-written `public/sitemap.xml`, and a hand-written `public/robots.txt`. Now the pre-render list,
the canonical URL, the sitemap entry, and its `lastmod` are all derived from one array, so adding a
comparison or a collection registers it everywhere at once and there is no second place to forget.

Three decisions in that script are load-bearing:

- **It is not a Vite plugin.** A plugin owns `index.html` generation, and `apps/web/index.html`
  carries two inline scripts whose SHA-256 hashes are hardcoded in the Caddyfile's `script-src`.
  A plugin that merely reindented the head while emitting would keep
  `tests/csp-inline-hashes.test.ts` green — it checks the source template — while the browser
  silently refused the anti-FOUC script in production. The script never reparses or reserialises:
  every edit is an anchored replacement on a `<meta>`, `<title>`, or `<div id="root">` token, so
  the inline scripts survive byte-for-byte. It then re-derives their hashes from the **output** and
  checks those against the Caddyfile anyway.
- **Nothing is written until every route has rendered and passed.** The tempting recovery — if
  `/pricing` fails, copy the shell so the SPA still works — produces a green build serving 200 with
  an empty root and a default title, which is a gate that cannot fail. There is no fallback path:
  either every route pre-renders or the artefact does not exist. A rendered page is checked against
  a minimum byte count and against the `LoadingState` marker, so an unresolved auth shim cannot
  pass as a page.
- **A 404 must carry a 404.** Caddy rewrites unknown paths to the pre-rendered `/404.html` with an
  explicit `status 404`; without it Caddy writes 200 and the site ships a page reading "Page not
  found" with a success status. It deliberately avoids `handle_errors`, which runs in a separate
  chain the security-header block does not reach — that returned the 404 with no CSP.

Two further build gates run on the output rather than the source: `assert-prerendered.mjs` (every
route in the table produced real HTML) and `assert-link-graph.mjs` (the internal link graph has no
edge pointing at a page the build does not serve). Structured data — `Organization`, `WebSite`,
`SoftwareApplication`, `BreadcrumbList`, `Periodical`, `ItemList`, `FAQPage` — is emitted from
`lib/structured-data.ts` by the same table.

`sitemap.xml` is written into `dist` at build time from the indexable subset, so every URL in it is
a page that same build rendered and verified. `robots.txt` is checked in rather than generated, and
carries two facts worth knowing before editing it: **`noindex` belongs in the served bytes, not in
`robots.txt`** — a `Disallow` stops a crawler fetching the page and therefore stops it ever reading
the `noindex` — and Cloudflare's Managed robots.txt is enabled on this zone and **prepends** its own
block, so the served response contains two `User-agent: *` groups. Per RFC 9309 crawlers merge
groups with the same user-agent, so the rules still apply. Before the file existed, the origin
returned `index.html` for `/robots.txt` and Cloudflare appended raw HTML to its own block.

---

## The AI provider layer

Five surfaces call a model: Stack Review, the Assistant ("Ask your library"), per-edition insights,
issue summaries, and the spoken "Listen" summary. Everything else in this document is
deterministic. Runbook: [`docs/AI_ACTIVATION.md`](AI_ACTIVATION.md).

- **The contract** is `AIRequest` → `AIResponse` in `apps/api/src/services/ai/types.ts`. No vendor
  type crosses it. `generate()` is the non-streaming path; `stream()` yields text deltas and is
  what Ask uses. `stream()` is **required** on the interface rather than optional-behind-a-flag — a
  non-streaming vendor implements it over `generate` inside its own provider.
- **`services/ai/providers/` is the only directory that may name a vendor or import its SDK.**
  Three providers live there: `anthropic-provider.ts`, `gemini-provider.ts`, and
  `fake-provider.ts`. Routes, React components, Prisma code, the domain services, the generic AI
  service, and the registry all stay vendor-blind. Enforced twice: a `no-restricted-imports` block
  in `eslint.config.js`, and `apps/api/tests/vendor-sdk-boundary.test.ts`, which additionally
  catches a vendor SDK declared in any workspace `package.json` (invisible to ESLint) and the case
  where the lint rule itself is deleted.
- **Prompts stay with their feature.** `services/ask/`, `services/stack-review/`, and
  `services/insights/` keep their own pure builders and parsers and call
  `createAIService(deps).generate(...)`. Moving a prompt into `services/ai/` would give each
  feature two homes.
- **`AI_PROVIDER` ≠ `ANTHROPIC_PROVIDER`.** The first selects the vendor. The second selects which
  Anthropic surface (first-party / Bedrock / AWS) the Anthropic provider talks to. Different axes.
- **`AI_PROVIDER` reaches the Python search service too**, not just the API and the worker.
  `services/search/app/interpret.py` resolves `QUERY_AI_PROVIDER` (search-only override) →
  `AI_PROVIDER` (platform-wide) → `gemini`, so one project-level variable configures all three
  services. **The value spaces are not identical, and the asymmetry is guarded rather than
  documented away:** search implements only `gemini` and `anthropic`, so any other value — including
  `fake`, which is legal and meaningful in the API — resolves to `None` and the interpreter becomes
  a no-op. It must never fall through to a live vendor: `fake` means "never call out", and an
  `if anthropic … else gemini` would have started billable calls under precisely the setting chosen
  to prevent them. Adding a provider to the API means deciding explicitly whether search
  implements it.
- **No retries inside a provider.** A failed generation usually means unusable model output;
  retrying costs money without changing the answer, and the queue layer owns retry policy where one
  is wanted. Stack Review's tests pin exact call counts.
- **`AI_PROVIDER=fake`** runs the app against a deterministic in-process provider — no network, no
  credential, every AI surface populated. Its canned output is tested against the real `parseReview`
  and `parseInsight`. Production refuses `fake`.
- **Citations are never trusted from the model.** Stack Review returns positional indices into a
  server-built block, and `stack-review/parse.ts` validates them and recomputes the counts. Ask's
  citation list _is_ the retrieved set; the `[n]` markers in its prose are checked by
  `services/ai/citations.ts` against the accumulated answer at persist time — never mid-stream,
  since a marker can straddle two deltas.
- **Telemetry is one pino line per call** (`services/ai/telemetry.ts`), not a table.

The three failure modes differ deliberately. Stack Review is a panel, so without a credential it
renders nothing. The Assistant degrades to a retrieval-only preview that lists matching issues
without generating prose. Intelligence is a whole rail space, and a space that errors reads as a
broken page, so it answers `200` with an honest empty state.

---

## Background jobs

Ten BullMQ workers over ten queues, run as one process (`pnpm --filter @nevarro/api worker`):

| Worker                   | Queue                    | Owns                                                                                      |
| ------------------------ | ------------------------ | ----------------------------------------------------------------------------------------- |
| `email-ingestion`        | `email.ingest`           | Inbound mail → parse → sanitize → R2 → issue row → push notification                      |
| `email-send`             | `email.send`             | Outbound digest, welcome, reset, and feedback mail                                        |
| `digest`                 | `digest.send`            | Sweeps every 5 minutes for who is owed a digest, then enqueues onto `email.send`          |
| `feed-refresh`           | `discovery.feed-refresh` | 6-hourly RSS poll for publishers delivered by feed rather than email                      |
| `hydrate`                | `issue.hydrate`          | Fetches the real article for an edition whose feed carried only an excerpt                |
| `subscribe`              | `subscribe.provision`    | Everything after a one-click subscribe — the signup ladder, retries, and rung demotion    |
| `cf-matrix`              | `recs.cf-matrix`         | Nightly collaborative-filtering matrix behind the taste model                             |
| `insights`               | `insights.generate`      | Per-issue insight extraction behind the Intelligence space                                |
| `unsubscribe-check`      | `unsubscribe.check`      | Tiers one and two of the cascade — RFC 8058 one-click, then `mailto:`                     |
| `unsubscribe-playwright` | `unsubscribe.playwright` | Tier three — a real Chromium session, on its own queue so a browser never blocks the rest |

Two decisions in the digest worker are load-bearing. It sweeps on a **five-minute** cron rather
than hourly because send times carry an arbitrary minute, so an hourly tick would deliver an 08:07
digest at 09:00. And it **enqueues onto `email.send`** rather than calling the transport, so
suppression, hard-bounce handling, and retries are not reimplemented in a second place. It also
**refuses to run without `POSTMARK_SERVER_TOKEN`**, because the transport stub resolves as if it
sent — sweeping without a real transport would silently consume every user's digest.

The same five-minute tick runs a **second, separate send**: a weekly email of the editions saved in
the last seven days (`services/saved-digest-service.ts`), off by default, run alongside the daily
sweep under `Promise.allSettled` so one failing cannot stop the other. It reuses the same
`sendHour`/`sendMinute`/`timezone` from the preference row — one clock, one class of timezone bug —
but keeps its **own `savedWeeklyLastSentAt` watermark**, because a shared one would let whichever
email sent first suppress the other. Enabling it stamps that watermark to now: the due check looks
back eight days, so a null watermark would fire an email within five minutes of the form promising
"Next send: Sunday".

The ingestion worker must be running for inbound editions to notify. Web clips notify in-process;
inbound email only fires a push through this worker.

---

## Subsystems worth reading

- **The signup ladder** (`services/signup/`) — one-click subscribe escalates on evidence rather
  than guessing: a derivable no-auth platform endpoint (Substack, Ghost), then a server-side form
  POST carrying the page's own hidden fields, then a real Chromium session, then an assisted rung
  where a person ticks a box on a pre-filled page. There is no unreachable tier. It is a ladder
  rather than per-platform handlers because a handler only serves publications already known to be
  on that platform, while the ladder serves any publication whose form it can read — handlers reach
  73 of 237 seed rows, form-posting reaches 160. Two rules are enforced structurally: a job **may
  not report success**, because `accepted` is an HTTP answer and not a delivered edition, so the
  furthest a job can move a row is `AWAITING_CONFIRMATION` (`ACTIVE` has exactly one legal
  predecessor, which nothing in the worker can reach); and it **may not submit twice**, because
  every transition is a compare-and-set, so a duplicate job loses the race rather than signing the
  reader up again.
- **Excerpt hydration** (`services/article-extract/`) — a publication that syndicates excerpts made
  the excerpt _be_ the stored edition: the feed's `content:encoded`/`description` was saved and
  `item.link` was recorded to `sourceUrl` but never fetched, so readers opened a card promising a
  one-minute read and got two sentences. The read time was honest; the body was never the article.
  `NewsletterIssue.bodyState` is now the answer to "may this surface claim a read time" —
  `FEED_FULL` and `HYDRATED` yes, `PENDING` and `EXCERPT_ONLY` no, render the publisher link
  instead — and `hydrationReason` records why **as a column rather than a log line**. The extractor
  is pure (Readability + JSDOM, refusing anything under 120 words or under 1.5× the body already
  held, so a page that merely re-renders its own meta description is not "hydrated" over the top of
  itself); the Prisma/R2/network half lives in the adapter. `raw.html` is never overwritten: it is
  the only record of what the feed gave us, and a feed item is not re-fetchable once it rolls off
  the window.
- **Unsubscribe cascade** (`services/unsubscribe/`) — RFC 8058 one-click, then a `mailto:`
  fallback, then a real Chromium session that finds and clicks the button. Tiered because the
  first tier covers most modern senders instantly and the last one costs a browser process.
- **Web push without the usual dependency** (`services/web-push-service.ts`) — VAPID JWTs signed
  with ES256 via `jose`, sending _payload-less tickles_: the service worker wakes and fetches the
  issue itself, so RFC 8291 payload encryption is skipped entirely. Endpoints are checked against
  an SSRF allowlist, 404/410 subscriptions are pruned, and the module no-ops without config.
- **Per-share Open Graph** (`services/share-og.ts`) — a pure function building a 1200×630 SVG per
  share token, XML-escaping hostile subjects and capping the title at three lines.
  `/shares/:token/preview` emits the `og:*` tags plus a meta-refresh to the SPA, so crawlers read
  metadata and browsers land on the reader.
- **Reader highlights** (`apps/web/src/lib/reader/highlights.ts`) — a highlight is a character
  range into the _text content_ of the rendered body, not a DOM path, so it re-locates precisely
  even when a string appears twice. Pure and jsdom-tested.
- **Localization** (`apps/web/src/lib/i18n/language.tsx`) — public copy is colocated `{ en, … }`
  dictionaries; `en` is required and is the fallback, so pages translate incrementally. Language
  resolves stored choice → IP country (`GET /geo`, via Cloudflare's `CF-IPCountry`) → browser
  language → English.

---

## Security posture

- **Sessions** are httpOnly cookies. Every route body and query goes through a zod schema.
- **Server-side fetches of user-supplied URLs** run through `services/url-guard.ts` and
  `utils/net-guard.js`: https only, DNS-resolved and rejected for loopback, link-local (including
  the cloud metadata address `169.254.169.254`), and private ranges — with **every redirect hop
  re-checked**, because a public host can redirect into a private one.
- **Newsletter images are proxied** (`GET /proxy/image`), capped at 5 MB and `image/*` only, so the
  reading view never contacts sender infrastructure and no reader IP or user agent reaches a
  tracker.
- **Rate limiting pins the exact proxy hop count** rather than trusting `X-Forwarded-For`, whose
  leftmost entry is written by the caller. This is why `api.` and `search.` are deliberately
  DNS-only on Cloudflare: the proxy would add a second hop and collapse every client into one
  rate-limit bucket. The count must stay the `trustOneProxyHop` **function** in
  `apps/api/src/trust-proxy.ts`, never the bare number `1` — Fastify 5.12 swapped `proxy-addr` for
  `@fastify/forwarded`, and under that resolver a numeric `trustProxy` is **ignored**: `request.ip`
  silently becomes the socket peer, which in production is the Railway edge, putting every client
  on the internet in one bucket. No error, and the types still check.
- **Inbound mail is authenticated** by SPF/DKIM/DMARC verdict (`services/email/spoof-guard.ts`),
  never by a body field.
- **Ownership is enforced per row.** Deletes and updates are scoped by `userId`, and a
  non-subscriber receives a 404 rather than a 403, which avoids confirming that a resource exists.

---

## Testing and CI

361 unit-test files — 172 API, 140 web, 49 Python — plus 11 Playwright specs across four configs
(`e2e`, `e2e-a11y`, `e2e-touch`, `e2e-visual`) and 2 more for the email Worker.

`main` is protected. A merge needs its checks green **and** the branch up to date:

| Check                           | Gate                                                                    |
| ------------------------------- | ----------------------------------------------------------------------- |
| Lint + format check             | ESLint (warnings fail) + repo-wide Prettier                             |
| Typecheck                       | `tsc --noEmit` across every workspace                                   |
| API tests                       | Vitest against a real Postgres                                          |
| Web tests                       | Vitest + Testing Library                                                |
| E2E (Playwright)                | Full-stack browser runs, plus axe on the logged-in surface              |
| A11y (axe + Lighthouse)         | Zero serious/critical violations; Lighthouse accessibility ≥ 0.98       |
| Search service tests (Python)   | pytest                                                                  |
| Docker image (×4)               | api · worker · web · search all build from the repo root context        |
| Email worker tests (Cloudflare) | Typecheck, tests, and a real `wrangler deploy --dry-run` — not required |

Nine jobs produce twelve check contexts, **eleven of them required** — everything except the email
Worker, which runs on every push but does not gate a merge. The four Docker builds joined the
required set after the discovery that the deploy gate had been opening on code that could not
containerise; two of the four images were broken at the time. Their job `name` is set explicitly,
because an unnamed matrix job generates a context string containing the Dockerfile path, which
changes when a path does and silently drops the required check.

Two gates are stricter than they look:

- **The contrast audit** (`packages/ui/src/contrast.ts`) computes WCAG ratios for every real
  foreground/background token pair in both themes and fails the build if body text drops below
  AA 4.5:1. An exemption must carry a written rationale.
- **Visual regression is deliberately not in CI.** Baselines are platform-specific
  (`*-chromium-darwin.png`), so a Linux runner would fail them for the wrong reason. Run
  `pnpm --filter @nevarro/web test:visual` locally. Note it will not refresh a stale baseline that
  still passes — `maxDiffPixelRatio: 0.01` on a 900×1400 canvas tolerates ~12,600 changed pixels.
  To force a genuine refresh, delete the PNGs so every shot is written as missing.

### Dependabot is security-only, and a failing run blocks production

Turning alerts on surfaced 126 in one go. A full hand triage found exactly **one** whose vulnerable
code path attacker-controlled input actually reaches (`linkify-it`, under `mailparser`, on the
inbound email path). The other 125 were unreachable for three distinct reasons, and those reasons
are what the groups in [`.github/dependabot.yml`](../.github/dependabot.yml) encode — unshipped mobile
and extension trees, dev tooling, and the small runtime tier that is the only group which can
contain another `linkify-it`. The point is not to hide alerts; it is that one ungrouped stream of
125 makes the 126th indistinguishable from the rest.

Version updates are off (`open-pull-requests-limit: 0`, the documented way); security PRs are exempt
from that limit and still open. Every group says `applies-to: security-updates`, because `groups`
defaults to version updates — omit that key and the groups would silently do nothing at all. Order
matters: a dependency lands in the first group whose patterns it matches, so most-specific comes
first and the catch-all last.

**A failed Dependabot run stops production deploys.** Railway gates on GitHub check suites, so a
failed run marks the deploy `SKIPPED` and `main` never reaches production — silently, with no error
on the merge. This was found the hard way: a PR merged with all 14 CI checks green and the site kept
serving the previous build, because two unrelated Dependabot runs happened to fire on that commit
and fail. Two packages (`extract-zip`, `sharp`) are therefore in `ignore` rather than merely
grouped: both are unfixable and unreachable, and grouping — which does absorb most such cases —
demonstrably does not always save you.

Separately, 33 transitive packages are pinned to non-vulnerable versions through `pnpm.overrides` in
the root `package.json`. Don't "clean those up": Dependabot's security jobs run `allowed-updates:
direct` with `update-subdependencies: false`, so it cannot fix a transitive dependency and errors
instead of skipping.

---

## Deployment

Runbook: [`docs/DEPLOY.md`](DEPLOY.md). Three Docker services build from the repo root
context: `apps/api/Dockerfile` (Fastify API — runs `prisma migrate deploy` on boot),
`apps/api/Dockerfile.worker` (BullMQ + Playwright Chromium), and `apps/web/Dockerfile` (Vite build
served by Caddy).

Railway **auto-deploys `main`**, firing within seconds of a merge. That wiring is account-side —
there is no deploy workflow in this repo, so grepping `.github/workflows/` for one finds nothing
and proves nothing. The `crawl` service showing 0/1 replicas is a cron schedule, not a stuck
deploy.

Three operational facts that have each caused an incident:

- **The API runs from TS source via `tsx` in production** (`pnpm start`). Workspace packages export
  `.ts` entries, so `node dist` cannot resolve them. Do not "fix" the start script back to
  `node dist/index.js`; a compiled build is tracked in `followups/deploy-pipeline-loose-ends.md`.
- **`VITE_*` are baked at build time.** Changing `VITE_API_URL` or `VITE_SEARCH_URL` and restarting
  the web service does nothing — the old origin stays compiled into the bundle, silently. Rebuild,
  then run `bash scripts/verify-live.sh`, which reads the served asset back and fails if the
  production origin is not in it.
- **Prisma sizes its connection pool from the host's core count**, not the container's. Each
  service pins `?connection_limit=N` on its `DATABASE_URL` for that reason.

The apex serves the app: `nevarroapp.com` → `web`, `api.` → api, `search.` → search, `www` 301s to
the apex, and `COOKIE_DOMAIN=nevarroapp.com` covers all three. DNS is on Cloudflare. The inbound
email Worker deploys separately to Cloudflare.

---

## Running it locally

### Prerequisites

- **Node 20** — pinned in [`.nvmrc`](../.nvmrc); newer versions also work
- **pnpm 9+** — `corepack enable && corepack prepare pnpm@9.15.4 --activate`
- **Docker** with Compose v2 — Postgres, Redis, Typesense, and MinIO

### One command

```bash
pnpm start:local
```

Copies the env templates, starts the database, applies migrations, seeds a populated demo account,
launches API and web, and opens <http://localhost:5173>. First run pulls dependencies and takes a
few minutes. Log in as `demo@nevarroapp.com` / `demo-password-1234`. `Ctrl+C` stops everything.

On failure it prints what to fix (for example, Docker not running) rather than a stack trace.

### Manual setup

Reach for these when running a single piece, or to see what the one-command path does.

```bash
# 1. Install workspace deps (also runs husky hook setup)
pnpm install

# 2. Copy the env template. Prisma CLI commands read apps/api/.env, so it needs a copy too.
cp .env.example .env
cp .env.example apps/api/.env

# 3. Start Postgres + Redis
docker compose up -d

# 4. Apply migrations
pnpm db:migrate:dev

# 5. Optional: seed an admin user, or a populated demo account
pnpm db:seed
pnpm --filter @nevarro/api db:seed:demo   # demo@nevarroapp.com / demo-password-1234

# 6. Run API + web in parallel
pnpm dev
```

- API: <http://localhost:3000> (`/health` for a smoke check)
- Web: <http://localhost:5173>

### End-to-end tests

```bash
docker compose up -d
pnpm db:migrate:dev
pnpm --filter @nevarro/web exec playwright test
```

Playwright's config auto-spawns the API and web dev servers.

---

## Environment

Every variable the codebase reads lives in [`.env.example`](../.env.example). To audit for drift:

```bash
{ grep -rhE 'process\.env\.[A-Z_][A-Z0-9_]*' --include='*.ts' --include='*.tsx' apps/ \
    | grep -oE 'process\.env\.[A-Z_][A-Z0-9_]*' | sed 's/process\.env\.//';
  grep -rhE 'import\.meta\.env\.[A-Z_][A-Z0-9_]*' --include='*.ts' --include='*.tsx' apps/ \
    | grep -oE 'import\.meta\.env\.[A-Z_][A-Z0-9_]*' | sed 's/import\.meta\.env\.//';
} | sort -u
```

If a key appears there but not in `.env.example`, add it.

Two config defaults are load-bearing and commented as such: `AI_ENABLED` defaults to `true` and
`isAiEnabled` reads `config.AI_ENABLED !== false`; `resolveProvider` reads
`config.AI_PROVIDER ?? 'anthropic'`. `apps/api/tsconfig.json` includes only `src/**`, so the
hand-written `Config` literals in `tests/helpers/test-server.ts` are never typechecked and carry
neither key — a truthiness check or a bare switch would silently disable every AI feature across
the whole suite.

---

## Dev tooling

| Command                             | What it does                                                          |
| ----------------------------------- | --------------------------------------------------------------------- |
| `pnpm start:local`                  | Boots the DB, seeds the demo account, runs the app, opens the browser |
| `pnpm dev`                          | API and web dev servers in parallel                                   |
| `pnpm dev:api`                      | Just the Fastify API (port 3000)                                      |
| `pnpm dev:web`                      | Just the Vite web app (port 5173)                                     |
| `pnpm dev:search`                   | Just the Python search service (port 8090)                            |
| `pnpm build`                        | Build all workspaces                                                  |
| `pnpm lint`                         | ESLint across all workspaces (warnings fail)                          |
| `pnpm lint:services`                | ESLint over `services/email-worker` (outside the pnpm workspace)      |
| `pnpm lint:fix`                     | ESLint with `--fix`                                                   |
| `pnpm format` / `pnpm format:check` | Prettier write / check (CI runs the check repo-wide)                  |
| `pnpm test`                         | All workspace unit tests (Vitest)                                     |
| `pnpm typecheck`                    | `tsc --noEmit` across all workspaces                                  |
| `pnpm db:migrate:dev`               | `prisma migrate dev` against the API workspace                        |
| `pnpm db:migrate`                   | `prisma migrate deploy` (CI / prod)                                   |
| `pnpm db:generate`                  | Regenerate the Prisma client                                          |
| `pnpm db:studio`                    | Open Prisma Studio                                                    |
| `pnpm db:seed`                      | Seed the admin user (env-driven)                                      |

Mobile is eslint-ignored and has no test suite, so `pnpm lint` and `pnpm test` skip it. Its gate is
`npx tsc --noEmit -p tsconfig.json` run from `apps/mobile`.

### Hooks

[`husky`](https://typicode.github.io/husky/) wires two hooks, installed automatically by the
`prepare` script during `pnpm install`:

- **pre-commit** runs `lint-staged` — ESLint `--fix` and Prettier on staged TS/JS, Prettier only on
  staged JSON/MD/YAML/CSS.
- **pre-push** runs `pnpm test`.

### Conventions

- **Branches** `phase-N/0X-step-slug`; never commit to `main`.
- **Commits** `<type>(<scope>): <subject>` — `feat`, `fix`, `chore`, `docs`, `test`, `refactor`,
  `build`, `ci`. One concern per commit; if the subject needs an "and", split it.
- **Files** `PascalCase.tsx` for React components, `kebab-case.ts` otherwise.
- **Env vars** `SCREAMING_SNAKE_CASE`.
- Keep files focused and under ~500 lines.

[`CLAUDE.md`](../CLAUDE.md) carries the full working rules, including the design-system constraints
(the curated 10-icon set, the `--text-muted` token, the materials utilities) that reviews enforce.

---

## Resources

Every dependency, managed service, data source, and typeface behind the project — and a few things
it deliberately does without.

Versions below are the declared ranges. The ten `package.json` files and
`services/search/requirements.txt` are the source of truth; licences were read from the installed
manifests. (The tenth manifest is `services/email-worker`, outside the pnpm workspace and
npm-managed.)

### Runtime and toolchain

| Tool           | Version  | Notes                                                                                                                                                                         |
| -------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Node**       | 20       | Pinned in `.nvmrc`, `engines.node`, and CI — except the email-worker job, which needs 22 because wrangler 4 refuses to run below it. All three Node images are `node:20-slim` |
| **pnpm**       | 9.15.4   | Workspaces; pinned in `packageManager`, provisioned via `corepack`                                                                                                            |
| **TypeScript** | 6.0      | API, web, and shared packages. Three others pin their own: the extension on 5.6, mobile on 5.9 (Expo), the email worker on 5.5                                                |
| **Python**     | 3.12     | The search service. `python:3.12-slim` in Docker, `3.12` in CI                                                                                                                |
| **Docker**     | Compose  | Postgres, Redis, Typesense, MinIO for local dev; four images built in CI                                                                                                      |
| **Caddy**      | 2-alpine | Serves the built SPA in production, with the security headers and cache rules                                                                                                 |

### Backend — `apps/api`

| Package                             | Version   | What it does here                                                                                            |
| ----------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------ |
| `fastify`                           | ^5.12.1   | The HTTP server                                                                                              |
| `@fastify/cookie`                   | ^11.0.2   | Session cookie parsing and signing                                                                           |
| `@fastify/cors`                     | ^11.2.0   | CORS for the web, mobile, and extension clients                                                              |
| `prisma` · `@prisma/client`         | ^6        | Schema, migrations, and client — 43 models across 67 migrations                                              |
| `bullmq`                            | ^5.77.2   | Every background worker: send, ingest, digest, insights, unsubscribe                                         |
| `argon2`                            | ^0.44.0   | Password hashing (native)                                                                                    |
| `jose`                              | ^6.2.3    | Session JWTs, Google and Apple JWKS verification, Apple client-secret signing, VAPID ES256 signing           |
| `nanoid`                            | ^5.1.16   | Share tokens, inbound addresses, ingest aliases                                                              |
| `@smithy/signature-v4`              | ^5.4.3    | AWS SigV4 signing for the Claude-on-Bedrock path                                                             |
| `@smithy/protocol-http`             | ^5        | Request shape for the above                                                                                  |
| `@aws-crypto/sha256-js`             | ^5.2.0    | Payload hashing for the above                                                                                |
| `@aws-sdk/credential-provider-node` | ^3.972.43 | Standard AWS credential chain when no bearer token is set                                                    |
| `@aws-sdk/client-s3`                | ^3.1051.0 | Cloudflare R2 over the S3 API — issue bodies, clips, avatars                                                 |
| `@aws-sdk/s3-request-presigner`     | ^3.1051.0 | Short-lived presigned URLs for issue HTML                                                                    |
| `@google/genai`                     | ^2.17.1   | The Gemini provider — the only vendor AI SDK in the repo                                                     |
| `typesense`                         | ^3.0.6    | Indexes ingested editions for Ask retrieval and search                                                       |
| `mailparser`                        | ^3.9.9    | Raw MIME and `.eml` into the inbound payload shape                                                           |
| `isomorphic-dompurify`              | ^3.16.0   | Server-side HTML sanitising before storage and indexing                                                      |
| `jsdom`                             | ^29.1.1   | DOM for the server-side content sanitiser                                                                    |
| `playwright`                        | ^1.60.0   | Tier-3 unsubscribe automation — driving real forms, not tests                                                |
| `sharp`                             | ^0.35.4   | Newsletter logo normalisation (native libvips)                                                               |
| `pino`                              | ^10.3.1   | Structured logging, and the one-line-per-call AI telemetry channel                                           |
| `@sentry/node`                      | ^10.69.0  | Server error reporting, errors only                                                                          |
| `zod`                               | ^4.4.3    | Request and response schemas                                                                                 |
| `react`                             | ^19.2.6   | Not for UI — it renders the `@nevarro/email` templates server-side                                           |
| `chokidar`                          | ^5.0.0    | Watches `dev/eml-drop/` to replay real `.eml` files locally                                                  |
| `tsx`                               | ^4.22.1   | **The production runtime.** Workspace packages export `.ts` entry points, so `node dist` cannot resolve them |

### Frontend — `apps/web`

| Package                                   | Version          | What it does here                                                                        |
| ----------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------- |
| `react` · `react-dom`                     | ^19.2.6          | The app                                                                                  |
| `react-router-dom`                        | ^7.18.2          | SPA routing; every route element is wrapped in an error boundary                         |
| `@tanstack/react-query`                   | ^5.100.10        | The entire data layer, shared with mobile through `@nevarro/hooks`                       |
| `@tanstack/react-virtual`                 | ^3.13.25         | Virtualises the inbox list so density switching only remeasures                          |
| `react-hook-form` · `@hookform/resolvers` | ^7.76.0 · ^5.2.2 | Auth and waitlist forms, with zod resolvers                                              |
| `tailwindcss`                             | ^3               | Token-driven theming, continuous radii, the `ease-ios` curve, delight keyframes          |
| `recharts`                                | ^3.8.1           | The spend and stats charts. The reading heatmap is hand-rolled                           |
| `dompurify`                               | ^3.4.13          | Sanitises issue bodies before they reach `dangerouslySetInnerHTML`                       |
| `lucide-react`                            | ^1.16.0          | The source of all 10 curated icons                                                       |
| `lottie-web`                              | ^5.12.2          | The security-check animation, dynamically imported so it stays out of the initial bundle |
| `canvas-confetti`                         | ^1.9.3           | First-save-of-day and milestone moments, lazily imported                                 |
| `zod`                                     | ^4.4.3           | Form schemas                                                                             |
| `vite` · `@vitejs/plugin-react`           | ^8.0.16 · ^6.0.1 | Build and dev server                                                                     |

### Shared packages

| Package               | Depends on                                                     | What it is                                                      |
| --------------------- | -------------------------------------------------------------- | --------------------------------------------------------------- |
| `@nevarro/api-client` | nothing                                                        | Platform-agnostic fetch client and types                        |
| `@nevarro/hooks`      | `@tanstack/react-query`, `react` (both peers)                  | Providers and every `use*` hook                                 |
| `@nevarro/email`      | `@react-email/components` ^0.5.6, `@react-email/render` ^1.4.0 | Transactional templates authored as TSX                         |
| `@nevarro/ui`         | `framer-motion` ^12.40.0 (its only runtime dep)                | Brand tokens, logo, typography, state primitives, illustrations |
| `@nevarro/catalog`    | nothing                                                        | The published catalog, the editorial index gate, collections    |

### Mobile — `apps/mobile`

Expo SDK ~54 on React Native 0.81.5, New Architecture.

| Package                                                    | Version            | What it does here                                         |
| ---------------------------------------------------------- | ------------------ | --------------------------------------------------------- |
| `expo` · `expo-router`                                     | ~54.0.33 · ~4.0.16 | File-based native routing — tabs plus a real native stack |
| `react-native-reanimated` · `react-native-gesture-handler` | ~4.1.1 · ~2.20.2   | Swipeable rows                                            |
| `@gorhom/bottom-sheet`                                     | ^5.2.14            | The issue-actions sheet                                   |
| `react-native-webview`                                     | 13.12.5            | The native reader                                         |
| `expo-haptics`                                             | ~15.0.8            | Weight-matched feedback per mutation                      |
| `expo-secure-store`                                        | ~14.0.1            | Auth token and swipe preferences                          |
| `expo-notifications` · `expo-device`                       | ~0.29.13 · ~7.0.3  | Push registration                                         |
| `@expo/vector-icons`                                       | ^15.0.3            | Ionicons in the tab bar                                   |

`babel.config.js` uses `babel-preset-expo`, which auto-injects `react-native-worklets/plugin` for
Reanimated 4 — do not add the worklets plugin manually.

### Browser extension — `apps/extension`

| Package                | Version        | What it does here                                     |
| ---------------------- | -------------- | ----------------------------------------------------- |
| `@mozilla/readability` | ^0.6.0         | Article extraction in the MV3 content script          |
| `@crxjs/vite-plugin`   | ^2.0.0-beta.28 | MV3 manifest and HMR build glue — still on a beta tag |
| `vite`                 | ^6.4.3         | Build; two majors behind the web app                  |

### Search service — `services/search`

Python, all pins exact.

| Package             | Version        | What it does here                                                        |
| ------------------- | -------------- | ------------------------------------------------------------------------ |
| `fastapi`           | 0.115.6        | The service                                                              |
| `uvicorn[standard]` | 0.34.0         | ASGI server on port 8090                                                 |
| `pydantic`          | 2.10.4         | Request and response models                                              |
| `pydantic-settings` | 2.7.1          | Env-var config                                                           |
| `PyJWT`             | 2.13.0         | Verifies the same session cookie the Node API issues — one shared secret |
| `rank-bm25`         | 0.2.2          | In-memory BM25, the fallback when Typesense is not configured            |
| `psycopg[binary]`   | 3.2.3          | Postgres driver                                                          |
| `model2vec`         | 0.8.2          | Static semantic embeddings — pure numpy, no torch                        |
| `typesense`         | 2.0.0          | Index client                                                             |
| `boto3`             | 1.43.29        | Reads stored issue HTML from R2, crawler only                            |
| `playwright`        | 1.49.1         | Renders JS-heavy discovery pages during a crawl                          |
| `pytest` · `httpx`  | 9.0.3 · 0.28.1 | Tests                                                                    |

The embedding model is **`minishlab/potion-base-8M`** (~30 MB) from the Hugging Face Hub, baked
into the image at build time so there is no cold-start download.

### Typography

Three variable families, self-hosted as WOFF2 in latin and latin-ext subsets only, declared in
`apps/web/src/styles/fonts.css`. They are **fallbacks** — the UI face leads with the Apple system
stack (SF Pro), and monospace leads with SF Mono.

| Family                      | Package                                      | Licence | Role                        |
| --------------------------- | -------------------------------------------- | ------- | --------------------------- |
| **Inter Variable**          | `@fontsource-variable/inter` ^5.2.8          | OFL-1.1 | UI and headings, off Apple  |
| **Source Serif 4 Variable** | `@fontsource-variable/source-serif-4` ^5.2.9 | OFL-1.1 | Long-form reading prose     |
| **JetBrains Mono Variable** | `@fontsource-variable/jetbrains-mono` ^5.2.8 | OFL-1.1 | Tabular numerics, off Apple |

**Never load these from the Google Fonts CDN.** Self-hosting is a privacy and performance decision,
and the subsetting keeps the payload under Lighthouse's network-payload threshold.

### Icons, illustrations, and artwork

**Icons are `lucide-react` (ISC), curated down to exactly 10 glyphs** re-exported from
`packages/ui/src/icons/index.ts`. The audit cut 16 unique imports to 10; adding one means deleting
one. There is no bookmark glyph, which is why the save action uses `BookOpen`.

Everything else visual is original to this repo, which is worth stating because a reader would
reasonably assume otherwise:

- **The 6 state illustrations** (`packages/ui/src/illustrations/`) are hand-authored SVG path data
  on a shared recipe — 240×160, 1.5 stroke, `currentColor`, no fill. Not a third-party set.
- **The 56 pixel-art avatars** across five categories are hand-authored character grids rendered
  through a small in-repo sprite engine.
- **Every sound is synthesised with the Web Audio API.** There is not a single audio file in the
  repo.
- **The brand mark** is six paths on a 245×220 grid, mirrored in three places that must stay in
  sync (`packages/ui/src/brand/logo.tsx`, `apps/web/public/favicon.svg`,
  `scripts/gen-brand-assets.mjs`). That script renders 12 PNGs and a multi-size `favicon.ico` from
  it with `sharp`, plus a pinned-tab SVG and the web manifest.
- **There is no stock imagery anywhere** — no Unsplash, no icon marketplace, no illustration pack.
  The landing page uses an inline-SVG mock rather than a hero image, which is part of why its
  Lighthouse score survives.

One asset is third-party in format if not in origin:
`apps/web/src/assets/space-battle.lottie.json` is a 411 KB Bodymovin v5.7.4 export (640×360, 195
frames) driving the security-check gate, played through `lottie-web` (MIT).

### Managed services and third-party APIs

Status is what happens without it. **Required** to run; **Optional** means the feature no-ops or
returns 503 and everything else works; **Stub** means documented but not built.

| Service                                    | Role here                                                                                     | Status               |
| ------------------------------------------ | --------------------------------------------------------------------------------------------- | -------------------- |
| **PostgreSQL 16** + `pgvector`, `citext`   | Everything. pgvector backs the nightly recommendation matrix                                  | Required             |
| **Redis 7**                                | BullMQ backing store for every queue                                                          | Required             |
| **Cloudflare Email Routing**               | The MX route that makes newsletters arrive at all — production inbound                        | Required             |
| **Postmark (outbound)**                    | Reset, welcome, digest, share, feedback. Without it the transport stub resolves as if it sent | Required in practice |
| **Cloudflare R2**                          | Issue bodies, clips, welcome HTML. Postgres holds metadata only                               | Required             |
| **Cloudflare Workers**                     | Hosts `services/email-worker`, which relays inbound mail to the API                           | Required             |
| **Railway**                                | Five code services (api · worker · web · search · crawl) plus managed Postgres and Redis      | Required             |
| **Typesense 27.1**                         | Discovery catalog and edition search; falls back to in-memory BM25                            | Optional             |
| **Anthropic API**                          | Ask, Stack Review, summaries, insights                                                        | Optional             |
| **AWS Bedrock / Claude on AWS**            | Alternative Anthropic surfaces, selected by `ANTHROPIC_PROVIDER`                              | Optional             |
| **Google Gemini**                          | Registered provider                                                                           | Optional             |
| **Google OAuth**                           | Sign in with Google                                                                           | Optional             |
| **Gmail API** (`gmail.readonly`)           | Import existing subscriptions                                                                 | Optional             |
| **Sign in with Apple**                     | OIDC backend only — `/auth/apple` still works, but the web button was removed                 | Optional             |
| **Web Push / VAPID**                       | New-edition alerts with the app closed                                                        | Optional             |
| **Expo Push**                              | Native mobile notifications                                                                   | Optional             |
| **Sentry**                                 | Server-side only; the browser side is a deliberate no-op shim                                 | Optional             |
| **OpenAI-compatible TTS**                  | "Listen to this issue"                                                                        | Optional             |
| **Hugging Face Hub**                       | Source of the model2vec embedding model, baked into the search image at build time            | Build-time           |
| **Postmark · Mailgun · AWS SES (inbound)** | Alternative inbound adapters, each closed until its credential is set                         | Optional             |
| **Cloudflare `CF-IPCountry`**              | Picks the public-page language by country                                                     | Optional             |
| **MinIO**                                  | Local S3 stand-in for R2 in dev                                                               | Dev only             |
| **Plaid**                                  | Statement import for cost intelligence — named in the UI and privacy policy, not built        | Stub                 |

### Data sources

- **A 237-newsletter seed catalog** (`services/search/data/seed_newsletters.json`) with a companion
  citation graph, from which PageRank authority is recomputed on every boot. `packages/catalog`
  projects a reviewed subset of this plus the crawler's finds into the 575 rows the public pages
  are built from.
- **Four curated "awesome newsletters" lists**, fetched as the bridge from crawling platforms to
  crawling the open web — `zudochkin`, `wallies`, `mpron`, and `alternbits/awesome-ai-newsletters`
  on GitHub. Roughly 500 hosts between them, each kept only if it fingerprints as a newsletter.
- **Substack and Ghost** — category listings, per-topic search across a ~120-topic vocabulary, and
  the programmatic signup endpoints. This breadth is what replaced DuckDuckGo.
- **Google's favicon service and DuckDuckGo's icon service**, queried in parallel for publisher
  logos; highest resolution wins. Google returns a globe placeholder instead of a 404, so the
  response is hashed against a pinned digest to detect it.
- **RSS and Atom feeds** — subscribing seeds up to 8 recent editions from the newsletter's public
  feed, and a poller materialises new ones.

### Infrastructure and CI

Images: `pgvector/pgvector:pg16` · `redis:7-alpine` · `typesense/typesense:27.1` ·
`minio/minio:latest` · `node:20-slim` · `python:3.12-slim` · `caddy:2-alpine`.

GitHub Actions: `actions/checkout@v7` · `pnpm/action-setup@v6` · `actions/setup-node@v6` ·
`actions/setup-python@v6` · `actions/cache@v6` · `actions/upload-artifact@v7` ·
`docker/setup-buildx-action@v3` · `docker/build-push-action@v6`.

Quality gates: `vitest` · `@playwright/test` · `@axe-core/playwright` · `@lhci/cli` (accessibility
≥ 0.98) · `eslint` 9 flat config · `prettier` · `husky` + `lint-staged`. Eleven required checks
protect `main` — see [Testing and CI](#testing-and-ci).

### Design references

`refs/` holds six open-source projects, read-only, consulted for UI and product patterns during the
Phase 4 interface work: **cal.com**, **dub**, **maybe**, **react-email**, **tremor**, and **ui**.

Nothing in `refs/` is imported, compiled, bundled, or shipped. It is excluded from the Docker build
context and never appears in a dependency graph.

### What the project deliberately doesn't use

Several obvious dependencies are absent on purpose, and each absence is load-bearing:

- **No `@anthropic-ai/sdk`.** The Anthropic provider is raw `fetch` against the Messages API, with
  hand-rolled SigV4 for the Bedrock surface. One vendor SDK (`@google/genai`) exists in the whole
  repo, fenced by ESLint and a test to a single directory.
- **No `web-push`.** VAPID JWTs are signed with `jose` and sends are payload-less tickles — the
  service worker fetches the content itself, so RFC 8291 encryption is skipped entirely.
- **No Postmark SDK.** A direct POST and one error class.
- **No XML parser.** Newsletter feeds are simple enough that a tolerant tag scanner beats a
  dependency.
- **No browser Sentry.** The web side registers a capture shim so the SDK stays out of the bundle.
- **No `@vercel/og` or `@resvg/resvg-js`.** Share preview images are hand-built SVG; crawlers accept
  it, and PNG rasterisation can land later without rewriting the builder.
- **No DuckDuckGo or Brave search.** Both were removed once the crawler-grown catalog replaced them;
  the only surviving DuckDuckGo use is its favicon service.
- **No `plaid`.** Named in the UI and the privacy policy, deliberately unbuilt.
- **No `stripe`.** Billing was removed for the beta — no SDK, no routes, no webhook, no config key.
  The plan-gating scaffold stays in the tree but `PLAN_ENFORCEMENT` always resolves to `false`.

### Licensing

Nevarro is licensed under the **GNU Affero General Public License v3.0 only**
([`LICENSE`](../LICENSE)). If you run a modified copy as a network service, AGPL §13 requires you
to offer its source to the people who use it — the app's footer and account menu link to
`SOURCE_REPO_URL` in `apps/web/src/lib/paywall.ts` for exactly that, so point it at your fork. The
Nevarro name and logo are not covered by the code licence; see [`TRADEMARKS.md`](../TRADEMARKS.md).
The newsletter catalog is third-party material; see
[`packages/catalog/DATA-NOTICE.md`](../packages/catalog/DATA-NOTICE.md).

Third-party code that ships to users, with licences read from the installed manifests:

| Licence                   | Packages                                                                                                                                                                                                                          |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **OFL-1.1**               | Inter, Source Serif 4, JetBrains Mono (the WOFF2 files in the bundle)                                                                                                                                                             |
| **MIT**                   | React, Fastify, BullMQ, `jose`, `argon2`, `tsx`, `nanoid`, `mailparser`, `pino`, `zod`, `framer-motion`, `lottie-web`, `recharts`, TanStack Query and Virtual, React Router, React Hook Form, Tailwind, Vite, Vitest, React Email |
| **ISC**                   | `lucide-react`, `canvas-confetti`                                                                                                                                                                                                 |
| **Apache-2.0**            | `@prisma/client`, `typesense`, `sharp`, `@google/genai`, `@mozilla/readability`, Playwright, TypeScript                                                                                                                           |
| **MPL-2.0 OR Apache-2.0** | `dompurify`                                                                                                                                                                                                                       |

---

## Docs

- [Deployment runbook (Railway)](DEPLOY.md)
- [Deployment readiness register — what is proven and what isn't](DEPLOYMENT-READINESS.md)
- [Go-live checklist](GO-LIVE.md)
- [How newsletters actually arrive](RECEIVING-NEWSLETTERS.md)
- [Account and address architecture](ACCOUNT-ARCHITECTURE.md)
- [Publisher requests and opt-out](PUBLISHER-REQUESTS.md)
- [Deploy state — what is live right now](DEPLOY-STATE.md)
- [Open items](OPEN-ITEMS.md)
- [AI activation — what an `ANTHROPIC_API_KEY` turns on](AI_ACTIVATION.md)
- [Search service (Python · FastAPI)](../services/search/README.md)
- [Typesense — index shape and operations](TYPESENSE.md)
- [Memory-leak audit notes](MEMORY_LEAKS.md)
- [Open follow-ups](../followups/README.md) — the source of truth for what is still outstanding
- [Phase 1 — Foundations](PHASE_1.md)
- [Phase 2 — Intelligence layer](PHASE_2.md)
- [Phase 3 — Reach and growth](PHASE_3.md)
- [Architecture overview](architecture/overview.md)
- [Architecture decision records](architecture/decisions/)
- [CLAUDE.md](../CLAUDE.md) — working rules for AI sessions and humans alike
- [Self-hosting](SELF-HOSTING.md)
- [Contributing](../CONTRIBUTING.md)
