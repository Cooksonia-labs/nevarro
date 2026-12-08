# Account architecture — as built

**Written 2026-08-29, from the code on `main` at `f2c6217`.** Every claim below
was read out of a source file and is cited `path:line`. Where I am inferring
rather than reading, it says so. Where the code contradicts another doc, the code
wins and the doc is named.

Tone follows `DEPLOYMENT-READINESS.md`: an honest register, not marketing. Two
lists at the end — decisions that look like bugs and are not, and gaps that are.

---

## The intent, measured

> Every account gets a hidden email address. Users subscribe to newsletters from
> inside the inbox and never leave the platform. Mail arrives at their address,
> becomes readable editions, and they get notified.

Sentence by sentence:

| Claim                                 | Verdict                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every account gets a hidden address   | **True.** Minted at registration on all three paths, never surfaced in the UI                                                                                                                                                                                                                                                                                                                                                                                                          |
| Users subscribe from inside the inbox | **True for the click.** One provisioned path since #401/#404                                                                                                                                                                                                                                                                                                                                                                                                                           |
| …and never leave the platform         | **False for roughly 74% of the catalog**, structurally. Only Substack and Ghost have handlers                                                                                                                                                                                                                                                                                                                                                                                          |
| Mail arrives at their address         | **Yes, since 2026-08-30T21:33:42Z** (corrected 2026-08-31; this cell read "Not yet, ever" and was wrong). Under the shipped ingest mode mail is still not routed by their _account_ address — Tier 0 resolves the per-subscription alias — but inbound is proven end to end: Cloudflare → worker → API → 200, with 13 messages matching the catch-all between 08-20 and 08-30. See `followups/cloudflare-email-inbound.md`. What is still unproven is an _edition_ reaching a _reader_ |
| …becomes readable editions            | **True on the RSS path**, which is what actually runs today                                                                                                                                                                                                                                                                                                                                                                                                                            |
| …and they get notified                | **True but doubly gated**, and both gates default closed                                                                                                                                                                                                                                                                                                                                                                                                                               |

