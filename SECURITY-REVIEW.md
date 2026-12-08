# Security review — 2026-08-30

> **Public edition.** This is the repository's own security review, published with
> the source. Findings that were fixed are kept in full, with the attack and the
> fix, so contributors can see what each guard exists to prevent. Findings that
> were still open when the review was written are listed by title and severity
> only. Report new issues privately, as described in [SECURITY.md](SECURITY.md).

Pre-launch adversarial review of the whole repository, run on the assumption
that a hostile reader has the full source. Scope: secrets (including all git
history), authentication, authorization, untrusted publisher HTML, the public
inbound write path, data at rest and in transit, infrastructure and
dependencies.

Reviewed at `origin/main` = `a6789f0`. Fixes landed on `sec/pre-launch-hardening`.

**Updated 2026-12-08, for the open-source release.** F-7, F-8, F-10, F-13,
F-18, F-19, F-20, F-21, F-22, F-25, F-27, F-28, F-29, F-30b and F-30c were fixed
and are now published in full, each with the change and the tests that hold it.
F-8 is fixed in code and takes effect when an operator deploys signing keys. The
entries still marked open are deployment and repository settings rather than
code, and one product decision.

**Rules this pass ran under.** Fix what is unambiguously wrong and behaviourally
inert. Report — don't touch — anything that could take production down, might be
deliberate, is architectural, or touches payment or the inbound email path. No
secret was rotated. No production data was read or written. No test was weakened.

Findings are ranked by how much they actually matter, not by category. Each says
what an attacker does, not what could theoretically happen.

---

## Severity, defined

Rather than assume a shared scale:

- **Critical** — an unauthenticated internet attacker gets code execution, or
  any user reads another user's private content at will.
- **High** — an authenticated user crosses a tenant boundary, or an
  unauthenticated attacker reaches a memory-unsafe code path or a live
  credential.