The gap that matters most is the fourth row, and it is not a defect — see
[§2](#2-ingest-routing-master-vs-forwarding).

---

## The path, end to end

```
publisher sends an email
  │
  ▼
Cloudflare Email Routing  ── catch-all → Worker ──▶  services/email-worker/src/index.ts
  │                                                   · relays raw MIME
  │                                                   · 404/410 → permanent reject
  │                                                   · everything else → throw, left for retry
  ▼
POST /api/email/inbound            apps/api/src/routes/webhooks/inbound-email.ts
  │                                 · raw-MIME parser, 25 MB ceiling (:40)
  │                                 · answers 200 once stored, even on auth failure (:29)
  ▼
handleInboundDelivery              apps/api/src/services/email/inbound-intake.ts
  │                                 · writes raw_inbound_emails
  │                                 · enqueues ingest-<id> on email.ingestion
  ▼
BullMQ  email.ingestion            apps/api/src/workers/queues.ts
  ▼
processRawInboundEmail             apps/api/src/workers/email-ingestion-worker.js:284
  │                                 · parse MIME, spoof-guard
  │                                 · route  ── master: by SENDER  (the default, :290)
  │                                          └─ forwarding: by RECIPIENT ADDRESS (legacy)
  ▼
storeEmailIssue                    apps/api/src/services/email/storage-service.js
  │                                 · body → R2, row → newsletter_issues
  ▼
fan-out                            email-ingestion-worker.js:68
  │                                 · subscription.findMany({ senderId, status: 'ACTIVE' })
  │                                 · paged; one bad push never stops the loop (:81)
  ▼
notifyUserOfNewIssue               apps/api/src/services/web-push-service.ts
  ▼
user reads it                      apps/web/src/pages/IssuePage.tsx
```

The second, and today the **only live**, source of editions bypasses everything
above: `newsletter-seed-service.ts` fetches the publisher's RSS feed directly.
See [§4](#4-two-sources-of-content).

---

## 1. The address

### Where it is minted

`services/accounts/inbound-address.ts` is pure address arithmetic — no Prisma, no
config. `formatInboundAddress(token, domain)` produces `u-<token>@<domain>`; the
token is 8 characters from a 64-character alphabet (`:8-16`), and its own comment
is careful to call it **"not a credential — an identifier"**.

`mintInboundAddress` (`accounts/account-service.ts:78`) is the only minting
function, and the collision check is the interesting part:

> The collision check reads `account_addresses`, which is the _reservation_
> ledger — it includes retired addresses and the tombstones of deleted accounts.
> Checking live accounts instead would eventually re-issue an address a publisher
> is still mailing, delivering someone's newsletter to a stranger.

**Every caller, confirmed** — all three are registration, and there are no
others:

| Caller                | Path                  |
| --------------------- | --------------------- |
| `auth-service.ts:43`  | password registration |
| `auth-service.ts:156` | OAuth (Google)        |
| `auth-service.ts:210` | OAuth (Apple)         |

So the brief's premise is right: **minting happens at account creation only.** No
other code path mints, which is why rotation is the only way an account ever gets
a second address.

### Rotation and retirement

`ADDRESS_GRACE_DAYS = 90` (`account-service.ts:97`), justified in place:
newsletter cadence is weekly-to-monthly, so a short window would quietly drop
editions from any publisher the user forgot to re-point.

`retiredAt` does not mean "stopped working". A retired address keeps resolving
for the grace window, and `resolveAccountFromRecipient` reports the hit with
`viaRetiredAddress: true` (`resolve-account.ts:8`).

**How many addresses can an account hold at once?** Unbounded, and this is
documented as a known sharp edge rather than a guarantee
(`account-service.ts:122`):

> The ledger is append-only and `rotateInboundAddress` only retires the _current_
> primary, so nothing stops a second rotation from stacking another
> concurrently-routing address on top of the first.

`getRotationStatus` exists to make that visible. It was written because
`Account.rotatedAt` "was written by the function below and read by nothing".

### Legacy domains, and why `INBOUND_DOMAIN` is not a filter

`INBOUND_ADDRESS_DOMAINS = ['in.nevarroapp.com', 'in.flimsi.app']`
(`inbound-address.ts:38`). Accounts predating the Nevarro rename hold the second.

The resolver **never checks the domain**. It normalizes the recipient and matches
the stored address, so an account on any domain ever minted keeps resolving.
`config.ts:26-32` states the rule directly: `INBOUND_DOMAIN` is "a minting input
only — never a routing filter", because validating against a list "breaks
delivery for every account not on it".

`INBOUND_ADDRESS_DOMAINS` exists for the **opposite** direction — asserting an
address has _not_ leaked into a response, where checking only the current domain
would miss a legacy one. That is what `subscription-email-privacy.test.ts` uses.

`normalizeInboundAddress` (`inbound-address.ts:63`) does three things, each
because real mail does it: unwraps `Display Name <addr>`, strips everything from
the first `+`, and lowercases. The tag strip is the part the database cannot do —
the column is `citext`, so case is already handled — which is why every lookup
must come through this function rather than querying a raw header.

### Per-subscription aliases

`subscriptions/ingest-alias.ts` builds `u-XXXXXXXX+<slug>@<domain>` on top of the
account's existing address. Plus-addressing is what makes inbound mail
attributable to **one subscription** rather than merely to a user: the tag
survives into the envelope recipient, and the MIME parser lowercases only the
domain, so it comes through intact.

It is "deliberately an optimisation and never a requirement" — a minority of
publisher forms reject `+`, and when one does, the account's bare address is used
instead. Mail still arrives; it is just attributable to the account rather than
to that subscription. `provider-signup.ts:43-48` says the same from the other
side.

**The alias is never serialized to any client, its owner included.** That is
enforced in three places: it is absent from the DTO type
(`subscription-manager.ts:99`), every read uses an explicit `select`, and
`tests/subscription-email-privacy.test.ts` asserts it appears in no response body.

---

## 2. Ingest routing: `master` vs `forwarding`

### Both, described

**`master` — the shipped default** (`config.ts:25`). Routing is by **sender**.
An edition is stored **once, globally** — one `newsletter_issues` row for the
publication, not one per reader — and the new-edition signal is fanned out. The
per-user address is not consulted for routing at all.

**`forwarding` — legacy.** Each edition is addressed to a user's personal
`u-xxxx@…` address; ingestion routes by that address and auto-subscribes the
recipient.

### Is `master` the intended long-term model, or a stopgap?

**Intended.** Three pieces of evidence, none of them a doc:

1. It is the **default in the schema**, not an override
   (`config.ts:25`).
2. When the worker's own default disagreed with the config's, that was fixed as a
   bug in the worker's favour of `master`, and the comment says why:
   `email-ingestion-worker.js:286-290` — the old fallback meant "every caller
   that didn't pass one … silently exercised the path that isn't shipped".
3. The storage model is built around it. `contentHash` is
   `sha256(senderId + ':' + guid)` — **global by design**, so one publication has
   one row regardless of audience.

`forwarding` is retained for migration. Nothing in `apps/api/src` selects it
except configuration, and no deployed environment sets it. **My view: log its
removal**, but not before inbound mail has run in production at least once, since
it is the only fallback if master-mode sender routing turns out to mis-attribute.

### The fan-out timing rule — read this twice

Under `master`, an edition is delivered to the subscriptions that are **`ACTIVE`
at the instant the edition is ingested**:

```js
// email-ingestion-worker.js:68
const page = await prisma.subscription.findMany({
  where: { senderId, status: 'ACTIVE' },
  ...
});
```

Three consequences, all correct, all counterintuitive:

- **Subscribing does not backfill.** Editions ingested before you subscribed were
  stored globally and fanned out to whoever was active then. You were not.
- **The second subscriber to a publication seeds nothing.** `contentHash` is
  global, so their rows already exist. This is the bug #395 fixed: a count of
  rows-inserted-now read as "this publisher delivers nothing" when forty editions
  were already sitting there, and sent every subscriber after the first to
  `FAILED / no_public_signup`. The field is now called `deliverableIssues`
  precisely so the distinction cannot be lost again
  (`provisioning-policy.ts:50-81`).
- **A correct pipeline looks broken.** This is the single most counterintuitive
  behaviour in the system, and it has produced at least one bug report that was
  not a bug.

---

## 3. Subscribing without leaving the platform

Three files, one flow:

1. **`subscription-manager.ts`** — the impure orchestrator. Seeds from the feed
   _first_, because a parsed feed both proves the publication is real and puts
   something readable in the inbox immediately.
2. **`provider-signup.ts`** — a server-to-server bridge to the Python engine.
   Deliberately not reimplemented in Node: that would be a second source of truth
   for provider quirks. The verdict decides a subscription's state, so it is not
   taken from the browser even though the browser can call the same endpoint.
3. **`provisioning-policy.ts`** — the pure decision. A truth table, no Prisma, no
   fetch.

### `SEARCH_SERVICE_URL` — no longer the blocker

`attemptProviderSignup` returns `'unavailable'` before any fetch when the
variable is unset (`provider-signup.ts:100-101`), which would make publisher
signup dark. **The variable is set on api** — verified 2026-08-20 and recorded in
`docs/OPEN-ITEMS.md`.

What that does _not_ establish is that a signup succeeds. The variable's presence
was checked; an end-to-end subscribe was not. The remaining gate is
`SIGNUP_LIVE` inside the search service: `attempt_signup` is only called when
`settings.signup_live` is true (`services/search/app/main.py:924`). **Nobody has
read that value off the running service.**

### The rule-1 short-circuit, stated plainly

`decideProvisioning` checks readable editions **before** any provider outcome
(`provisioning-policy.ts:71-79`). So:

> **A subscription can report `ACTIVE` while no publisher has ever heard of the
> user.**

That is not a bug and it was not left unexamined — it was the subject of an
explicit decision (`subscription-manager.ts:221`, "line 221 stays"), taken
against measurements in `followups/rss-vs-email-catalog-measurements.md`. The
reasoning that settled it: Substack and Ghost feeds are full text _and_ have
handlers; custom feeds are thin _and_ do not. So the short-circuit fires mainly
where RSS is already excellent, and where RSS is genuinely worse, no better
source was ever available.

**Since #410 the UI can tell them apart.** `deliverySource` is on the wire and
rendered — `Active · via web feed` versus `Active · direct from publisher`, with
"Subscribe directly →" offered on the first. Before that the column was persisted
and read by nothing, which is why the brief's complaint ("right now the UI can't
tell them apart") was true when written and is not now.

### Which providers can actually be subscribed programmatically

`_PROVIDER_HANDLERS` in `services/search/app/signup.py:67` has exactly two:

| Provider                          | Endpoint                                         | Share of catalog |
| --------------------------------- | ------------------------------------------------ | ---------------- |
| Substack                          | `POST /api/v1/free`                              | 25.3%            |
| Ghost                             | `POST /members/api/send-magic-link/`             | ~0.8%            |
| **custom**                        | none — no shared endpoint exists                 | **63.3%**        |
| beehiiv                           | CAPTCHA-gated                                    | 6.1%             |
| Sailthru / Mailchimp / ConvertKit | authenticate the _publisher_, not the subscriber | remainder        |

Shares from `followups/rss-vs-email-catalog-measurements.md` (all 245 rows).

**So "never leave the platform" is not achievable as a general promise**, and the
reason is structural rather than unfinished work: publishers deliberately do not
expose unauthenticated subscribe endpoints. It is honest for ~26% of the catalog.
For the rest the achievable promise is a _handoff_ — and that is what D3 is for.

### What `VERIFICATION_REQUIRED` means to a user

The state means "we could not confirm it, and there is somewhere you can finish
it". `SubscriptionStatusModal.tsx` renders the title "Complete publisher
verification", the reason-specific detail, an "I'll do it later" and a "Continue"
that opens the publisher's page.

`verificationAcknowledged` records that the user went off to finish signup and
**does not** flip the subscription to `ACTIVE` — only a delivered edition does
that, "because only that proves it worked" (`subscription-manager.ts:17`).

### The redistribution trap — a hard constraint, not a preference

`INGEST_MODE=master` makes one thing technically trivial that must never be
built: subscribe **once** per publication with a single address, then fan every
edition out to all readers who follow it. The ingestion path already fans out;
the master subscription already exists; the saving is obvious and the code is
almost written.

**Do not build it.**

Publishers monetise per subscriber. One signup redistributed to a thousand
readers deletes the revenue of the thousand and replaces it with one — and it
does so invisibly, from the publisher's side, until they notice their list is a
tenth the size of their readership. That makes every publisher an adversary of
the product: rate limits, address blocks, legal letters, and a permanent
incentive to detect and break us.

Per-user signup is the version where each Nevarro reader **is** a real
subscriber the publisher can count, bill, and keep. It costs more engineering —
per-subscription aliases, a signup that works per publication, recipes that rot —
and every one of those costs is the price of not being an adversary. That is the
trade, taken deliberately.

This constrains anything downstream. A cache of "the edition for publication X"
is fine; serving it to a reader who never signed up is not. If a change makes it
cheaper to serve N readers from one publisher relationship, that is the smell.

### The tier cascade: handlers are a fast path, not the mechanism

Subscribing programmatically is four tiers, cheapest first:

| Tier   | What it is                                   | Publications |
| ------ | -------------------------------------------- | ------------ |
| **T1** | A derivable API endpoint (Substack, Ghost)   | 80           |
| **T2** | A form POST, ids read off the page           | 83           |
| **T3** | Headless render — the form needs JS to exist | 34           |
| **T4** | A human                                      | 48           |

Counts measured across the 245-row catalog by the platform-fingerprinting pass;
**not independently verified here** — see the handover for which of them is soft.

The load-bearing conclusion: **T2 covers more publications than any single
platform handler, and it generalises**. A per-platform handler serves the
publications we already know are on that platform. A generic form extractor
serves any publication whose signup form it can read — including the ones the
crawler finds next week, on a platform nobody has named.

So the architecture is: **T2 is the floor everything falls back to; handlers are
a fast path for platforms where an API is cheaper and more reliable than parsing
a page.** Not the reverse. Building handler-first means a permanent backlog of
one integration per platform, and the 63% of the catalog on `custom` never
arrives.

### Probe verification, and the boundary that keeps it honest

A recipe derived from a page is a **guess** until something arrives. Nothing
about a 200 response proves a subscribe worked — the current Substack handler
treats `2xx` as success and has never been observed delivering an edition.

Verification is therefore: subscribe **one Nevarro-owned probe address** per
publication, and wait for mail. Mail arriving proves the recipe; it also
refreshes catalog metadata (cadence, sender address, subject shape) for free.

**The boundary, which is the whole reason this is not the redistribution trap:**

- a probe address is **never shown to a user**;
- its mail is **never fanned out**;
- it is **never anyone's copy of an edition** — a probe delivery is evidence
  about a recipe, not content for a reader.

One address per publication, held by us, for testing our own automation, is a
publisher relationship of exactly one subscriber — which is what it is. The
moment a probe delivery is rendered for a reader, it stops being verification
and becomes redistribution, and the constraint above applies.

### Recipes rot, so health-track them

A recipe is a claim about a third party's website, and third parties change
without telling us. The measured example: **morningbrew.com served a 40-item feed
on 2026-08-20 and returned 403 to every user-agent on 2026-08-31.** Eleven days.

So a stored recipe is a cache of a guess about someone else's site, and a cache
that silently replays a dead recipe is worse than no cache — it converts a
visible failure into a subscription that reports success and delivers nothing,
which is the hardest class of bug to notice.

The cascade:

1. **Health-track every recipe** — `lastSuccessAt`, `lastFailureAt`,
   `consecutiveFailures`, both per recipe (is this integration broken?) and per
   publication (can we serve this one?). `SignupRecipe` and `NewsletterSource`
   carry both, for that reason.
2. **Demote after two consecutive failures.** Two, not one: a single failure is
   usually the network. Two is a pattern.
3. **Re-derive from scratch** — do not retry the cached recipe. The page changed;
   that is the hypothesis worth testing.
4. **Only then escalate to a human.** A human is T4 and the most expensive tier;
   spending one on something a re-derive would have fixed is the waste this
   ordering exists to avoid.

---

## 4. Two sources of content

Editions arrive by **RSS seed** (`newsletter-seed-service.ts`) and by **email**
(`email-ingestion-worker.js`). Today, in this deployment, only the first has ever
produced an edition.

### Telling them apart

**As an operator:** the hashes differ. RSS is `sha256(senderId + ':' + guid)`;
email is derived from `subject + from + date`. There is still **no cross-source
dedup** — if a publication is both seeded and ingested, the same edition can land
twice.

⚠️ **Corrected 2026-08-31.** This paragraph used to end "it has never been
observed, because email has never arrived". Email _has_ arrived — inbound was
proven end to end on 2026-08-30T21:33:42Z. The duplicate is now reachable, and
two things changed in response:

- Feed refresh is **suppressed for any reader on `deliverySource = PUBLISHER`**
  (#446), so no new RSS twin is seeded once the publisher mails them directly.
- Cross-source dedup remains unbuilt for a structural reason, not an oversight:
  the RSS copy hangs off the synthetic `feed+<slug>@discovered…` sender while the
  emailed copy hangs off the publisher's real sender, so a `senderId`-scoped key
  matches nothing. And a personalized emailed copy carries `deliveredToUserId`,
  so merging it into the shared RSS row would breach the sealed box. See
  [`../followups/email-first-delivery.md`](../followups/email-first-delivery.md).

**As a user:** at subscription granularity, since #410 — `deliverySource` on the
row. There is still **no per-edition marker**, so within a mixed subscription a
reader cannot tell which individual edition came from where. That is a genuine
gap; see the list at the end.

### What differs

RSS often carries an excerpt. Morning Brew's feed is ~2.8 KB per item where the
email is far longer. Measured across an 80-of-245 sample: Substack and Ghost
median ~22 KB/item; `custom` median ~2.9 KB.

**Read that caveat as written in the source note**: it measures feed body size,
_not_ equivalence to email. Nobody has the emails. Treating it as the latter is
the mistake that note exists to prevent.

### The TLDR case — fixed since the brief

TLDR's feed carries systematically zero-byte item bodies. `persistSeedIssue` used
to substitute `<p>{title}</p>` and store it, which satisfied `deliverableIssues >
0` and reported the subscription `ACTIVE` while every edition was a bare headline.

**#408 fixed it.** A bodyless item is now skipped, so it cannot masquerade as a
deliverable edition, and a feed that yields only stubs falls through to
`VERIFICATION_REQUIRED` with the publisher's signup URL — the honest state, and
the one that routes the user somewhere that can work.

---

## 5. Fan-out, notifications, lifecycle

### Notifications

Payload-less "tickles": a VAPID JWT and an empty POST. The service worker wakes
and fetches the issue itself (`web-push-service.ts`). Producer is
`notifyUserOfNewIssue`, wired from **both** issue-creation paths — web clips
in-process, and inbound email through the ingestion worker.

**Two gates, both closed by default:**

1. `UserNotificationPreference.notifyOnNewIssues` — `@default(false)`
   (`schema.prisma:812`).
2. A per-browser `WebPushSubscription` must exist.

The whole module no-ops without VAPID config, so the API boots unchanged.

### Suspension — confirmed, and it is a defect

`DEPLOYMENT-READINESS.md` §3.5 says `SUSPENDED` does not stop delivery under
`INGEST_MODE=master`. **Confirmed, and the mechanism is worth being precise
about**, because the obvious reading is wrong.

`AccountStatus.SUSPENDED` **is** read — `resolve-account.ts:104`:

```ts
if (match.account.status !== 'ACTIVE') continue;
```

So the schema comment "Inbound mail is refused" is true _of the path it guards_:
address resolution. But **master mode does not route by address.** It routes by
sender (`email-ingestion-worker.js:290`) and fans out to every `ACTIVE`
subscription. The resolver's status check is simply never on that path.

Worse: **`suspendAccount` has no caller anywhere** in `apps/api/src` or
`apps/web/src`. The lever exists, writes `status: 'SUSPENDED'` and
`disabledAt` (`account-service.ts:236`), and nothing pulls it.

**My view: defect, and the schema comment is the part to fix first.** It states a
consequence — "inbound mail is refused" — that holds only under a mode that is
not the shipped one. Under the shipped mode, suspending an account stops nothing.
Deciding whether the fan-out should consult account status is a real product
question; correcting a comment that overstates what the enum does is not.

### Unsubscribe

Two axes, deliberately separate since #398/#403:

- `Subscription.status` — `ACTIVE` / `PAUSED` / `UNSUBSCRIBED`. Whether Nevarro
  keeps showing it.
- `Subscription.unsubState` — `NONE` … `MANUAL_REQUIRED`. How far the
  publisher-side cascade got.

The rule that keeps them honest: **only a tier a publisher actually answered
promotes `status` to `UNSUBSCRIBED`.** The in-app actions write `PAUSED`, because
they never contact anybody. Delivery stops either way — the feed refresh selects
on `ACTIVE` — so the user-visible promise holds without claiming a conversation
that never happened.

The cascade's three tiers are driven by `listUnsubscribeHttp` / `Mailto` /
`Post`, which are **only ever written by parsing real inbound headers**. No email
has arrived, so every tier is still dead code and `MANUAL_REQUIRED` is the
practical outcome. `UnsubscribeDialog` falls back to the sender's site when there
is no unsubscribe URL, which is what the old "use the link below" dead end
needed.

The alias is not revoked on unsubscribe. Mail to it still resolves to the
account; the auto-archive path is what keeps it out of the inbox.

### Account deletion

`DELETE /auth/me` re-verifies control — current password, or an exact email match
for OAuth-only accounts — then `prisma.user.delete()` cascades every owned row.

Two deliberate asymmetries:

- **Issues the user _shared_ survive**, with `sharedBy` nulled. The recipient
  keeps their copy.
- **Globally-stored editions survive**, necessarily. Under master mode an edition
  belongs to the _publication_, not the reader, and other subscribers are still
  reading it. Only the deleted user's `Subscription` and per-user event rows go.

**Irreversible — no soft delete, no undo, and no email-confirmation step**, the
last because it would need live outbound mail.

`account_addresses` is append-only, so a deleted account's address remains as a
tombstone and is never re-issued. That is the reservation ledger doing its job.

---

## 6. Identity and sessions

### `JWT_SECRET` across three services

Byte-identical on api, worker and search, and each uses it differently:

| Service    | Use                                                                                                                                                                         |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **api**    | Issues the session cookie; signs the short-lived bridge token for `provider-signup` (`BRIDGE_TOKEN_TTL = '2m'`)                                                             |
| **search** | _Verifies_ the same cookie. `config.py:3` — "Shares JWT_SECRET … so sessions verify"                                                                                        |
| **worker** | Config parity. `assertProductionReady` runs there too, so a half-configured deploy cannot look healthy because the one service that would complain was the one not checking |

**If they drift:** every authenticated call from the browser to the search
service 401s, and every server-to-server provider signup fails — presenting as
"subscribe does nothing", not as an auth error. Both sides refuse to boot on the
published `.env.example` placeholder (`config.ts:372`, `config.py:104,136`), which is
the guard against the most likely drift.

### Cookie model

`sameSite: 'lax'` (`routes/auth.ts:99`), `domain` set from `COOKIE_DOMAIN` when
present (`:108`). Config refuses `localhost` or empty in production
(`config.ts:386`).

**Why the apex and `api.` sharing a registrable domain is load-bearing:**
`COOKIE_DOMAIN=nevarroapp.com` covers the apex, `api.` and `search.`, so one
cookie authenticates all three under `SameSite=Lax`. A Railway-generated
`*.up.railway.app` hostname shares no registrable domain with the app, so the
cookie is neither set nor sent — **which is why Railway URLs cannot be used for
auth testing.** That is a property of cookie scoping, not a misconfiguration to
hunt.

One consequence worth knowing: `Lax` is why the service worker's credentialed
`/notifications/latest` fetch needs `SameSite=None` in a genuinely cross-site
production setup. Localhost dev is same-site, so it just works there — a real
"works on my machine" edge.

### OAuth and minting

Google and Apple both go through `auth-service.ts` and both mint an inbound
address on first registration (`:156`, `:210`) — identical to the password path.
There is no OAuth-specific address behaviour. An OAuth-only account differs only
at deletion, where an exact email match substitutes for the password check.

---

## Deliberate decisions that look like bugs

Do not "fix" these without reading the reasoning.

1. **Global fan-out timing.** An edition reaches subscriptions `ACTIVE` at the
   moment of ingestion. Subscribing does not backfill, and the second subscriber
   to a publication seeds zero rows. Making seeding per-user would multiply
   storage by audience size to solve a problem that only looks like one.

2. **`ACTIVE` via RSS with no publisher contact.** `decideProvisioning` rule 1.
   Decided explicitly against measurements; the short-circuit fires mainly where
   RSS is already full text. Since #410 the UI distinguishes the two.

3. **`INBOUND_DOMAIN` is a minting input, never a routing filter.** Using it to
   validate recipients would break delivery for every legacy `@in.flimsi.app`
   account.

4. **A retired address keeps routing for 90 days.** `retiredAt` is not "off".

5. **The inbound webhook answers 200 even on failed sender authentication.** A
   4xx makes the provider redeliver forever, and on a spoof it tells the sender
   their probe was rejected.

6. **`MAX_INBOUND_MIME_BYTES` matches Cloudflare's ceiling exactly.** Smaller
   would 413 a message Cloudflare already accepted; the Worker treats 413 as
   transient, so the sender retries until it bounces — a permanent loss dressed
   as a retry loop.

7. **In-app unsubscribe writes `PAUSED`, not `UNSUBSCRIBED`.** It never contacted
   a publisher, so it must not record that it did.

8. **The per-subscription alias is never sent to its own owner.** Three
   independent defences, on purpose.

---

## Genuine gaps, ranked by what a real user would notice

1. **No inbound mail has ever arrived.** The Cloudflare catch-all is disabled and
   set to drop, so mail dies at the edge and the Worker never runs. Everything
   email-shaped downstream — the unsubscribe cascade's three tiers, per-edition
   provenance, full-text editions — is dead code until this changes. _Account-side
   fix; needs Cloudflare access._

2. **No outbound mail either.** `POSTMARK_SERVER_TOKEN` unset, so password reset
   does not exist and every send reports success while going nowhere.
   `EMAIL_UNSUBSCRIBE_SECRET` **is** now set (verified 2026-08-29), which clears
   the #400 boot-refusal prerequisite. _Account-side._

3. ~~**`SIGNUP_LIVE` has never been read off the running service.**~~
   **Resolved 2026-08-31: it was read, and it is `"true"`.** `SEARCH_SERVICE_URL`
   is also set on api. So the live signup leg is armed, and a subscription
   sitting at `VERIFICATION_REQUIRED` is a real outcome rather than a switched-off
   feature. What remains unmeasured is the Substack/Ghost handler **success
   rate** — no provider signup has been confirmed against a real publisher.

4. **Suspension does nothing under the shipped ingest mode**, and
   `suspendAccount` has no caller. The abuse lever does not work.

5. **No per-edition delivery provenance.** `deliverySource` is per-subscription.
   Within a mixed subscription a reader cannot tell which edition came from the
   feed and which from email — and no cross-source dedup exists, so the same
   edition can appear twice once both sources are live.

6. **No un-stick signal for `PUBLISHER`.** Once observed, it is sticky. If
   publisher delivery stops — hard bounce, list purge, address rotation — the
   column keeps asserting `PUBLISHER` while content quietly comes from RSS again.
   Tracked in `followups/publisher-delivery-has-no-unstick-signal.md`; latent
   until a provider signup first succeeds.

7. **Rotation can stack unbounded concurrent addresses.** Rotate twice and two
   retired addresses route simultaneously for 90 days each. `getRotationStatus`
   makes it visible; nothing prevents it.

8. **74% of the catalog can never be one-click subscribed.** Structural, not a
   bug — but "never leave the platform" is stated as a general promise and is not
   one. Worth redesigning the promise rather than continuing to chase it.

---

## Where the code contradicts a doc

| Doc                                             | Claim                                           | Reality                                                                                            |
| ----------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `schema.prisma:245` (`AccountStatus.SUSPENDED`) | "Inbound mail is refused"                       | Only on the address-resolution path, which the shipped `master` mode does not use for routing      |
| `DEPLOYMENT-READINESS.md` §3.5                  | `SUSPENDED` does not stop delivery under master | **Correct.** Confirmed here                                                                        |
| `config.ts:21-24`                               | `forwarding` is "retained for migration"        | Accurate, and nothing selects it. Removal is worth logging once inbound has run in production once |

## What I could not determine

- Whether a provider signup has ever succeeded. Needs `SIGNUP_LIVE` read off the
  running search service and one real subscribe.
- Whether any inbound mail has been processed. Needs a Postgres read of
  `raw_inbound_emails.processedAt`; the database is internal-only from here.
- Whether any web push has ever been delivered. Needs the same access.
- Every figure about the deployed environment is quoted from `docs/OPEN-ITEMS.md`
  rather than re-measured, except the unsubscribe endpoint state, which was
  re-verified from outside on 2026-08-29.