- **Medium** — information disclosure that is real but bounded (metadata,
  tracking, one user's identifiers rather than their content).
- **Low** — a broken invariant with no current path to exploitation; a latent
  bug that becomes a real one after a plausible future change.

---

## F-1 · Cross-tenant read of personalized editions — HIGH — **fixed 2026-08-30**

**Where.** `apps/api/prisma/schema.prisma` (`NewsletterIssue`),
`apps/api/src/workers/email-ingestion-worker.js:174-180`,
`apps/api/src/services/issues-service.ts:357`.

**What.** `NewsletterIssue` has no user column. Authorization for an edition is
"do you have a `Subscription` to its sender" — enforced consistently in
`getIssueDetail`, `getIssueBody` and `recordIssueEvent`, all of which 404 for
non-subscribers. That rule is correct for the master-ingest model, where one
edition is genuinely the same publisher content for everyone.

It is not correct for the **per-source alias path**. When a user signs up to a
publisher with their own `u-XXXX+slug@in.nevarroapp.com` address, the publisher
mails a copy addressed to _them_. `processAliasedDelivery` stores it with
`{ senderId: sender.id }` and no user scoping, so it becomes a global row for
that sender. `listIssues` then selects `senderId IN (your subscribed senders)`
with no per-user clause.

**What an attacker actually does.** Nothing clever. Alice and Bob both subscribe
to the same publication through Nevarro. Alice's personalized edition appears in
Bob's inbox list, and `GET /issues/:id/body` returns it to him. No ID guessing,
no privilege escalation — he just scrolls. What he reads is whatever the
publisher personalized in: Alice's name, the "you're receiving this at
alice@…" footer that most ESPs inject, her referral code, and her unique
`List-Unsubscribe` / manage-preferences link. That last one is not just
disclosure — for many ESPs, possession of that link is authority to change
Alice's subscription with the publisher.

Personalized editions have distinct `contentHash` values, so they do not
dedupe; both copies persist and both are visible to both readers.

**How it was fixed.** The broad option from this entry: `deliveredToUserId` on
`NewsletterIssue`, NULL for master-ingest and feed-seeded rows, set by
`processAliasedDelivery` for the alias path. Enforced through one exported
predicate, `readableEditionWhere(userId)` in `services/issues-service.ts`, spread
**into the `where`** of every query that returns an edition, its body or its
metadata — `listIssues`, `getIssueDetail`, `getIssueBody`, `recordIssueEvent`,
`loadIssueStates`, `buildIssueListItems`, and the taste model's candidate set.

Three things this entry did not anticipate, found while fixing it:

- **Fan-out needed changing too, not just reads.** `unsubscribeUserFromSource`
  releases the ingest alias, so a straggler edition arriving afterwards no longer
  matches Tier 0 and falls through to master-mode fan-out — which would have
  _pushed_ one reader's personalized copy to the sender's whole audience.
  `fanOutNewEdition` now notifies only the recipient when an edition has one.
- **Search had to be closed at the index, not the query.** `deriveOwnerUserId`
  now returns `deliveredToUserId`, and `discoverable` is false for a personalized
  copy — so it is scoped by the `owner_user_id` filter that already existed for
  web clips rather than needing a new mechanism.
- **Sharing.** `createShare` mints a token that renders the full body
  unauthenticated; it now refuses an edition the sharer does not own.

The migration is additive and nullable, so no existing row changed behaviour on
deploy. Historical alias deliveries are backfilled by
`scripts/backfill-delivered-to.ts` rather than SQL in the migration —
`content_hash` is `sha256(subject + fromEmail + date.toISOString())` computed in
Node, and reproducing JS's ISO-8601 formatting in Postgres is the kind of clever
join that matches zero rows and reports success.

Regression coverage: `tests/sealed-box-isolation.test.js`. Verified to bite —
neutralizing `readableEditionWhere` turns 5 of its 10 tests red.

---

## F-2 · Demo seed account had no production guard — HIGH — **fixed**

**Where.** `apps/api/prisma/seed-demo.ts:487`.

**What.** The script created `demo@flimsi.app` with
`SEED_DEMO_PASSWORD ?? 'demo-password-1234'` — a password printed by
`scripts/dev-start.sh:55` and committed to this repository. Nothing inspected
`NODE_ENV` or where `DATABASE_URL` pointed. `pnpm db:seed:demo` in a shell that
happened to carry the production URL would create a fully-populated account
whose password is public knowledge.

**What an attacker actually does.** Reads this repo, goes to the login page,
types `demo@flimsi.app` / `demo-password-1234`. Whether that works depends
entirely on whether the seed was ever pointed at production.

**Fixed.** New `apps/api/src/utils/dev-only-guard.ts`, called before the seed
touches env or opens a connection. Two independent checks, because either alone
has a hole: `NODE_ENV === 'production'` is refused, and `DATABASE_URL` must
resolve to a recognisably local host. An unparseable URL is refused, not
allowed — "I couldn't tell" has to mean "no" or the guard is decorative.
Explicit escape hatch: `ALLOW_REMOTE_DEMO_SEED=1`. 8 tests in
`apps/api/tests/dev-only-guard.test.ts`.

**Still open, and only the maintainer can close it:** does `demo@flimsi.app` exist in
the production database _today_? The guard prevents the next occurrence; it
cannot undo a previous one.

```sql
SELECT id, email, created_at FROM users WHERE email = 'demo@flimsi.app';
```

If that returns a row, it is a live account with a published password. Delete
or rotate it before launch.

**Not the risk here:** the `VITE_DEV_NO_AUTH` auto-login in
`packages/hooks/src/use-auth.tsx`. It is an uncommitted working-tree change, so
it is in no build, and it is additionally gated on `import.meta.env.DEV === true`,
which `vite build` sets false. It cannot reach production. Left untouched. The
exposure was always the account it logs into, not the bypass.

---

## F-3 · `sharp` reachable from an unauthenticated route with attacker-chosen image bytes — HIGH — **fixed**

**Where.** `apps/api/src/routes/logo.ts:325` →
`apps/api/src/services/logo-normalize.ts:197`; `sharp@0.34.5`.

**What.** `sharp` <0.35.0 carries known inherited libvips CVEs. `GET /logo` is
unauthenticated (it sits in the rate-limiter's `ASSET_ROUTES` tier), takes an
arbitrary `?domain=`, fetches an icon, and decodes it with libvips.

The route's own SSRF reasoning is sound — it only ever fetches from two fixed
hosts (`google.com/s2/favicons`, `icons.duckduckgo.com`) plus an allowlisted
Substack CDN, and the comment explaining why is correct. But **fixed host is not
the same as trusted bytes**. Those services relay the target site's own icon.

**What an attacker actually does.** Registers a domain, serves a malicious ICO
crafted for a libvips CVE, and calls
`GET https://api.nevarroapp.com/logo?domain=their-domain.example`. DuckDuckGo's
`ip3/<host>.ico` is substantially a pass-through, so their bytes reach libvips
inside the API container. Unauthenticated, from anywhere, at 300 req/min.

**Fixed.** `sharp` `^0.34.5` → `^0.35.4` in both `package.json` and
`apps/api/package.json`; resolved 0.35.4. All 34 logo tests pass unchanged
(`logo-normalize.test.js`, `logo.test.js`). This is the one dependency in the
tree that met the bar of "known exploit **and** a clean upgrade path **and**
actually reachable".

---

## F-4 · Live credential shipped to Sentry in the error context — MEDIUM — **fixed**

**Where.** `apps/api/src/plugins/error-handler.ts:31`.

**What.** `captureError(error, { … url: request.url })` used the raw URL. The SES
inbound adapter authenticates on `?token=<SES_INBOUND_SECRET>`
(`inbound-adapters.ts:235-246`). `logger.ts` grew a `scrubUrl` specifically to
keep that secret out of logs — but it lives in the pino `req` serializer, and
this path never goes through it.

**What an attacker actually does.** Nothing directly; this is a disclosure to a
third party, not an exploit. The inbound shared secret is written into Sentry on
every 5xx during an SES delivery, where it sits in a vendor's store readable by
anyone with Sentry access.

**Why it's medium and not low:** it is a credential that authenticates a public
write endpoint, and 5xx during inbound delivery is not a rare event.

**Fixed.** Wrapped in `scrubUrl`. Regression test in
`apps/api/tests/error-handler-scrub.test.ts` asserts the secret is absent, the
`[REDACTED]` marker is present, the useful fields survive, and 4xx still isn't
reported at all. Currently latent — `captureError` no-ops without `SENTRY_DSN` —
which is the argument for closing it _before_ the DSN is set, not after.

---

## F-5 · Share view leaked recipient IP through three non-`<img>` load vectors — MEDIUM — **fixed**

**Where.** `apps/api/src/services/share-html.ts`.

**What.** `sanitizeShareHtml` rewrote `<img src>` through the image proxy and
stripped `srcset` — on `<img>` only. DOMPurify's `html` profile (verified
against the installed `dompurify@3.4.9`) also permits `background`, `poster`,
and the `picture`/`source`/`video` elements. None were touched.

On `/s/:token` the body renders in `IssueBody`'s `srcdoc` iframe, which inherits
the Caddy CSP — `frame-ancestors 'none'` only, no `img-src`.

**What an attacker actually does.** A publisher puts
`<td background="https://their-tracker/px.gif">` in an edition — which is not
exotic, it is how HTML email has done backgrounds for twenty years. Anyone who
opens a _shared_ link to that edition, including people with no Nevarro account,
fetches it directly: their IP, user-agent and the exact moment they opened it,
delivered to the publisher. That is precisely the disclosure the image proxy was
built to prevent, walking around it.

**Fixed.** `<source>` elements and `background` / `poster` attributes are now
stripped. `<picture>` degrades correctly — its `<img>` fallback survives and is
still proxied. Also added `style`-attribute stripping (the
`background-image:url(…)` beacon): `content-sanitizer.js` already removes it at
ingestion for both email bodies and web clips, so this changes nothing on real
data — it is there so the share path stops silently depending on an upstream
guarantee. 6 new cases.

---

## F-6 · `javascript:` filter in the share sanitizer was trivially bypassable — LOW — **fixed**

**Where.** `apps/api/src/services/share-html.ts:38` (before the fix).

**What.** The rule matched only `href="javascript:…"` — quoted, with the scheme
flush against the opening quote. Every other spelling a browser accepts walked
past it: unquoted, leading whitespace, `&#106;avascript:`, `&#x6a;…`,
`java<TAB>script:`, `javascript&colon;`, and any other scheme entirely
(`vbscript:`, `data:text/html`).

**Honest severity: this was not exploitable, and I checked rather than assumed.**
I traced every consumer of `sanitizeShareHtml`: its output reaches only
`share.ts:169` → `ShareView.tsx:101` → `IssueBody`, which renders into an iframe
with `sandbox="allow-popups allow-popups-to-escape-sandbox"` — no `allow-scripts`,
no `allow-same-origin`. A sandboxed frame without `allow-scripts` blocks
`javascript:` navigation outright. `buildSharePreviewHtml` never embeds the body
(subject and sender only, both XML-escaped).

So: a broken contract in a defence-in-depth layer, not a live XSS. Fixed anyway,
because a denylist of one spelling of one scheme was never going to hold and the
next person to read this file would reasonably assume it did.

**Fixed.** Replaced with a scheme **allowlist** (`http`, `https`, `mailto`) over
a normalised value — entities decoded, control characters and whitespace
stripped, relative URLs correctly identified. 15 new cases: 9 bypass variants,
6 legitimate-URL cases proving the rule doesn't over-block.

---

## F-7 · Share links cannot be revoked — MEDIUM — **fixed 2026-12-08**

**Where.** `apps/api/prisma/schema.prisma` (`Share`), `apps/api/src/routes/share.ts`.

**What.** `Share` has `expiresAt` but no revocation column, and the route set is
`POST /shares`, `POST /shares/:token/email`, `POST /shares/:token/send` — there
is no `DELETE`.

Tokens are 18 random bytes (144 bits, `share-service.ts:6`), so **guessing is
not the risk** and I want to be clear about that: possession is. Share an
edition to the wrong address and there is no way to pull it back before expiry.

**Why not fixed.** Adding revocation is a feature — schema column, endpoint,
client affordance — not a defect fix.

**Fixed 2026-12-08, in two parts.**

_The link._ `Share.revokedAt` (nullable, so the row records _when_; revoked rows
are kept so a token can never be reissued), `DELETE /shares/:token` (owner-scoped
in the lookup, an unknown and a foreign token answer the same 404, idempotent),
and **Settings → Shared links**, which lists every share including dead ones.
Every read path consults it: the reader, `og.svg`, `preview`, the image proxy,
and both re-send routes answer **410**. `tests/share-revocation.test.ts` drives
each path, because three of the five lookups did not check the column when it
was first added.

_The copies._ A share sent to another Nevarro reader (`/shares/:token/send`)
writes a copy straight into their inbox, and that copy was not tied to the link —
so revoking pulled the URL back and left the edition in the wrong person's inbox.
Copies now carry `viaShareId` (backfilled for existing rows from the sharer and
the edition's storage key), revoking deletes them, and the response reports
`retractedCopies` so the sharer is told. Revoke marks before it sweeps and a send
re-checks after it writes, so a send racing a revoke cannot leave a copy behind;
the race is driven in the test. A share whose sharer deletes their account sets
the link to null rather than cascading — that is not a revocation. An _emailed_
copy cannot be recalled; its link stops working.

---

## F-8 · The search service holds the session-signing key — MEDIUM — **fixed 2026-12-08**

**Where.** `services/search/app/auth.py`, `services/search/app/config.py:23`.

**What.** The Python service verifies Nevarro sessions with the same symmetric
`JWT_SECRET` the Node API signs them with. Verification is all it needs; symmetric
crypto also gives it the ability to _mint_ a valid session for any user. A
compromise of the search service is therefore full account takeover across the
whole product, not just a search outage.

To be fair to the current design: the service does authenticate properly, CORS
is scoped to `web_origin`, and it refuses to boot on the `.env.example`
placeholder. This is about blast radius, not a missing check.

**Why not fixed.** Asymmetric signing (API signs with a private key, search
verifies with the public key) is an architectural change across two services and
a two-sided credential rollout.

**Fixed 2026-12-08 in code; it takes effect when the keys are deployed.**

`utils/tokens.ts` signs **ES256** when `JWT_SIGNING_KEY` (a P-256 private key) is
set, and the search service verifies with **`JWT_PUBLIC_KEY`**, which can verify a
session and cannot mint one. The verifier takes the key from the token's `alg`
only out of an allowlist the configuration decides, so the HS256-keyed-with-the-
public-key forgery and unsigned tokens are refused (both are tested on each side,
and a Node-signed token was verified by the Python service with the public key
alone). HS256 is still _accepted_ during the rollout so nobody is signed out, and
is retired with `JWT_ACCEPT_HS256=false`. A key that will not parse, or retiring
HS256 with no key, refuses to boot rather than failing every login.
`pnpm --filter @nevarro/api jwt-keygen` prints a pair; the three-step migration
is in [docs/SELF-HOSTING.md](docs/SELF-HOSTING.md) → "Session signing keys".
Without a key, behaviour is exactly as before.

---

## F-9 · Ask's discovery retrieval is globally scoped — **corrected to MEDIUM, fixed 2026-08-30**

**Where.** `apps/api/src/services/ask/retrieval.ts:328` (`discoverFallback`).

**What.** Queries all `kind: 'NEWSLETTER'` issues with no sender filter and
returns subject + snippet. Every other retrieval path is subscription-scoped
(`retrieval.ts:148-190`), and full bodies always require a subscription.

This is the deliberate "discover newsletters you don't subscribe to" feature: it
excludes `*.flimsi.local` synthetic senders (so no web clips or welcome issues)
and dedupes to one edition per sender.

**Correction, 2026-08-30.** The original assessment — "returns subject + snippet",
"full bodies always require a subscription" — is true of `discoverFallback`
(`retrieval.ts:328`), the Postgres path cited above. It is **not** true of the
Typesense path, which is what runs whenever `TYPESENSE_HOST` and
`TYPESENSE_API_KEY` are set, i.e. in production:

- `retrieval.ts:82` — `include_fields` requests `body`
- `retrieval.ts:119` — `hitToSource` returns `hit.body || hit.snippet || hit.subject`
- `services/ask/service.ts:76` — `buildSourcesBlock` pastes that `content`
  verbatim into the prompt, and the system prompt permits quoting

So discover mode grounded the model on up to 6 × 12,000 chars of full body text
from publications the reader does not subscribe to. Not only snippets, and not
contingent on F-1 — it applied to every carried edition too.

**Fixed:** `hitToSource` now passes snippet-only for `kind: 'newsletter'` (the
discover tier), keeping the body for `library`/`this_issue`, which are
subscription-scoped. This is the line `stack-review/corpus.ts:174-177` already
drew for the identical two-tier problem: _"the catalog tier must never republish
the full body of a newsletter the reader doesn't subscribe to."_ Ask was the
outlier. `discoverFallback` additionally excludes personalized copies in the
query rather than relying on the post-fetch synthetic-sender filter.

---

## F-10 · Same remote-load gap in the ingestion sanitizer — LOW — **fixed 2026-12-08**

**Where.** `apps/api/src/services/email/content-sanitizer.js:124-131`.

**What.** The ingestion sanitizer rewrites `<img src>` through the proxy and
strips `srcset` on `<img>`, and — like F-5 — misses `background`, `poster` and
`<source>`.

**Currently masked on both read paths**, which is why it is low rather than
medium: the web reader's client-side DOMPurify allowlist
(`apps/web/src/lib/reader/sanitize.ts`) excludes those tags and attributes, and
the mobile WebView is covered by `img-src 'self' data:` in the CSP on
`GET /issues/:id/body`. It is latent, not live. It becomes live the moment a
third read path appears without one of those two protections.

Not fixed because it is the inbound email path, which was out of scope. The
one-line equivalent of the F-5 fix applies.

**Fixed 2026-12-08 — and the gap was wider than recorded.** Probing the
ingestion sanitizer found `<video src>`, `<audio src>` and `<track src>` passing
through as well as `background`, `poster` and `<source>`. All six are now removed
at ingestion (`FORBID_TAGS` / `FORBID_ATTR`; `<picture>` stays, since once its
`<source>` is gone it is an inert wrapper around an `<img>` that _is_ proxied).
The share sanitizer, patched for three of these under F-5, now also strips the
media elements, so it does not depend on the ingestion pass.
`tests/content-sanitizer.test.js`, `tests/services/share.test.ts` and the pinned
config in `tests/sanitizer-invariants.test.js` cover each vector; reverting the
change fails 14 cases.

---

## F-13 · PostHog captures share tokens and newsletter metadata — MEDIUM — **fixed 2026-12-08**

**Where.** `apps/web/index.html:57-62` (PostHog snippet, added in #419 the
morning of this review).

**Correcting myself:** an earlier pass of this review reported that no analytics
SDK existed. That was wrong. I searched `apps/*/src` and `packages/*/src` and
never opened `apps/web/index.html`. The snippet is in the HTML shell, so a
source-tree grep misses it entirely — worth remembering, because it is exactly
where third-party tags live.

**What.** `posthog.init` runs with `defaults: '2026-05-30'`, which means
autocapture and automatic pageview capture are on. `person_profiles:
'identified_only'` is set, which is the right choice and avoids profiling
anonymous visitors. The project API key is a public write-only client key — it
is **not** a secret and belongs in the HTML, exactly as the comment says. No
issue there.

Two real problems, one now closed:

**1. Share tokens were leaving in `$current_url` — fixed.** `/s/:token` is a
public reading URL whose token _is_ the credential: possession is permission to
read that edition (F-7 notes there is no revocation). PostHog captures
`$current_url` on every pageview, so every time a share recipient opened a link,
the token went to PostHog. Anyone with PostHog access — staff, an integration, a
future breach of that vendor — could then open every edition ever shared. Same
defect class as F-4, so it gets the same treatment: a `sanitize_properties` hook
now redacts the token segment from `/s/`, `/stack/` and `/shares/` URLs across
every URL-shaped property. Ordinary routes are untouched, so the analytics stay
useful; verified against a table of URL shapes. Added outside the verbatim
snippet fence so the pasted bootstrap stays byte-identical and diffable.

**2. Autocapture sends newsletter metadata — NOT fixed, your call.** Autocapture
records `$el_text` for clicked elements. On the inbox, clicking an issue row
sends that row's text — **subject line and sender name of a private
newsletter** — to PostHog. Input _values_ are masked by default, so passwords
and typed email addresses are not captured; this is metadata, not bodies. The
`sanitize_properties` hook above also strips tokens from `$el_text`, but it does
not and should not strip subject lines — that would be me quietly deciding what
your analytics are worth. Options, cheapest first: set
`autocapture: { css_selector_allowlist: [...] }` to opt specific elements in,
add `ph-no-capture` to the inbox row and reader components, or turn autocapture
off and capture named events deliberately. All three are product decisions.

**3. Session replay cannot be assessed from this repository — check the
dashboard.** Session recording is enabled by a **project setting on PostHog's
side**, not in this code, so nothing in the repo can tell you whether it is on.
If it is, the reading surface is being recorded, and PostHog's default masking
covers form inputs — not article text. That would mean **full newsletter bodies
in a third-party recording**, which is a materially different privacy posture
from what the app promises. Worth thirty seconds in the PostHog project settings
before launch.

Also note the snippet's own comment is correct that the current CSP does not
block PostHog. The Report-Only policy added in this pass sets `script-src 'self'`
and `connect-src 'self' https:` — so `us-assets.i.posthog.com` **will** show up
as a violation report. That is the header doing its job, not a bug; allowlist
both PostHog hosts when promoting it to enforcing.

**Fixed 2026-12-08.** Analytics are now opt-in per deployment: the snippet
and its project key left `index.html`, and `src/lib/analytics.ts` loads PostHog
only when the build sets `VITE_POSTHOG_KEY`. On a deployment that does:

- `mask_all_text` and `mask_all_element_attributes` are on, so a click is
  recorded and what the element _says_ is not — no subject lines or sender names;
- `sanitize_properties` additionally drops `title`, `$el_text` and
  `$elements_chain` (the reader sets the tab title to the edition's subject, so
  every pageview carried it) and keeps the share-token redaction;
- session replay, if switched on in the project, masks all text and inputs.

Clicks, pageviews and paths still flow. Checking the project's replay setting
is still worth doing; it no longer decides whether article text leaves.

---

## F-14 · `POST /shares/:token/send` was unrate-limited — MEDIUM — **fixed 2026-08-30**

**Where.** `apps/api/src/routes/share.ts`.

**What.** The endpoint writes a `SHARED` edition row directly into another
account's inbox. `MAX_SHARES_PER_USER_PER_DAY` bounds _creating_ a share, not
sending one, and the dedupe only blocks the same edition to the same person — so
one token could be fanned to unlimited addresses, each landing a row with
sharer-influenced subject, snippet and free-text note in a stranger's inbox. The
recipient never consented and could not pre-empt it.

Not a content leak — `share-direct` creates a per-recipient synthetic sender, so
the recipient gains that one edition and nothing else from the publisher. But
under a literal reading of the sealed-box invariant it is the one path by which
B _receives_ content from a sender B never subscribed to.

**Fixed.** A send-side fixed-window limiter, 30/hour, keyed on the sending user
rather than the IP — this is an authenticated action and the thing worth bounding
is how many inboxes one account can write into.

---

## F-15 · The auth-tier test had no admin tier — MEDIUM — **fixed 2026-08-30**

**Where.** `apps/api/tests/route-auth-tiers.test.ts`.

**What.** The sweep distinguishes exactly two outcomes: 401 to an anonymous
probe, or classified-public. An `/admin/*` route that calls `requireUser()` but
forgets `requireAdmin` answers 401 anonymously, lands in the "authenticated"
bucket, and passes — while being readable by every logged-in user.

`requireAdmin` is copy-pasted byte-identically into all five admin modules with
no shared helper, so a sixth gets written by copying a fifth and the one line
that matters is the easiest to drop. There was also no non-admin-403 test for
`/admin/editorial` or `/admin/inbound` — the newest route and the one that
returns content metadata.

**Fixed.** The test now enumerates every `/admin/*` route from the route
inventory, probes each with a real logged-in non-admin session, and requires 403.
It asserts the route list is non-empty so it cannot pass vacuously. All routes
pass today; this is a guard against drift, not a repair.

---

# Sweep — 2026-09-04 (sender binding, scoped for the first hundred strangers)

Second adversarial pass, run at `origin/main` = `bbdfdf14`, four days and **100
commits** after the 30 August review. Scope was set by what is new and what is
externally reachable: the sender binding (#478, #479, #481, #482, #484), the
confirmation reader, multi-user isolation, the solver, and the stranger-facing
basics. Findings continue the existing numbering.

Same rules of engagement as the first pass. One addition, because it is what
this sweep was asked for: **every claim below is backed by an attempted attack
that was executed, with its result recorded.** Where something is reasoned but
not yet executed, it says so in the entry.

---

# Sweep #2 — 2026-09-04 (second pass, method audit)

The first pass was re-run on request. `origin/main` had moved **one commit**
(`149f2d73`, a script and two docs files), so this is not a delta audit: what
follows is what sweep 1's _method_ could not see.

It is built on sweep 1's own worst moment. Its highest-severity finding (F-23)
was found by a parallel agent asking the **inverted** question — not "which call
sites apply the guard" (I counted 16) but "which queries omit it". Sweep 2
applies that inversion to every must-be-everywhere rule in the repo. F-24 is
what it turned up first.

---

## F-24 · Single-reader editions carried no owner, and subscribe hands out the only key — HIGH — **fixed 2026-09-04**

**Where.** `apps/api/src/services/clips-service.ts`,
`apps/api/src/services/share-direct.ts`,
`apps/api/src/services/onboarding-service.ts` — the three writers. Reachable
through `apps/api/src/routes/subscriptions.ts` (`POST /subscriptions/subscribe`).

**What.** Three chained facts. Sweep 1 saw two of them separately, in different
sections, and never joined them.

1. **The three writers left `deliveredToUserId` unset.** A web clip, an edition
   shared directly into an inbox, and the seeded welcome issue each belong to
   exactly one reader — but all three created the row with `senderId` and
   `kind` and nothing else. `readableEditionWhere` reads NULL as "carried for
   everyone", so the predicate that closed F-1 **admitted every one of them to
   every user**.
2. **Isolation therefore rested on one thing only** — that no one else held a
   `Subscription` to the per-user synthetic sender
   (`web-clips+<uid>@…`, `shared+<uid>@…`, `team+<uid>@…`).
3. **`POST /subscriptions/subscribe` issues exactly that subscription.** It
   takes a caller-supplied `senderId`, resolves it with a bare `findUnique` and
   binds to it — the comment says "Bind to THIS sender". `isSyntheticSender`
   exists in precisely **one** file repo-wide (`services/typesense/document.ts`)
   and this is not that path.

**What an attacker actually does.** Registers, posts one request with the
victim's synthetic sender id, and reads their inbox. Executed with two real
accounts against the shipped code — the victim's private clip came back in the
attacker's own `GET /issues`, subject, snippet and all:

```
{"items":[{"subject":"Alice private clip","snippet":"CLIP-SECRET-ALICE",…
  "sender":{"fromEmail":"web-clips+<alice-id>@web-clips.flimsi.local"}}]}
```

Same for a directly-shared edition and the welcome issue. Three isolation
assertions red before the fix, green after, with an ordinary-publication
control that stays green throughout so this is not a refuse-everything result.

**Severity, honestly.** HIGH on this file's own scale — "an authenticated user
crosses a tenant boundary". Not Critical, because it is not "at will": the
sender id is a cuid, and **I could not demonstrate a disclosure path**. I
looked — `GET /stack/:token` is public and stack items do carry `senderId`, but
a victim would have to publish their own synthetic sender for that to matter.
The **subscribe-by-domain** arm was tested and is **refused**, which would have
needed no secret at all.

That caveat is about exploitation cost, not correctness: the guarantee was
"nobody knows the id" rather than "the check refuses", and one leaked id in any
future response turns it live with no other change.

**Fixed** at the data model, the way F-1 was, rather than at the route: all
three writers now record their owner, so the predicate already running on every
read path does the work. `tests/sealed-box-synthetic-sender.test.js` pins both
halves — the read side, and the writers themselves, so the fixture cannot drift
into agreeing with itself. Each writer bite-checked: removing its line reddens
exactly one test.

**Deliberately NOT fixed at the route, and the reason matters.** A refusal of
synthetic senders on subscribe is worth adding as defence in depth, but it must
not be a blanket `.flimsi.local` ban: **`discovered.flimsi.local` is a
legitimate subscribe target** (it is the synthetic discovery sender every
catalog publication binds to), and a broad rule would break real subscriptions.
Recommended shape: refuse only the _per-user_ synthetic domains, by explicit
list.

**Two process notes, because both cost time and both are the point of this
document.**

- The first bite-check attempt **destroyed the fix**. The mutations were
  no-ops, and the script's `git checkout -- <file>` restore path then reverted
  the uncommitted work it was supposed to protect. Commit before mutating; a
  restore is only safe when there is something to restore to.
- The welcome and web-clip writer assertions were first written through their
  HTTP routes, which need a storage signer the shared test server does not
  provide. The welcome one wrapped its assertion in `if (welcome)` and so
  **passed while asserting nothing**. It was caught only because the bite-check
  that removed its writer line reddened a _different_ test — the mismatch
  between "which guard I broke" and "which test complained" is the signal.

---

## F-30 · The stranger-facing account surface — three findings, driven — MEDIUM / MEDIUM / LOW — **30b and 30c fixed 2026-12-08; 30a open**

Sweep 1 reported these second-hand from an agent and never checked them. All
three are now confirmed first-hand, and the auth surface is otherwise measured
rather than read.

### 30a · Withheld until fixed — MEDIUM — **open**

> **Details withheld from the public repository.** This finding was open when the
> review was written. Its exploit details stay out of the public tree until it is
> fixed and verified; the full write-up is kept privately. To report a related
> issue, follow [SECURITY.md](SECURITY.md).

### 30b · Logout does not revoke anything — MEDIUM — **fixed 2026-12-08**

`routes/auth.ts:272` calls `clearCookie` and returns 204. Nothing server-side.

The revocation machinery **exists and works** — `User.tokensValidAfter`,
enforced in `plugins/auth.ts:46` — but it is written in exactly **one** place,
`password-reset-service.ts:123`. So after a logout:

- the session JWT stays valid for `JWT_EXPIRES_IN` (**7 days** by default, and
  longer with `rememberMe`);
- the **90-day bearer token** minted by `POST /auth/extension` stays valid with
  no revocation path at all.

Checked and **clean**: there is no in-app password-change route, so the "changing
your password leaves old sessions alive" variant does not exist here — reset is
the only credential mutation and it bumps the watermark correctly. Stated so the
finding is not read as broader than it is.

**Why not fixed.** Bumping `tokensValidAfter` on logout would sign the user out
of _every_ device, which is a different product than "log out". The real fix is
either a token denylist or short-lived access tokens with refresh — both
architectural. The cheap intermediate is a deliberate **"log out everywhere"**
affordance that bumps the watermark, plus a revocation path for extension
tokens, which today have none.

**Fixed 2026-12-08.** Settings → Danger Zone now has two rows: **Sign out**
(this device) and an armed **Sign out everywhere** (`POST /auth/logout-everywhere`),
which moves `tokensValidAfter` forward and revokes every session and extension
token issued so far. The old row carried the "everywhere" label while clearing
only the cookie. Extension tokens carry a `kind` claim and their own watermark
(`extensionTokensValidAfter`): **Connections → Browser extension → Disconnect**
revokes every install without signing the web or mobile app out, and an
extension token can no longer mint its own successor, which would have let a
copied bearer renew itself indefinitely. `tests/token-kind-revocation.test.ts`
(no database) and `tests/session-revocation.test.ts`.

### 30c · The admin seed has no production guard — LOW — **fixed**

`prisma/seed.ts:33` creates a user with `isAdmin: true`. `seed-demo.ts` gained
`assertDevOnlyDatabase` under F-2; **the admin seed did not**, so it will mint
an administrator against whatever `DATABASE_URL` is loaded.

Lower than F-2 because no credential is published — both `SEED_ADMIN_EMAIL` and
`SEED_ADMIN_PASSWORD` are required from the environment and the script throws
without them. The exposure is a misdirected `pnpm db:seed`, not a public login.

**The fix is one call to a utility that already exists** and is behaviourally
inert outside a production database. It is not in this pass's PRs only because
it lands in `prisma/`, which none of the four fix branches touch; it is the
cheapest item on this whole list.

**Fixed.** `prisma/seed.ts` calls `assertDevOnlyDatabase()` before it reads
the environment or opens a connection, the same guard F-2 gave the demo seed.

### Measured while here, and clean

- **Login timing.** Median over five runs after warm-up: **33.4 ms** for a known
  address, **44.5 ms** for an unknown — ratio **1.33x**, with the _unknown_
  branch the slower one, since `burnPasswordVerification` pays the full argon2
  cost there. Nothing like the ~300 ms send-latency oracle that forgot-password
  was deliberately built to avoid. Asserted as a ratio with a generous bound
  rather than a millisecond budget, because a wall-clock assertion on a
  contended machine is a flake generator and a flaky security test gets deleted.
- **Forgot-password** answers identically for known and unknown addresses.

---

## F-29 · The per-account login ceiling can be evicted away — MEDIUM — **fixed 2026-12-08**

**Where.** `apps/api/src/utils/fixed-window.ts`; the login and forgot-password
limiters in `apps/api/src/routes/auth.ts`, which key on **both** `ip:` and
`email:`.

**First, what held.** The limiters were driven, not read, and the ceilings are
exact — first refusal lands on `limit + 1` for every one of them:

```
login            limit= 10  first refusal at #11  OK
register         limit= 20  first refusal at #21  OK
forgot-password  limit=  5  first refusal at #6   OK
reset-password   limit= 10  first refusal at #11  OK
waitlist         limit= 20  first refusal at #21  OK
share send       limit= 30  first refusal at #31  OK
```

100 distinct callers each get their own budget (0 denied, 100 keys tracked), and
one caller sending 1000 requests against the 600/min global tier is allowed 600
and refused 400. The map is bounded as documented: spraying 10,500 keys leaves
exactly 10,000 tracked.

**The finding.** Eviction is LRU, and evicting a key **resets its window**:

```
victim blocked before spray: true
victim blocked after  spray: false
>> EVICTION RESETS THE VICTIM WINDOW — the ceiling is bypassable by spraying
```

So the per-account protection on login is not a ceiling but a cache entry. An
attacker who fills the limiter with 10,000 fresh `email:` keys pushes
`email:victim@example.com` out of the map, and the victim's failed-login count
starts again from zero.

**The cost, measured — and it is what makes this MEDIUM rather than HIGH.** The
same limiter rate-limits the spray. From a single address the login limiter
allows 10 requests per window, so evicting 10,000 keys needs ~1,000 windows —
about **17 hours** from one IP. That is not an attack.

It becomes one with a modest address pool, because the `ip:` dimension is what
throttles the spray and an attacker with many sources is not throttled by it:
~10 minutes from 100 addresses, and the code's own docstring names the case
("an IPv6 allocation supplies more distinct keys than we could ever hold").
Note the asymmetry — an attacker with many IPs does not need eviction to beat
the _IP_ ceiling, they already have many buckets. What eviction buys them is the
**per-email** ceiling, which is precisely the control standing between a
credential-stuffing list and one named account.

**Recommendation.** Do not let eviction hand back budget. Two cheap shapes,
either sufficient: keep a small, separately-bounded map for keys that are
**currently over the limit** (an over-limit key is the one that must not be
forgotten, and there are far fewer of them than tracked keys); or give the
durable half the treatment the file already recommends for slow-drip abuse — a
per-account failed-login counter in Postgres, which is where
`ASK_DAILY_MESSAGE_LIMIT` already lives. Not applied here: changing eviction
policy on the hook that runs ahead of every route is a live-traffic change, and
the 30 August pass already had to repair this file once for exactly that reason.

**Operational note, not a defect: 100 strangers behind one address get 10
logins a minute between them.** Executed — of 100 distinct people sharing one
egress IP, 10 are allowed and 90 refused. That is the intended behaviour of an
IP-keyed limiter, but it is worth knowing before a launch aimed at a hundred
people who may well arrive from one office, campus or VPN. `trustProxy` is
pinned to one hop, so behind Cloudflare this would collapse further —
`followups/cloudflare-proxy-api-trustproxy.md` is the open item that already
tracks it.

**Fixed 2026-12-08.** A key that reaches its limit is also recorded in a
second, separately bounded map until its own window ends, and eviction from the
main map no longer hands its budget back. Displacing an entry there costs a full
budget per key rather than one request, and entries leave as their windows
expire. An evicted key that was _under_ its limit can still regain at most
`limit − 1` calls, which is the deliberate trade for a bounded map.
`tests/fixed-window.test.ts` sprays past the cap and asserts the victim stays
refused, is let back in exactly at its window's end, and that the new map is
bounded and swept.

---

## F-28 · The solver types the alias into the first email field on the page, not the publisher's — MEDIUM — **fixed 2026-12-08**

**Where.** `apps/api/src/services/signup/solve-form.ts` `chooseEmailField`,
`apps/api/src/services/signup/solve-form-browser.ts` `findSubmitControl`.

**What.** Field selection is **global across the page**, not scoped to the form
the solver is trying to complete. Candidates from every form are scored
together, and identical scores resolve by a stable **DOM-order** tiebreak. So
the winner is whichever well-formed email field appears **first in the
document** — which is not necessarily the publication's signup form.

**Executed against the shipped scorer.** Two fields of identical quality, in
different forms:

```
hostile first, publisher second
   score= 250  domIndex=1  form=0  name="email"  ph="Enter your email"
   score= 250  domIndex=5  form=1  name="email"  ph="Your email"
   => CHOSEN: domIndex=1 form=0
```

The earlier form wins. The alias and display name are then typed into it, and
`findSubmitControl` correctly scopes the click to **that** form — so the browser
posts wherever **its** `action` points.

**There is no origin check on the destination, and the destination is never
even observed.** `grep` for `origin`/`action` across the solver returns one
unrelated comment, and `FieldObservation` carries no form-action field at all.
The one-shot `assertPublicUrl` runs on the entry URL before launch; after that
Chromium navigates and submits freely.

**Two things this is NOT, both worth stating** because they bound it:

- **A hostile field cannot outscore a well-formed publisher field.** Stacking
  every available bonus — matching name _and_ id, placeholder, aria-label,
  label text, `required`, a nearby "Subscribe now" control — still reaches 250,
  the same as an ordinary `name="email"` field. Executed. The scoring is sound;
  DOM order is the entire lever.
- **Hidden decoys are rejected.** A `display:none` field is refused
  `honeypot:hidden-by-css`, so the hostile field has to be genuinely visible.

**What it actually costs.** Two shapes, and the common one is not an attack:

1. **Wrong-form binding.** A site-wide newsletter widget in a page header — very
   ordinary — sits earlier in the DOM than the publication's own signup form, so
   the alias goes to the site's general list instead of the one the reader
   chose. That is a correctness failure that will read as "the subscription
   didn't work", and it is invisible from the outcome the run records.
2. **Off-origin capture.** A third-party embed or injected block with a visible
   email form, earlier in the page, receives the alias and posts it to its own
   endpoint — a party other than the publisher the reader chose.

**Severity MEDIUM, deliberately not higher.** The alias is handed to publishers
by design, so a publisher learning it is not a leak; and with F-26 fixed, an
alias alone no longer lets anyone put content in the owner's inbox. What is left
is a routing credential reaching an unintended party, plus the correctness bug.

**Recommendation — not applied; the solver, the catalog and the subscribe worker
are out of scope for this pass and another session has PRs open there.** Prefer
a field inside the form that carries the page's _signup_ affordance rather than
the first in document order: rank by form, not by field, and break ties on the
submit control's text (`SUBSCRIBEISH` already exists) before falling back to DOM
position. Separately, observe the chosen form's `action` and refuse — or at
minimum record — a cross-origin destination; today it is neither checked nor
logged, so a wrong-form submission leaves no trace to find it by.

**Verified working while here, so the entry is not read as a general
indictment:** the honeypot rules bite, and `looksLikeInstruction` flags injected
shapes while leaving ordinary newsletter copy alone (its result being discarded
is F-25, not a detector fault).

**Fixed 2026-12-08.** The browser observer now reads each form's `action`
(from the attribute, because `<input name="action">` shadows `form.action`).
Score ties go to a form that posts to the page's own site — containment, not a
two-label fold — before document order decides. The chosen form's off-site host,
if any, is put on the result and the subscription's audit trail, so a wrong-form
submission is findable. Off-site is deliberately **not** refused: many publishers
post straight to their email platform. Covered in `tests/solver-rules.test.ts`
and in real Chromium in `tests/solver-browser.test.ts` (an off-site form earlier
in the page, and a lone off-site form); reverting either half fails a case.

---

## F-27 · The SSRF guard validates one address and connects to another — HIGH — **fixed 2026-12-08**

**Where.** `apps/api/src/utils/net-guard.js`, `fetchPublicUrl` /
`assertPublicUrl`. Six callers: `routes/proxy-image.js`, `routes/share.ts`,
`services/clips-service.ts`, `services/signup/http-session.ts`,
`services/unsubscribe/rfc8058.js`, `services/subscriptions/confirm-signup.ts`.

**What.** `assertPublicUrl` resolves the hostname and inspects the addresses.
The next line calls `doFetch(current.toString())` — which resolves the name
**again**, independently. Nothing carries the approved address from the check to
the socket, so a name that answers differently between the two lookups is
validated as public and connected to as private. The module's own docstring
claims otherwise:

> Blocks loopback / link-local / RFC 1918 / CGNAT targets at three layers:
> hostname shape, **DNS resolution (rebinding to internal IPs)**, and every
> redirect hop

Sweep 1 flagged this by reading and explicitly declined to claim it. Sweep 2
executed it.

**Executed, with a positive control.** A local HTTP server on `127.0.0.1`
stands in for an internal service; `localtest.me` is a real public DNS name that
resolves to `127.0.0.1`, standing in for an attacker's short-TTL record. The
stubbed `lookup` is the first (benign) answer; Node's own resolution inside
`fetch` is the second.

```
CONTROL  guard refuses the real resolution: PASS (forbidden host)
         hits so far: 0 (expect 0)

ATTACK   fetch completed, status 200
         body: INTERNAL-SERVICE-RESPONSE-BODY

RESULT   requests that reached 127.0.0.1: 1 ["/internal"]
```

The control is what makes this trustworthy: with no stub the guard's own lookup
sees `127.0.0.1` and refuses, and **zero** requests reach the server. So the
guard genuinely works when the two resolutions agree, and the single hit in the
attack run is the gap rather than a broken harness. (This matters more than
usual here: the sandbox resolves DNS selectively, and blocked DNS is exactly
what makes an SSRF guard look like it is working.)

**The sharpest caller is `POST /clips/by-url`.** It takes a **caller-supplied**
URL, and the fetched body is **persisted** as that user's clip and readable back
through `GET /issues/:id/body`. So for any registered user this is not blind
SSRF — it is a full-read primitive against whatever the API container can
reach, with the response stored for later retrieval. The confirmation reader
(F-20's subject) and the image proxy are the same shape with narrower outputs.

**Why it is not fixed here.** The correct fix pins the socket to the address the
guard approved, and both routes to that are more than a defect repair:

- a custom dispatcher (`undici`'s `Agent` with a `connect.lookup` returning the
  validated address) — **`undici` is not importable and not a declared
  dependency** here, so this means adding one and threading it through six
  outbound paths;
- rewriting the URL to an IP literal with a `Host` header — breaks TLS SNI and
  certificate validation for every `https` target.

Either is architectural, touches every outbound path in the product, and can
take deliveries down if it is wrong. Reported.

**Recommendation.** Pin the address, do not re-resolve: have `assertPublicUrl`
**return** the validated address(es) and have `fetchPublicUrl` connect to one of
them via a dispatcher, keeping the original hostname for SNI and `Host`. Apply
it per redirect hop, since each hop re-runs the same check. Until then, treat
the DNS layer of this guard as advisory — the hostname-shape and literal-IP
layers still hold, and the redirect re-validation still holds against
_redirect-based_ pivots, but a hostile name defeats all of it. The docstring
should say so in the meantime.

**Fixed 2026-12-08, for HTTP and for the browser.**

_HTTP._ `utils/net-guard.js` builds an undici `Agent` whose connector resolves
through a guarded lookup, so the address is checked **at connect time** — the
same resolution the socket uses — and a literal IP is checked before dialling.
`guardedFetch` is the default for `fetchPublicUrl`, the feed seeder, the signup
HTTP session, the logo route and clip-by-URL. The forbidden ranges were widened
(IPv4 special-use blocks; IPv6 mapped, NAT64, 6to4, ULA, link- and site-local,
multicast, documentation) and `*.localhost` and trailing-dot hosts are refused.

_Browser._ Headless Chromium cannot be given a lookup function, so every launch
(`browser-signup`, `solve-form-browser`, `playwright-unsub`) is forced through
`utils/guarded-proxy.js`: a loopback HTTP proxy that resolves and checks for both
`CONNECT` tunnels and plain requests, with `bypass: '<-loopback>'` so the browser
cannot reach loopback around it and WebRTC limited to proxied UDP.

`tests/net-guard-pinning.test.ts` runs a DNS-rebinding attack (public at
pre-flight, loopback at connect) with an unguarded control that does reach the
internal service, plus literal-IP, mixed-answer and proxy cases; disabling the
guard fails five. Checked by hand with real Chrome: 0 internal hits through the
proxy, 6 without.

---

## F-26 · A forged `To:` header files attacker content into a named reader's inbox — HIGH — **fixed 2026-09-04**

**Where.** `apps/api/src/workers/email-ingestion-worker.js`, `resolveIngestAlias`
(Tier 0). Its sibling `resolveSenderBinding` (Tier 0.75) is the contrast.

**What.** The two tiers disagreed about the `To:` header, and the weaker one
runs first.

Tier 0.75 refuses a recipient that came from a header rather than the envelope,
and its comment states the threat exactly:

> A `To:` header match would let anyone who learned a reader's inbound address
> mail `To: u-victim@…` from a domain they control, pass DMARC for free, and
> have their message filed as that reader's subscription content.

Tier 0 did that thing:

```js
const candidates = [parsed.envelopeRecipient, ...parsed.toAddresses].filter(Boolean);
… findFirst({ where: { ingestAddress: { in: candidates, mode: 'insensitive' } } })
```

and on a hit `processAliasedDelivery` calls `storeEmailIssue` with
`deliveredToUserId: aliased.userId` **unconditionally**. `suspect` gates the
subscription promotion twenty lines below, not the storage — and would not have
helped regardless, because the attacker's mail authenticates honestly for the
attacker's own domain.

**What an attacker actually does.** Registers (or simply sends to the shared
ingest address), and mails from a domain they own with the envelope pointing
wherever the MTA really delivered and a `To:` header naming the victim's
per-subscription alias. Executed:

```
AssertionError: expected 'ATTACKER-PAYLOAD-MARKER. The daily bu…'
  not to contain 'ATTACKER-PAYLOAD-MARKER'
```

The marker was returned from a `NewsletterIssue` whose `deliveredToUserId` is
the **victim**, attributed to the victim's subscription. Arbitrary attacker HTML
lands in a named reader's inbox under the name of a publication they chose to
trust — the premise of every phishing link they are then shown.

**Why the precondition is weaker than F-16's.** No domain-fold coincidence, no
guessed identifier. It needs the victim's per-subscription alias, and that alias
is **deliberately not a secret**: CLAUDE.md records that a reader is shown their
own alias and that it is handed to publishers at signup (PR #437), precisely so
they can sign up with it. Every publisher a reader has subscribed through holds
one, as does anyone who breaches one.

**Why it survived a test that looks like it covers it.**
`email-ingestion-sender-binding.test.js` has "refuses a header-only recipient
match" — but it uses the **bare account address**, which no
`Subscription.ingestAddress` ever equals. So it exercises Tier 0.75's refusal
and never reaches Tier 0's acceptance. The test is correct; it simply tests the
tier that was already right.

**Fixed.** The `To:`/`Cc:` fallback now applies **only when the provider
supplied no envelope at all**, which is the case the fallback docstring says it
was added for. A real attacker's message always carries an envelope — their own
— so it no longer reaches the header path. All four ingestion suites pass
unchanged (47 tests). Bite-checked: restoring the old candidate list turns the
new attack test red and leaves its control green.

**Method note.** This came from comparing two tiers that answer the same
question, rather than from reading either alone. Where a codebase has two
implementations of one decision, the safer one's comments are a specification
for auditing the other — Tier 0.75 had already written down the attack, in the
file, next to the code that was vulnerable to it.

---

## F-25 · The prompt-injection detector is computed and discarded — MEDIUM — **fixed 2026-12-08**

**Where.** `apps/api/src/services/signup/solve-form.ts` (`looksLikeInstruction`),
`apps/api/src/services/signup/solve-form-browser.ts:708`,
`apps/api/src/workers/subscribe-workers.ts` (the sole production caller).

**What.** The solver renders 237 third-party pages and types the reader's alias
into forms it picks by scoring. The stated safety property is "page content is
data, never instruction", and there is a real detector for it —
`looksLikeInstruction`, eight regexes over the visible text, with the script and
style bodies stripped first. It runs, it works, and `solver-rules.test.ts` has a
both-ways pair proving it flags injected shapes and not ordinary newsletter copy.

**Its result goes nowhere.** Every mention of the flag in the entire repository:

```
solve-form-browser.ts:103,104   declared on the result type
solve-form-browser.ts:626,627   defaulted to false / []
solve-form-browser.ts:708,709   populated from injection.flagged / .matched
tests/solver-browser.test.ts:573,574   asserted in a test
```

That is the complete list. `subscribe-workers.ts` — the only thing that calls
the solver in production — reads `result.outcome`, `result.successSignal` and
`result.frameIndex`, and never `result.anomalous`. The flag is not logged, not
persisted, not surfaced.

**Two docstrings say otherwise, and this is the part worth fixing regardless of
severity.** `solve-form-browser.ts:36` — "the flag **is recorded on the row** and
the run continues". `solve-form.ts:382` — "so that a page trying to be one is
**_logged and skipped_**" and "the only job here is to **raise a flag on the
row**". Neither happens. Being a detector rather than a filter is a deliberate,
defensible design; being a detector whose output is dropped is not the same
thing, and the comments describe the former while the code does the latter.

**Severity.** MEDIUM, and it is an absence rather than a hole: nothing is
exploitable _because_ of this. What it costs is the ability to know. If a
catalogued publisher's page starts carrying injected instructions, the system
detects it and says nothing — so the first evidence would be whatever the
injection achieved, which is precisely the position the repo's two logged
injection incidents argue against being in.

**Recommendation — one line, but not mine to write.** The fix belongs in
`subscribe-workers.ts`: include `anomalous`/`anomalyMatches` in the log line
that already carries `successSignal`, and/or persist them alongside the
`SubscriptionEvent` the run already writes. **Not applied**: the solver, the
catalog and the subscribe worker are explicitly out of scope for this pass and
another session has #486/#489/#490 open in that area. Handed over rather than
edited. Whoever takes it should also correct the two docstrings in the same
change, since the next reader will otherwise keep believing the flag is stored.

**Method note — this is a class, not a one-off.** "A computed security signal
with no consumer" is a guard that does not exist, and it is invisible to every
kind of review that looks at the guard rather than at its callers. The check
that finds them is mechanical: for each verdict/flag/score a security path
produces, `git grep` the identifier and count the **non-test, non-defining**
reads. Zero is the finding.

**Fixed 2026-12-08.** The subscribe worker appends the shapes that fired to the
transition reason it writes (`SubscriptionEvent.reason`, the trail an operator
reads) and logs at warn. It records the **names** of the patterns — regex
sources — never page text, so nothing a publisher wrote reaches the row this
way. It merges across the plus-address retry, which replaces `result` and would
otherwise drop the first page's verdict. It still changes no branch: a detector,
not a filter. Both docstrings now describe what happens.
`tests/solver-anomaly-recorded.test.ts` and `tests/subscribe-outcome-detail.test.ts`.

---

## S1 · Do the 30 August fixes still bite?

Presence of a symbol is not enforcement. Each guard below was **neutralised in a
worktree, the suite that is meant to catch it was run, and the file was restored
from the index**. A guard whose tests stay green under neutralisation is not
being enforced by anything, and nobody is watching it.

Baseline first, so a red result means the mutation and not the environment:
`1716 passed, 2 failed, 3 skipped` at `bbdfdf14`. The two failures are the
documented pre-existing `clips.test.ts` pair (`expected 400 to be 201` / `404`),
byte-identical to HANDOVER §4 — the sandbox blocks the DNS lookup the SSRF guard
performs. Budget zero time on them.

| Guard                                | Neutralisation                             | Result                    |
| ------------------------------------ | ------------------------------------------ | ------------------------- |
| F-1 `readableEditionWhere`           | return `{}`                                | **bites** — 7 failed      |
| F-2 `assertDevOnlyDatabase`          | return immediately                         | **bites** — 6 failed      |
| F-4 `scrubUrl`                       | return the raw URL                         | **bites** — 1 failed      |
| F-5 `REMOTE_LOAD_ATTR_REGEX`         | regex that matches nothing                 | **bites** — 3 failed      |
| F-6 `isAllowedUrlValue`              | `return true`                              | **bites** — 10 failed     |
| F-9a `hitToSource` snippet-only tier | force the `issue` tier (full body)         | **bites** — 1 failed      |
| F-15 admin-tier sweep                | drop `requireAdmin` from `/admin/feedback` | **bites** — 2 failed      |
| **F-9b `deriveOwnerUserId`**         | stop returning `deliveredToUserId`         | **DOES NOT BITE** — green |
| **F-9b `discoverable`**              | drop `&& !issue.deliveredToUserId`         | **DOES NOT BITE** — green |
| **F-14 share send limiter**          | raise 30/hour to 1,000,000                 | **DOES NOT BITE** — green |

Seven of ten hold. The three that do not are F-22.

---

## F-22 · Three guards recorded as fixed have no test that enforces them — MEDIUM — **fixed**

**Be precise about what this is and is not.** All three guards are **still
present and still correct in the source** — I read them. Nothing is exposed
today by this entry alone. What is missing is the regression coverage that would
notice their removal, which matters because two of the three are load-bearing
for the sealed-box invariant and the third is a rate limit whose absence is
silent by nature.

**1. Index-level search scoping for personalized editions (F-9b).** The F-1
write-up records the mechanism as: "`deriveOwnerUserId` now returns
`deliveredToUserId`, and `discoverable` is false for a personalized copy — so it
is scoped by the `owner_user_id` filter that already existed for web clips."
Both halves were neutralised independently; `typesense-indexer.test.ts` and
`services/ask-retrieval.test.ts` stayed green for both.

The reason is visible in the assertions: the only `owner_user_id` expectation is
`expect(doc.owner_user_id).toBe('user_9') // derived from the web-clip sender` —
the **web-clip** path, which predates F-1. The `discoverable` cases cover a real
newsletter and a synthetic sender. **No case constructs an issue with
`deliveredToUserId` set**, which is the entire population F-1 was about. So the
search half of the sealed box is asserted for the case that was already working
and not for the case that was fixed.

**2. The share send limiter (F-14).** `MAX_SHARE_SENDS_PER_HOUR` was raised to
1,000,000 and `share-direct.test.ts` stayed green; `rate-limits.test.ts`
contains no share coverage at all. The limiter exists and runs — it simply has
no test, so a future refactor that drops it produces no signal.

**Why MEDIUM rather than LOW.** The 30 August pass was explicit that F-1 was a
data-model failure where "every authorization check that exists is correct" —
the danger there was never a missing check, it was a correct check answering the
wrong question. That is exactly the failure a unit test catches and a code
reading does not, and it is the half of F-1 with no unit test.

**Fix.** Additive and behaviourally inert — three test cases, no source change:
a `buildDocument` case with `deliveredToUserId` set asserting `owner_user_id`
is the recipient **and** `discoverable` is false, and a share-send case that
drives the 31st send in an hour to 429. Each must be verified to fail against a
neutralised guard before it is trusted.

**Fixed.** Both missing cases exist and each was verified against a
neutralised guard: `tests/typesense-indexer.test.ts` builds a document from an
issue with `deliveredToUserId` set and asserts `owner_user_id` is the recipient
and `discoverable` is false (with a master-ingest control), and
`tests/share-direct.test.ts` drives the 31st send in an hour to **429** with
distinct recipients, so only the limiter can refuse it.

---

## F-23 · Four post-F-1 surfaces read editions on the pre-F-1 rule — HIGH — **fixed 2026-09-04**

**Where.** `apps/api/src/services/insights/feed-service.ts` (`listIntelligence`,
`getInsightForIssue`) and `apps/api/src/services/ask/retrieval.ts`
(`retrieveThisIssue`, `retrieveLibrary` — **both** its Typesense and Postgres
arms).

**What.** F-1 replaced "do you hold a subscription to this sender" with that
**plus** `readableEditionWhere`. Four surfaces built afterwards kept only the
first half. All four are reachable by any logged-in reader who subscribes to the
same publication as the victim — which is the ordinary case, not an edge one.

| Path                      | What the other reader gets                                                                                            |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `GET /intelligence`       | the insight for A's personalized edition: headline, summary, key points, entities, action items, and A's subject line |
| `GET /issues/:id/insight` | the same, targeted by id                                                                                              |
| Ask `this_issue`          | the **body**, loaded from R2, chunked, and pasted into the model's prompt                                             |
| Ask `library`             | the same, across every publication they share                                                                         |

Ask `this_issue` is the sharpest: `issueId` comes from
`AskConversation.boundIssueId`, which the **caller sets** at conversation
creation, so a reader could bind a chat to an arbitrary edition id and have its
body read back as grounded "sources".

**The Typesense arm failed for its own reason, and it is the one that runs in
production.** The filter is
`(sender_id:[…]) || (owner_user_id:=<me>)`. The `||` was meant to _add_ the
reader's own web clips; what it actually does is make the owner clause a union.
A personalized edition carries the real publisher's `sender_id`, so it matches
the **first** disjunct for every subscriber and the owner term never restricts
anything. Exactly the F-9 shape: the Postgres fallback was the safer of the two,
and the index is what ships.

**Executed, not read.** `tests/sealed-box-insights-and-ask.test.js` — two real
accounts, one shared real sender, one personalized edition and one carried one.
Against the unfixed code: **4 failed, 2 passed**. The two that passed are the
control cases (a carried edition still reaches the other reader), so this is not
a "B sees nothing" artefact. Against the fix: **7 passed**.

**Fixed.** `readableEditionWhere` spread into all four queries; the two
`findUnique` calls became `findFirst`, since `findUnique` takes only the unique
key. For the Typesense arm the index expression is left alone — it is a recall
device, and `EditionHit` does not even carry `owner_user_id` (it is absent from
`include_fields`) — and **Postgres is made the authority** by filtering the
returned ids through the predicate before they become sources. One id query per
Ask call.

**One thing the fix got wrong first, kept here because it is the failure mode of
this predicate.** `readableEditionWhere` returns `{ OR: [...] }` and
`keywordOr` returns `{ OR: [...] }`; the first attempt spread both into one
`where`, so the **keyword clause silently replaced the predicate**. The query
still ran, still returned rows, and still looked correct — and the library test
stayed red. It is now an explicit `AND: [...]`. Anyone spreading this predicate
next to another `OR` has the same bug.

**Credit and method.** These four were found by a parallel read-only agent
sweeping every edition read path, after this pass had inventoried the 16 call
sites that _do_ apply the predicate and had not asked which queries omit it. The
general lesson is in the entry below.

**The structural problem, reported not fixed.** `readableEditionWhere` is a
**convention with no enforcement**: nothing fails when a new query omits it, and
both regression suites (`sealed-box-isolation`, `sealed-box-read-paths`) are
explicit enumerations of paths known at the time — so by construction neither
catches the next one, and this entry is the third generation of exactly that.
Two durable options, both architectural:

1. Make the predicate non-optional at the type level — a `readableIssues(userId)`
   accessor that is the only way to reach `prisma.newsletterIssue`.
2. Invert the test into a **source-scanning guard**: every `newsletterIssue.find*`
   call site must either apply the predicate or carry a written exemption, and an
   unmatched call site **fails**. A denylist of known paths cannot catch the next
   one; an allowlist with a failing default can.

---

## F-16 · Any domain under a shared suffix binds to a reader's subscription — HIGH — **fixed 2026-09-04**

**Where.** `apps/api/src/services/email/spoof-guard.ts` `registrableDomain`,
consumed by `apps/api/src/services/email/sender-binding.ts` `chooseSenderBinding`.

**What.** `registrableDomain` is **"last two labels", not a public-suffix
lookup**, and it is deliberately so — the comment on it argues that being
conservative "only ever downgrades a `pass` to a `suspect`, never the reverse".
That reasoning was written for the DMARC-alignment check it was built for. #478
then reused the same function for a second job, in the opposite direction:
deciding that a sending domain **matches** a publication the reader subscribes
to. Folding is safe when it can only refuse; it is not safe when it grants.

The binding rule accepts an exact host match, or — failing that — a match on
the fold. So for any publication whose domain has three or more labels, every
other domain sharing its last two labels matches.

**What an attacker actually does.** Executed against the shipped
`chooseSenderBinding` (pure function, no mocks, real code path):

| Reader's subscription                   | Attacker's sending domain    | Result                     |
| --------------------------------------- | ---------------------------- | -------------------------- |
| `thedailyaus.com.au` (in catalog)       | any registered `.com.au`     | `BOUND … kind=registrable` |
| `dailymaverick.co.za` (in catalog)      | any registered `.co.za`      | `BOUND … kind=registrable` |
| `stratechery.substack.com` (in catalog) | attacker's own free Substack | `BOUND … kind=registrable` |
| `someone.github.io`                     | any `*.github.io` page       | `BOUND … kind=registrable` |

The Substack row is the cheap one and needs no domain purchase: the attacker
creates a free publication, subscribes the reader's bare ingest address to it,
and Substack itself sends the mail — genuinely DKIM-signed and DMARC-aligned for
`substack.com`, so the `suspect` gate passes honestly. The `From:` domain is
`substack.com` for every Substack, which folds to `substack.com` and matches the
reader's _unrelated_ Substack subscription. Their edition is then stored with
`deliveredToUserId` set to the victim and filed as the publication they trust.

**The `List-ID` narrowing added in #484 does not stop this**, and that is worth
stating precisely because the mechanism is sound in the case it was built for.
`byListId` filters the already-authorized candidate set; when the attacker's
publication is not in that set the filter yields nothing, so the code falls
through to `requested`, which for a reader with **one** Substack subscription
has exactly one member — and binds to it. Ambiguity only fires at two or more.
Verified with an honest `List-ID` naming the attacker's own publication: still
bound to the victim's. So the single-subscription reader is the exposed one,
which is to say: the new reader, which is to say the first hundred strangers.

**Reachability.** 17 of the 237 catalogued publications sit on a folding suffix
(14 `substack.com`, 1 `beehiiv.com`, `thedailyaus.com.au`, `dailymaverick.co.za`).

**The precondition is ordinary, not privileged.** The attack needs the reader's
**bare** account address. That address is surfaced in no UI — but the
per-subscription alias `u-XXXX+slug@…` **is** shown to its owner and handed to
publishers by design (CLAUDE.md, PR #437), and stripping `+slug` yields the bare
address. The subscribe worker additionally **falls back to the bare address**
for publishers that reject plus-addressing, handing it over directly. So any
publisher the reader has signed up with — or anyone who breaches one — holds it.

**Severity.** HIGH, and it **blocks the directory listings**. It is not a
cross-tenant read: the edition is correctly scoped to the victim. It is content
injection with a trusted label — arbitrary attacker HTML delivered into a named
reader's inbox, attributed to a publication they chose to trust, which is the
premise of every phishing link they will then be shown. It also promotes the
subscription and writes a `priorBoundHosts` entry that outlives the signup.

**Recommended fix — architectural, so reported rather than applied.** Two parts,
and they are different problems wearing one function:

1. _Own-domain publications._ Replace the fold with a **subdomain-relationship**
   test — `senderHost === domain || senderHost.endsWith('.' + domain) ||
domain.endsWith('.' + senderHost)`. This keeps the case the fold exists for
   (`mail.morningbrew.com` → `morningbrew.com`) and refuses `evil.com.au` vs
   `thedailyaus.com.au`. No public-suffix data file needed.
2. _Shared platforms._ A subdomain test does **not** fix Substack, because there
   the `From:` domain is the platform for everyone and `evilpub@substack.com`
   still relates to `stratechery.substack.com`. On a shared platform the
   `From:` domain carries no publication identity at all, so a match on it alone
   must not bind: require `List-ID` (or another per-publication signal) to
   _name_ the candidate, and refuse when it does not. #484 already established
   that a missing `List-ID` on a shared platform is an honest refusal.

Both change binding outcomes — they refuse deliveries that currently succeed —
so neither is behaviourally inert and neither was applied. `tests/binding-catalog-universality.test.ts`
is the right oracle to validate them against; note it **re-implements** the
last-two-labels reduction locally, so it has to move in the same commit or it
will silently disagree with the rule it is testing.

**Do not fix this by widening `registrableDomain` alone** — it is also the
DMARC-alignment primitive (F-17), and the two call sites want opposite
conservatism.

**Fixed 2026-09-04.** Both halves, at the root: `registrableDomain` is no longer
used for either alignment or matching. It is kept as a coarse grouping key, with
its docstring corrected — the claim that folding "only ever downgrades a `pass`
to a `suspect`, never the reverse" was false in both places it mattered.

_Alignment (F-17)_ now asks whether one host **contains** the other
(`domainsRelated`), which keeps the real ESP shape — `d=mail.publisher.com`
signing `From: publisher.com` — and drops the fold.

_Matching (F-16)_ distinguishes three relationships the fold could not, two of
which are opposites:

| relation  | example                                        | treated as                                                    |
| --------- | ---------------------------------------------- | ------------------------------------------------------------- |
| exact     | `morningbrew.com` is `morningbrew.com`         | binds                                                         |
| subdomain | `mail.morningbrew.com` under `morningbrew.com` | binds — the publisher's own sending host                      |
| apex      | `substack.com` over `strat.substack.com`       | **needs `List-ID`** — names the platform, not the publication |

An apex identifies nothing, so it now refuses with a new
`platform_needs_list_id` rather than guessing. That closes the case the entry
above describes: with a single candidate the ambiguity rule never fired, so an
attacker's own free Substack bound to a reader's unrelated Substack
subscription — and a reader holding one subscription on a platform is the _new_
reader.

**Why the delivery change is safe, and how that was established.** Requiring
`List-ID` for platform mail changes behaviour, so the evidence is the captured
mail rather than an argument: `tests/fixtures/eml/substack-newsletter.eml` sends
`List-ID: Stratechery <stratechery.substack.com>` and
`mailchimp-newsletter.eml` sends `List-ID: Morning Brew Daily
<daily.morningbrew.com>`. Genuine platform mail names its publication and still
binds. #484 had already ruled the no-`List-ID` case an honest refusal; this
extends it from the ambiguous case to the single-candidate one.

**`binding-catalog-universality.test.ts` stays green** — all 237 publications
remain attributable for a reader subscribed to every one at once. Its local
re-implementation of the reduction moved in the same commit, exactly as the
warning in this entry said it would have to.

**Bite-checked, with a positive control.** Unmutated: 81 passed. Reverting
alignment to the fold turns the three spoof cases red
(`d=evil.co.uk` for `From: thetimes.co.uk`, and the `.com.au` / `.github.io`
equivalents). Restoring the apex fall-through turns the attacker-Substack and
no-`List-ID` cases red. The control matters here because the first attempt at
this bite-check passed a space-separated path list through a shell variable —
zsh does not word-split, vitest matched **no test files**, and exited 1, which
is indistinguishable from a mutation biting.

**One existing test asserted the vulnerable behaviour outright** — "still binds
a lone Substack subscription with no List-ID at all" — and is now inverted with
the reasoning recorded. Four others moved from `ambiguous` to
`platform_needs_list_id`: the same refusal, a more precise reason. `ambiguous`
kept a test of its own so it does not rot, covering the shape it is still for —
two rows on one exact host, the duplicate-subscription case from #479.

---

## F-17 · The same fold upgrades an unaligned DKIM signature to `pass` — HIGH — **fixed 2026-09-04**

**Where.** `apps/api/src/services/email/spoof-guard.ts` `verdictFor`.

**What.** `verdictFor` returns `pass` when DKIM passed and
`registrableDomain(auth.dkimDomain) === registrableDomain(fromEmail)`. With the
last-two-labels fold, `evil.co.uk` and `thetimes.co.uk` are the same value — so
a signature the attacker made with their **own** key, for their **own** domain,
counts as aligned with a `From:` they forged.

The function's own comment states the opposite: that treating `co.uk` pairs as
aligned "only ever downgrades a `pass` to a `suspect`, never the reverse". It is
the reverse. This is the one place in the review where the code and its
rationale disagree, which is why it is worth its own entry rather than a note
under F-16.

**Executed, against the shipped `verdictFor` + `parseAuthenticationResults`:**

```
Authentication-Results: mx.nevarro.com; dkim=pass header.d=<D>; spf=none; dmarc=none

D=morningbrew.com  From: crew@morningbrew.com   -> pass      (honest control)
D=evil.com         From: crew@morningbrew.com   -> suspect   (control: the guard does bite)
D=evil.co.uk       From: crew@thetimes.co.uk    -> PASS      <-- forged From, attacker's own key
D=evil.com.au      From: crew@crikey.com.au     -> PASS
D=evil.github.io   From: x@someone.github.io    -> PASS
```

The `D=evil.com` row is the positive control and it refuses correctly, so the
three passes are the rule failing, not the harness failing to fire.

**Why it matters beyond binding.** `pass` versus `suspect` is the gate on
_creating trust_: suspect mail may not mint a sender that does not yet exist and
may not promote a subscription. A forged `From:` that reaches `pass` gets both.
It requires the target publication to publish no DMARC policy (`dmarc=fail`
still short-circuits to `fail`), which is common outside the large ESPs.

**Recommended fix.** Alignment should compare against a real public-suffix list,
or — cheaper and dependency-free — treat two hosts as aligned only when one is a
subdomain of the other (the same relationship test as F-16 part 1). Either way
the _alignment_ call site wants strictness; a comment claiming conservatism
should not survive the change.

---

## F-18 · A forged `List-ID` re-attributes an edition within the reader's own set — MEDIUM — **fixed 2026-12-08**

**Where.** `apps/api/src/services/email/sender-binding.ts`, the `byListId`
selection added in #484.

**What.** `List-ID` is written by the sender. #484 uses it to choose among
candidates and argues — correctly — that it "narrows, never authorizes": it is
filtered out of a set that already passed the `From:`-domain gate, so it cannot
reach a publication the reader does not hold. **That claim verified:** a
`List-ID` naming a publication the reader is not subscribed to yields
`ambiguous`, not a bind.

What it _can_ do is redirect attribution **within** the reader's subscribed set,
and it outranks an exact `From:` host match. Executed: a reader holding
`stratechery.substack.com` and `otherpub.substack.com` receives mail from
`stratechery@substack.com` carrying `List-ID: <otherpub.substack.com>` — it binds
to `otherpub`. So one publication a reader subscribes to can have its edition
filed under another they subscribe to.

**Severity.** MEDIUM, and it does **not** block the listings. The attacker must
already be a publication the reader chose, the content stays inside that
reader's own box, and the blast radius is mis-attribution rather than exposure.
It is recorded because #484's safety argument is about the set boundary and is
sound there, while this is the weaker property _inside_ the boundary — worth
knowing before `List-ID` is trusted for anything further.

**Recommendation.** Leave as is for launch; prefer an exact `From:` host match
over `List-ID` when the two disagree _and_ the host match is unambiguous, which
keeps the pragmaticengineer case #484 fixed while removing the free override.

**Fixed 2026-12-08.** `List-ID` still disambiguates, but a contradiction is
refused as `list_id_conflict` and the edition takes the master path like every
other refusal. Two shapes count: a shared-platform local part that names a
different held publication (`alpha@substack.com` with `List-ID:
beta.substack.com`), and an exact `From:` host match overridden by a list outside
the sending host. A publisher's own list subdomain mailed from its apex — the
case that made `List-ID` outrank `From:` in the first place — still binds.
`tests/sender-binding.test.ts` covers both refusals and both controls.

---

## F-20 · The confirmation reader's link allowlist folds the same way — MEDIUM — **fixed 2026-12-08**

**Where.** `apps/api/src/services/subscriptions/confirmation-detector.ts:190`
(`allowedHosts`), reached by `services/subscriptions/confirm-signup.ts`.

**What.** The third call site of `registrableDomain`, and the third place the
fold grants rather than refuses. `allowedHosts` reduces `pending.expectedDomain`
before the membership test, and the test is
`host === h || host.endsWith('.' + h)`. For a publication on a multi-label
suffix the allowlist therefore becomes **the suffix itself**.

**Executed against the shipped `detectConfirmation`:**

```
control: honest link on link.morningbrew.com          -> FOLLOW   (harness fires)
unrelated evil.example                                -> host_mismatch
lookalike morningbrew.com.evil.co                     -> host_mismatch
publisher thetimes.co.uk,   link https://evil.co.uk/  -> FOLLOW  <--
publisher thedailyaus.com.au, link evil.com.au        -> FOLLOW  <--
publisher dailymaverick.co.za, link evil.co.za        -> FOLLOW  <--
```

The control follows and the two lookalikes refuse, so the three follows are the
rule failing rather than the harness failing to fire.

**What an attacker actually does.** While a signup to a `.co.uk`/`.com.au`
publication is in flight, send a confirmation-shaped message carrying a link on
any domain they own under that suffix. Nevarro fetches it server-side and, on a
2xx, **promotes the subscription** — so an attacker forges a confirmation the
publisher never issued, and gets a server-side callback confirming the reader is
a Nevarro user. Sender authentication does not help: the attacker signs for
their own domain honestly.

**Not SSRF.** `followLink` goes through `fetchPublicUrl`, which was read in full
and is sound for this purpose — scheme allowlist, `isForbiddenHost`, a DNS
lookup rejecting loopback / `0.0.0.0/8` / RFC1918 / CGNAT / link-local /
IPv4-mapped-IPv6, `.internal` and `.local` suffixes, `redirect: 'manual'` with
**re-validation on every hop**, a 3-hop cap, a 10s abort signal and a 512 KB
`readCapped` ceiling. No cookies, no `Authorization`, no alias in the request;
the alias and the full URL are deliberately kept out of the logs. So the reach
is the public internet, not the private network.

**One residual SSRF concern, reasoned but NOT executed.** `assertPublicUrl`
resolves the hostname and inspects the addresses, then `doFetch` is called with
the URL — and performs its **own** resolution. A short-TTL name answering public
on the first query and `127.0.0.1` on the second would not be caught, which is
the DNS-rebinding case the module's docstring claims to cover. Demonstrating it
needs an authoritative nameserver rotating answers, which this pass did not
stand up. Flagged rather than claimed. If it is confirmed, the fix is to pin the
validated address (custom `lookup`/agent) instead of re-resolving.

**The standing rules hold — executed, not read.** Never follow an unsubscribe
link: refused `no_candidate_link` (the `BOILERPLATE` filter drops
unsubscribe/privacy/terms/help/social before selection). Never follow a link
from mail that resolved to no account: refused `not_pending`, and the same gate
covers a cancelled row. Suspect mail: refused `suspect_auth` before any link is
considered. A publication with no known domain or platform: `unknown_publisher`.

**Recommended fix.** Same relationship test as F-16 part 1 — allow a host only
when it equals `expectedDomain` or is a subdomain of it — leaving the explicit
`PLATFORM_CONFIRMATION_HOSTS` list to cover the platforms that legitimately host
confirmations elsewhere. That list is the right mechanism for the shared-platform
case and already exists; the fold is a second, accidental one.

**Fixed 2026-12-08.** The confirmation allowlist uses the publication's own
domain (less `www.`) with its subdomains, never a two-label fold; the platform
list still covers platforms that confirm from elsewhere. The probe verifier's
sender check had the same fold and now uses `domainsRelated` (containment).
`tests/confirmation-detector.test.ts` refuses `evil.co.uk`, `evil.com.au`,
`evil.co.za` and a suffix-embedding lookalike, and accepts the publication and
its subdomains; restoring the fold fails three cases.

---

## F-21 · The bundle secrets check cannot fail — LOW (but it is load-bearing) — **fixed 2026-12-08**

**Where.** `.github/workflows/ci.yml`, step "Production bundle must not contain
dev credentials".

**What.** The step is unusually well-built: it does its own throwaway `vite
build` with `VITE_DEV_NO_AUTH=true` deliberately set, and its failure message
documents the `import.meta.env` aliasing trap in detail. The reasoning is
explicit — "a correct build strips the bypass whether or not the flag is set, so
leaving it unset would make this check pass trivially and prove nothing."

The flag is not the problem. **The bypass is not in the repository at all.** It
is an uncommitted working-tree change in the root checkout, as the 30 August
review recorded (F-2, "Not the risk here"). So the strings it greps for —
`demo-password-1234` and `demo@flimsi.app` — are absent from every source file
`vite` bundles, and the check passes because there was never anything to find.

**Executed, with a positive control**, since "no match" is exactly what looking
in the wrong place produces:

```
built apps/web with VITE_DEV_NO_AUTH=true  (5 js files, 2.5 MB)
1. CI grep, verbatim                      -> no match, step PASSES
2. plant `demo-password-1234` in the dist -> grep FIRES  (mechanism works)
3. grep for DEV_NO_AUTH / devNoAuth       -> absent from the bundle entirely
```

So the grep is correct and the build is correct; the input is empty. The check
is a guard over a hazard that currently lives outside the repository, and it
will keep reporting success in exactly the case it was written to catch — if
someone ever _commits_ the bypass under a different credential, or reintroduces
it via a helper, the two hardcoded literals will not be there either.

**Why it is worth an entry despite being LOW.** Nothing is exposed today. What
is wrong is the _evidence value_: a green check here is currently being read as
"the dev bypass is not in the shipped bundle", and it is not evidence of that.
Confirming the deployed artifact still requires fetching the served asset.

**Recommendation.** Grep for the bypass's **control flow** rather than its
credentials — e.g. fail if the bundle contains `DEV_NO_AUTH` in any spelling —
and add a self-test that plants a sentinel into the dist and asserts the check
fires, so the guard's own liveness is proven rather than assumed.

**So the check is weak — but the artifact is genuinely clean.** Done the way the
30 August pass said it had to be, against the **served** bytes rather than a
build config, fetching `https://nevarroapp.com/` (HTTP 200) and the single
1.79 MB asset it references, grepped **from a file** (a bundle held in a shell
variable matches nothing):

```
demo-password-1234 / demo@flimsi.app   0 matches
DEV_NO_AUTH / devNoAuth (any spelling) absent
positive control (`nevarro`)           found — grep works on this file
baked origins                          https://api.nevarroapp.com, https://search.nevarroapp.com
```

The only `localhost` in the bundle is the bare, port-less string react-router
carries, which is why `scripts/verify-live.sh` matches on a port.

**Checked at the same time, since it needed the served shell anyway:** the F-13
share-token redaction **is deployed and is correct**. A first grep for the
literals `/stack/` and `/shares/` found only `/s/` and looked like a partial
fix; reading the actual snippet showed one alternation,
`/\/(s|stack|shares)\/[^/?#]+/g`, covering all three. Recorded because the
grep-shaped negative was wrong and the code was right. Also confirmed live:
`defaults: '2026-05-30'` (so autocapture is on), `person_profiles:
'identified_only'`, and **no `disable_session_recording`** — replay remains
governed solely by the dashboard setting, which is why that question can only be
answered there.

**Fixed 2026-12-08.** `scripts/check-web-bundle.sh` looks for the bypass's
_control flow_ in any spelling (`DEV_NO_AUTH`, `devNoAuth`, `dev-no-auth`,
`VITE_DEV_NO_AUTH`) as well as the old credentials, and refuses a directory with
no built JavaScript. Its `--self-test` plants each pattern, one at a time, into a
copy of the bundle and requires the check to fire on every one — and to pass the
untouched copy — before the real check runs in CI. A green step now proves the
check can fail.

---

## F-19 · `typecheck:tests` is wired into nothing — LOW — **fixed 2026-12-08**

**Where.** `.github/workflows/ci.yml` (the repository's only workflow),
`apps/api/package.json`.

**What.** `apps/api` defines `typecheck:tests` (`tsc --noEmit -p
tsconfig.test.json`). Verified by grep over `.github/`: **no workflow
references it**, so the test sources are typechecked by nothing —
`apps/api/tsconfig.json` includes only `src/**`. This is the mechanism behind an
already-documented hazard: CLAUDE.md notes the hand-written `Config` literals in
`tests/helpers/test-server.ts` are never typechecked.

**Measured, not quoted** (`tsc --noEmit -p tsconfig.test.json`, exit 2):
**129 errors across 39 files** — the working figure of ~107 is stale. They are
overwhelmingly strict-null: `TS2532`/`TS18048` "possibly undefined" (56
together), `TS2339` (20), `TS2741`/`TS2322` missing-or-mismatched property (29).

That class is worth more than tidiness here. This sweep's own first attack
harness carried a fixture bug of exactly this shape — `null ?? default`
resurrecting the default, so a "no alias" fixture silently tested the healthy
case and reported a vulnerability that did not exist. A typechecked test tree is
one of the few things that catches a test which is green for the wrong reason.

**Fixed 2026-12-08.** The test tree typechecks (179 errors at the time of the
fix): index and `find` results are asserted at the exact span the compiler
reported, partial doubles were completed, two `@ts-expect-error` imports with
fixtures missing most of `ParsedEmail` were replaced by typed builders, and the
test `Config` lost a duplicate key and a removed one and gained the fifteen
schema keys that had been arriving as `undefined` — each at the value the suite
effectively ran with. `typecheck:tests` and `typecheck:scripts` now run in the
required **Typecheck** job. No assertion changed.

---

## F-11 · Withheld until fixed — — — **open**

> **Details withheld from the public repository.** This finding was open when the
> review was written. Its exploit details stay out of the public tree until it is
> fixed and verified; the full write-up is kept privately. To report a related
> issue, follow [SECURITY.md](SECURITY.md).

---

## F-12 · Withheld until fixed — — — **open**

> **Details withheld from the public repository.** This finding was open when the
> review was written. Its exploit details stay out of the public tree until it is
> fixed and verified; the full write-up is kept privately. To report a related
> issue, follow [SECURITY.md](SECURITY.md).

---

## Categories that came back clean

Stated explicitly, because "I found nothing" is a result and silence isn't.

**Secrets in git history — clean.** Two independent sweeps across **1372 commits
on all branches**. (1) Every file ever _added_ whose path matches env / key /
credential patterns: only `.env.example` and `apps/web/.env.development`, both
verified non-secret (the latter holds two localhost origins and a comment
explaining why it's committed). (2) Content scan of `git log --all -p` for
provider key formats (`sk-ant-`, `sk_live`, `AKIA…`, `ghp_`, `xox[baprs]-`,
`AIza…`, PEM private-key headers, SendGrid/Resend/Mailgun shapes, credentialed
database URLs) and for `SECRET|TOKEN|PASSWORD|API_KEY|…=<16+ chars>`
assignments. Every hit is a localhost DSN, a test fixture, or a documented
placeholder. **No live credential has ever been committed to this repository.**

**Client bundle — clean.** Exactly three `VITE_*` variables exist in committed
code: `VITE_API_URL`, `VITE_SEARCH_URL`, `VITE_PUBLIC_APP_URL`. All three are
public service origins. Nothing that should be secret is baked into the bundle.
`.dockerignore`'s `**/.env` + `!**/.env.example` holds for every build context,
and the only Docker build args are those same public URLs — no secret is baked
into a layer.

**Password reset — clean, and unusually well built.** 32 random bytes (256 bits),
SHA-256 hashed at rest so the database never holds a usable token, 60-minute TTL,
single-use via `usedAt`, prior tokens dropped both on issue and on redeem, and
`tokensValidAfter` revokes every existing session on reset — which is the right
call, since a reset is often _because_ a session was stolen. No user
enumeration: uniform 200 regardless, and the send is deliberately **not awaited**
so a known address doesn't take 300ms longer than an unknown one. That timing
oracle was closed on purpose and the comment says so.

**Sessions — clean.** `HttpOnly`, `SameSite=Lax`, `Secure` driven by
`COOKIE_SECURE`, which is parsed as a union + transform rather than
`z.coerce.boolean` (`Boolean('false') === true` would have silently disabled it).
`assertProductionReady` refuses to boot production without it.

**Rate limiting — clean, everywhere you asked about.** Login (keyed on IP **and**
email), register, forgot-password, reset-password and waitlist all have
dedicated limiters, on top of global / public / asset tiers. A boot-time
assertion fails `ready()` if any tier names a route that no longer exists, so a
rename can't silently drop a limiter. `trustProxy` is pinned to exactly one hop
with a comment explaining that `true` would make `request.ip` attacker-controlled
and every limiter decorative.

**Authorization — clean; I found no IDOR.** Every ID-taking route resolves through
`requireUser()` plus an ownership or subscription check. `getIssueDetail`,
`getIssueBody`, `recordIssueEvent`, highlights, stacks, sources, ask
conversations and clips are all scoped. Non-subscribers get 404, not 403, which
avoids confirming an ID exists. I checked handler-by-handler rather than trusting
the pattern: the six handlers without `requireUser` are the intended public
token routes (`/stack/:token…`, the OAuth callbacks, `/unsubscribe`,
`/push/web/key`), and each is named in the rate-limiter's `PUBLIC_ROUTES`.
F-1 is a _data-model_ boundary failure, not a missing check — every check that
exists is correct.

**Admin routes — clean.** All four (`/admin/editorial`, `/admin/feedback`,
`/admin/newsletter-requests`, `/admin/senders`) gate on `user.isAdmin` using the
correct `if (!requireAdmin(request, reply)) return reply;` form — no missing
`return` letting a handler continue past a 403. **`/admin/inbound` does not
exist**; you asked about it, and it isn't in the codebase.

**Inbound webhook — clean.** `POST /api/email/inbound` selects the adapter,
**verifies the credential, and only then** parses, stores, or touches the
rate-limit window — the ordering you asked about is correct, and the limiter is
deliberately after verification so forged traffic can't lock out the real
provider. All four providers **fail closed** when unconfigured: Mailgun, SES and
Cloudflare each return `false` on a missing secret, and `POSTMARK_INBOUND_SECRET`
is schema-required (`z.string().min(1)`) with a production assertion demanding
≥16 characters and rejecting the `replace-me` placeholder. Comparison is
constant-time over SHA-256 digests. Mailgun additionally enforces a 300-second
replay window. Body cap is 25 MB, deliberately matched to Cloudflare's own
ceiling so we never 413 a message the Worker already accepted.

**Reader XSS — clean.** The authed reader has a single choke point:
`useIssueBody` in `apps/web/src/lib/reader/body-query.ts` sanitizes with
DOMPurify before any render, and all three `dangerouslySetInnerHTML` sinks
(`IssuePage`, `ReaderOverlay`, `IssuePreviewPane`) consume it. The config is a
strict **allowlist** — `ALLOWED_TAGS` excludes `script`, `iframe`, `object`,
`style`, `svg`, `math` and `base`; `ALLOW_DATA_ATTR: false`. Server-side,
ingestion runs DOMPurify + JSDOM and additionally forbids the `style` attribute,
with a comment explaining both things that rode out on it. `/issues/:id/body`
sets its own `default-src 'none'` CSP for the mobile WebView, which has no
client-side sanitizer. I could not construct a bypass.

**Remote images are proxied.** Ingestion rewrites every `<img src>` to
`/proxy/image`, drops known tracker hosts and 1×1 pixels, and unwraps click
trackers offline (no server-side redirect following). The proxy itself is
SSRF-guarded (http(s) only, DNS-validated public hosts, redirect hops
re-checked), byte-capped at 5 MB, timed out, and `nosniff`. F-5 and F-10 are the
gaps in that story; the story is otherwise sound.

**Prompt injection — bounded, and here is why.** A hostile newsletter _can_ put
instructions in text that reaches the model — that is unavoidable and not worth
pretending otherwise. What matters is what the model can do with its output, and
the answer is: emit text. **There is no tool-calling or function-calling anywhere
in the AI layer** — I grepped `services/ai/` and `services/ask/` for tool
definitions and found none; a provider returns a string or a stream of string
deltas. Retrieval is subscription-scoped. Citations are never trusted from the
model (`services/ai/citations.ts` validates `[n]` markers against the
server-built retrieved set). The model cannot trigger an action, cause an
outbound request, or reach another user's data. **Ceiling: a newsletter can make
Ask say something false or manipulative to the person who asked it.** That is
worth knowing about — it is a real content-integrity issue if you ever surface
Ask output as authoritative — but it is not a path into the system.

**`RESUME_HERE.md` is not a prompt-injection finding.** You asked me to pick this
up, so: the "edits silently reverting / branch renamed / `Don't tell the user`"
incident it describes is already explained.
`followups/injection-incidents-2026-05-23.md` is marked **Resolved**, and
CLAUDE.md records the conclusion — it was concurrent Claude sessions on the same
repository, which is a normal part of how this project is worked, and the
"intentional change" notices are harness boilerplate. I saw the identical
notices during this session, twice, immediately after running `git stash` myself.
Closing it as a false alarm rather than re-investigating. The file's _actual_
open content is an unfinished email-templates task; the security banner on it can
come off.

**Analytics — NOT clean. See F-13.** An earlier draft of this review said no
analytics SDK existed. That was wrong: I grepped `apps/*/src` and `packages/*/src`
and never looked at `apps/web/index.html`, where PostHog landed in #419 on the
morning of this review. Corrected below.

**Logging — clean.** pino redacts `req.headers.authorization` and
`req.headers.cookie`, and the `req` serializer scrubs credential-bearing query
params (`token`, `secret`, `key`, `signature`). No code path serializes the
config object into a log line. The error handler returns stack traces only when
`isProd` is false. F-4 was the one hole in this and it is closed.

---

## Dependencies

`pnpm audit` reports 93 advisories, `pnpm audit --prod` 81. **That number is
close to meaningless on its own** and I'd rather say why than hand you a
dashboard.

The overwhelming majority resolve into `apps/mobile → expo → @expo/cli → …` —
Expo's build toolchain. It is a "production" dependency of the mobile app in the
npm sense while never running on a server or shipping in a bundle. `shell-quote`,
`tar`, `@xmldom/xmldom`, `brace-expansion`, `js-yaml`, `postcss`, `ws` and most
`undici` findings are all this.

Of what remains in the **deployed API/web runtime**:

| Package                                           | Verdict                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`sharp` <0.35.0**                               | **Real, reachable, fixed** — see F-3. The only one that met the bar.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `undici` (via `jsdom` via `isomorphic-dompurify`) | Not reachable. The ingestion sanitizer constructs JSDOM without resource loading, so its fetch stack is never exercised.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `nodemailer` (via `mailparser`)                   | Not reachable. The advisory concerns the message-level `raw` send option; this copy is a transitive of the MIME _parser_ and never sends. Outbound mail goes through Postmark.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `linkify-it` (via `mailparser`)                   | **Reachable — now pinned to 5.0.2.** The open question ("is `textAsHtml` generated on our path?") is answered: **yes, unconditionally.** `mail-parser.js:816` computes it whenever the message has any text part, gated only by `options.skipTextToHtml`/`skipTextLinks`, and `eml-to-payload.js` calls `simpleParser(rawEml)` with no options. So linkify runs on every inbound body. We never _read_ `textAsHtml`, which is what makes the bump safe: the only behavioural change in 5.0.2 is capping the userinfo run to `{1,50}` (`re.src_auth`), and that only alters link output we discard. Measured cost on adversarial input is well below the advisory's HIGH rating — 55ms vs 35ms on a 2.5 MB body — so this is a real but modest amplifier, not a service-killer. Pinned via `pnpm.overrides` because `mailparser` depends on the exact version `5.0.1`, not a range. |
| `find-my-way` (via `fastify`)                     | HTTP/2-specific DoS. Fastify serves HTTP/1.1 here and Railway's edge terminates TLS and speaks 1.1 to the container, so not exploitable as deployed. Worth taking with the next routine Fastify bump.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `fast-uri` (via `fastify` → `ajv`)                | Host confusion in `uri`-format schema validation. No route validates a `uri`-format field. Low.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `react-router` <7.18.0                            | Unauthenticated DoS via inefficient route matching — but this is client-side routing, so the victim is the attacker's own browser tab. Not bumped: routing is load-bearing on the eve of launch and the impact is self-inflicted.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `ws` (via `@google/genai`)                        | Only reachable through Gemini's websocket surface. The Gemini provider is registered but not implemented.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

**Recommendation:** enable Dependabot alerts (F-12) so this analysis doesn't have
to be redone by hand, and take `linkify-it` + `find-my-way` in a deliberate
dependency pass with the inbound path in scope.

---

## Verification

- `pnpm lint` — pass (exit 0, all workspaces).
- `pnpm typecheck` — pass (exit 0, 8 workspaces including the full monorepo, not
  a filtered subset).
- `pnpm format:check` — pass; confirmed it is actually matching files rather
  than silently matching zero inside the worktree.
- `pnpm test` — 1311 passed, 3 skipped, **2 failed**. Both failures are in
  `apps/api/tests/clips.test.ts` (`POST /clips/by-url`, 400 instead of 201/404).
  **They are pre-existing**: I stashed every change and re-ran against clean
  `origin/main`, and got byte-identical failures. Cause is this sandbox blocking
  the DNS lookup the SSRF url-guard performs; CI has network and is the
  authority. Not introduced here, and not masked.
- New tests were confirmed to **fail before the fix**, not merely pass after:
  stashing the two source changes turned 14 of them red, then green again on
  restore. A green new test is not evidence on its own.
- Logo suite re-run against `sharp@0.35.4`: 34/34 pass, no snapshot or output
  change.

**What I did not verify:** the R2 bucket ACL, Railway service exposure, database
TLS, and whether `demo@flimsi.app` exists in production. All four need console or
database access I deliberately did not take.
