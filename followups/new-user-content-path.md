# New-user content path under `INGEST_MODE=master`

**Status: Resolved 2026-08-31** — four defects fixed on
`fix/new-user-content-path` (#436), and the emailed-edition path closed on
`fix/alias-to-the-user`. See "The emailed path, closed" at the foot of this file
for what shipped second and why the option chosen was not one of the three
originally written up.

Everything in this file was measured, not reasoned about. The trace harness and
the catalog measurement are reproducible — see "How this was measured".

---

## The shape of it

Under master ingestion a reader receives an edition only if they hold an
`ACTIVE` `Subscription` whose `senderId` is the sender row keyed on the
publisher's real `From:` address. Nothing in the new-user journey creates one.

`POST /sources/:id/subscribe` — the Discover and onboarding path — always passes
`domain`, never `senderId`. `ensureSender` therefore keys on the synthetic
`feed+<slug>@discovered.flimsi.local`, and the subscription binds to _that_ row.
When the publisher later mails the shared ingest address, `upsertSender` creates
a **second** sender keyed on `platformer@substack.com`, `fanOutNewEdition`
counts zero active subscribers, and the edition is orphaned. Traced end to end:

```
after Path A — subscriptions (1):
  · Platformer  sender=feed+platformer-news@discovered.flimsi.local
    status=ACTIVE provision=ACTIVE delivery=RSS
    alias=u-xxxxxxxx+platformer@in.nevarroapp.com  readable editions=8

[WARN] edition stored but reached nobody: no active subscribers for this sender
       {"fromEmail":"platformer@substack.com","subject":"The real edition…"}
[info] inbound email ingested (master) {"notified":0,"tier":"sender"}

INBOX COUNT (issues visible to this user): 8      ← unchanged
/admin/inbound orphanedEditions (1):
  · "The real edition that arrived by email" from platformer@substack.com
```

The two senders never reconcile, and **nothing exists that would reconcile
them**:

- **Tier 0 (alias) cannot fire.** The alias is minted at subscribe time, but it
  only reaches a publisher through `attemptProviderSignup`, and
  `subscribeUserToSource` sets `attemptSignup: false` whenever
  `deliverableIssues > 0`. So for exactly the publications where a feed works,
  the alias is minted, indexed, and handed to nobody. The two delivery routes
  are complementary and never cross.
- **Tier 0.5 (envelope) cannot fire.** Under master mode the envelope recipient
  _is_ the shared address, which belongs to no account; the subscription upsert
  in the master branch is gated on `resolvedAccount.viaEnvelope`, correctly, so
  it never runs.
- **The documented operator recovery does not connect subscribers.**
  `findOrphanedEditions`'s comment points at `POST /admin/senders`, but
  `registerMasterSender` upserts a `NewsletterSender` and a `MasterSubscription`
  — it writes no user `Subscription` rows. It makes the _next_ edition carried;
  it does not deliver this one, or reach anyone already subscribed by domain.

**Frequency for a real new user.** It is not a rate, it is a certainty with a
precondition. An orphan needs an edition to actually arrive, which under master
mode means an operator has signed the shared address up with that publisher —
so it is bounded by how many publications are carried, not by luck. But
_conditional on arrival_, **it is 100%**: a reader who added the publication via
the domain form holds a subscription to the discovery sender, the edition lands
on the publisher's real sender, and there is no path between them. Nothing about
week one makes it less likely; a first-week reader is simply someone for whom it
has not happened yet. The 137-of-245 figure below is the share of the catalog
that can reach this state at all, not a hit rate.

### And the other branch dead-ends too

The 108 feedless publications land on `VERIFICATION_REQUIRED`, and the modal's
**Continue** button is `window.open(status.verificationUrl)` — the publisher's
signup page, in a new tab, **with no address supplied**
(`SourcesGrid.tsx:69–71`). The user types their own inbox, so the subscription
they just created belongs to their personal mail and nothing routes it back.

The only address that _would_ route back is the per-source alias, which the
product deliberately never shows anyone — `SourceSubscriptionStatus` omits
`ingestAddress` by design and `tests/subscription-email-privacy.test.ts` enforces
it. So this is not an oversight to patch; it is a closed loop where both exits
are locked, and opening either one is a product decision:

> **Superseded 2026-08-31.** The paragraph above describes the state at the time
> of the trace. The second exit was subsequently opened on purpose — the alias
> now reaches its owner. See "The emailed path, closed" at the foot of this file.

| feed resolves? | what happens                     | why nothing arrives                                                                                |
| -------------- | -------------------------------- | -------------------------------------------------------------------------------------------------- |
| yes (137/245)  | RSS seeds, subscription ACTIVE   | alias never handed over (`attemptSignup: false`), so email lands on a different sender and orphans |
| no (108/245)   | VERIFICATION_REQUIRED + Continue | user signs up with their own address; the alias that would work is one we refuse to display        |

---

## Fixed here

### 1. `deriveFeedUrls` never tried the `www.` host

The largest measured loss on the path a new user hits first. A Substack
publication on a custom domain serves its feed on `www.` and answers **404** on
the apex — no redirect to follow, so the existing 3-hop redirect handling never
saw it.

Measured over all 245 seed-catalog publications against their live feeds:

|                                          |                                                      |
| ---------------------------------------- | ---------------------------------------------------- |
| resolve a feed from the apex alone       | 137 (55.9%)                                          |
| resolve **nothing**                      | 108 (44.1%)                                          |
| of those 108, recovered by trying `www.` | **18**, every one full text (median 6 KB–76 KB/item) |

Among the 18: Astral Codex Ten, Noahpinion, Not Boring, Big Technology,
Exponential View, One Useful Thing, The Generalist, The Honest Broker, The Free
Press. These are not long-tail entries — they are what a new account subscribes
to first, and each one went from "VERIFICATION_REQUIRED, nothing to read" to
eight full editions on arrival.

The `www.` candidates go **after** all three apex candidates, so nothing that
resolves today pays an extra round trip; only a domain already headed for "no
feed" reaches them. `www.` is added only to a two-label host — inventing
`www.newsletter.example.com` would buy two dead round trips on every feedless
subdomain.

### 2. The status modal contradicted its own headline

`shouldWarnThinFeed(source, issuesSeeded)` fired when the subscribe inserted
nothing — which is also what the **second** subscriber to a healthy publication
gets, because `contentHash` is global and an edition is stored once and shared.
The real payload for subscriber #2:

```
provisionState : ACTIVE
detail         : "8 recent editions from the publisher's feed are ready to read."
issuesSeeded   : 0
→ "N editions" line: hidden
→ thin-feed note   : "Nothing has arrived from this feed yet."
```

Both sentences from one payload, one apart on screen.
`SourceSubscriptionStatus` now carries **`deliverableIssues`** — what this reader
can open, the number the state and the copy were already derived from — beside
`issuesSeeded`, which keeps its meaning (a first subscriber's "we just fetched 8
for you" is a real and different thing to say). The modal counts the former.

### 3. Thin feeds were unmeasured, so the wrong readers were warned

The old note keyed on editions-received, which is a different axis and could
never see the case it was written for: a subscription that seeds eight editions,
looks entirely healthy, and delivers stubs. The client can't judge it — it never
sees body sizes.

`feedDeliversExcerpts` is now computed server-side from the median
`readTimeSeconds` of a sender's eight most recent stored editions (no new
column; the field is already written at seed time, 240 wpm, floored at 30s).
Threshold 90 seconds ≈ 360 words. Measured across the catalog's live feeds this
separates coarsely rather than finely — there is nothing near the line:

| provider | n   | feed resolves | median bytes/item |
| -------- | --- | ------------- | ----------------- |
| custom   | 155 | 80            | 5,138             |
| substack | 62  | 41            | 23,687            |
| beehiiv  | 15  | 4             | 11,943            |
| ghost    | 2   | 1             | 30,815            |

Of the 133 publications with seedable items, **45 (33.8%) carry a median item
under 4 KB and 29 (21.8%) under 1 KB.** The tail is stark: Stratechery
**150 B/item**, The Diff 131 B, Web Tools Weekly 31 B, The Rundown AI 43 B.

The known false positive: a publication that genuinely publishes short posts
(a link blog, a daily one-liner) gets labelled `excerpts` when its feed really is
the whole thing. Accepted rather than solved — the copy is mild and the action it
suggests is harmless, and the alternative is a bytes-vs-email-equivalence measure
we have no corpus to build. Worth revisiting if a real publication complains.

Verified against live feeds through the shipped code path:

```
THIN     Stratechery              readTimeSeconds [136,30,30,738,179,30,30,30]
                                  feedDeliversExcerpts=true   → note: excerpts
FULL     Pragmatic Engineer DD    readTimeSeconds [30,409,453,66,339,812,42,478]
                                  feedDeliversExcerpts=false  → note: (none)
www-FIX  Astral Codex Ten         readTimeSeconds [1149,30,43,1156,2285,109,2074,453]
                                  feedDeliversExcerpts=false  → note: (none)
```

This supersedes the sampled figures in
[`rss-vs-email-catalog-measurements.md`](rss-vs-email-catalog-measurements.md),
which measured 80 of 245 with a regex approximation of the parser and read
`custom` ≈ 2.9 KB/item. Directionally right, but it understates the spread: over
the full catalog through the real parser, the `custom` median is 5.1 KB with a
hard bimodal split, and the publications that actually hurt are the ones named
above. Its "49% of a sampled 80 have no usable feed" holds up well — the full
run puts it at 44.1%, and the `www.` fix moves it to 36.7%.

### 4. The 30–49 band had no surface at all

A message scoring `unclassified` gets `processedAt` set, `classification` and
`detectionScore` recorded — and **no `NewsletterIssue`**. So it is invisible to
`findOrphanedEditions`, which scans issues; and `InboundQuery.outcome` had no
value for it, so reaching those rows meant paging `?outcome=processed` and
reading `classification` on each. Traced:

```
plain-text, List-Unsubscribe only, custom domain  score= 40 → UNCLASSIFIED
  ...same, but with Precedence: bulk              score= 60 → NEWSLETTER
  ...same, but HTML-bodied                        score= 55 → NEWSLETTER
  ...same plain-text, but from an ESP domain      score= 65 → NEWSLETTER

raw_inbound_emails: [{classification:"unclassified", detectionScore:40, processedAt:…}]
newsletter_issues created:                     0
in /admin/inbound orphanedEditions?             NO — no issue row exists at all
```

`GET /admin/inbound` now reports `droppedBeforeStorage` (counts plus the
near-misses grouped by signal set) and `?outcome=unclassified|discard` filter.
Grouped by **signal set, not sender**: `RawInboundEmail` has no `from` column and
this route must never select `rawPayload`, so naming the publisher would mean
opening the message. The signals answer the more useful question anyway —
`["list-unsubscribe:+40"]` recurring points at the classifier, not at a
publisher.

**How common is that shape in the catalog?** Not directly measurable from the
catalog: three of the four signals (`list-id`, `precedence-bulk`, `html-ratio`)
exist only in a delivered email, and we have no corpus — the dev database holds
9 hand-made inbound rows, one of which is already sitting at 40. What _is_
measurable is the population at risk, which is the `esp-domain` term: it fires on
the **sending** domain, so the 155 `custom` publishers (63.3% of the catalog),
mailing from their own domains, all lose the +25 that would otherwise carry them
over the line. For them a single missing header decides it. The honest answer is
that the exposure is 63% of the catalog and the incidence is unmeasured — which
is why the surface above exists: it will answer the question from production
traffic instead.

---

## Not fixed here, and why

**Moving the 30–49 band itself.** Making the message stop vanishing is a
classification-policy change with a real false-positive cost, and it should be
made against production numbers rather than blind — which is what the surface
above now produces. The two candidates, with their trade-offs stated:

- _Raise `list-unsubscribe` from 40 to 50, so it carries alone._ Tempting,
  because RFC 2369 headers essentially never appear on personal mail. But they
  appear constantly on **transactional** mail — order confirmations, password
  resets, app notifications — and every one of those would become a stored
  edition fanned out to whoever holds a subscription to that sender. This is the
  riskier of the two and should not be done on intuition.
- _Score `List-Unsubscribe-Post` (RFC 8058 one-click)._ Narrower and safer: the
  parser already extracts `listUnsubscribePost`, and the header is specific to
  bulk senders that support one-click. A plain-text edition carrying it would
  clear the threshold; a plain-text edition without it would still be dropped, so
  this shrinks the gap rather than closing it.

Neither is a bug fix, and the incidence that would justify either is exactly what
`droppedBeforeStorage` is there to measure.

**The sender split (item 1 of "the shape of it").** Three candidate fixes, all
rejected as out of scope for a bug-fix branch:

- _Bind a domain subscribe to an existing real sender for that domain._ Unsafe as
  stated: `upsertSender` sets `domain` from the **From:** address, so every
  Substack publication shares `domain = substack.com`. Matching on it would
  cross-wire every Substack publication in the catalog onto one sender.
- _Always hand the alias to the publisher, even when the feed delivers._ This is
  the fix that would actually work, and it reverses a deliberate decision with a
  written rationale ("there is no reason to hand an address to a publisher we can
  already read") plus a real cost per subscribe. It is a product call.
- _Reconcile senders after the fact._ Needs a durable identity linking a
  discovery sender to a real one. `NewsletterSource.senderId` is `@unique`, so
  it cannot hold both.

**A `from` column on `RawInboundEmail`.** Would let `droppedBeforeStorage` name
the publisher instead of the signal set. A migration, and not one to bundle into
a fix PR.

**`SubscriptionRow` (the subscriptions list) still shows no thinness
qualifier.** It renders `deliverySource` only. The modal is what a brand-new user
hits first, so that is where this landed; extending it to the list is additive
and safe whenever wanted.

---

## How this was measured

- **End-to-end trace** — a temporary script drove the shipped functions
  (`subscribeUserToSource`, `processRawInboundEmail` with `ingestMode: 'master'`)
  against a real Postgres (`flimsi_newuser`), real MinIO, and live feed fetches.
  Not committed; it is ~340 lines and reproducible from this file's traces.
- **Catalog measurement** — all 245 entries of
  `services/search/data/seed_newsletters.json` fetched live and parsed through
  the repo's own `deriveFeedUrls` + `parseFeed`, measuring resolved feed, item
  count, zero-body items, and median bytes per item. Redirects were followed
  automatically, which the product does more strictly, so **137 resolved is an
  upper bound** — the real product resolves that many or fewer.
- **The catalog is 245 publications in this checkout, not 343.** The 63% `custom`
  share in the brief matches this file exactly (155/245 = 63.3%), so the
  percentages line up; only the absolute count differs.

---

## The emailed path, closed (2026-08-31, `fix/alias-to-the-user`)

The three options above were the wrong shortlist. All three tried to get the
alias to the _publisher_ without ever giving it to the _reader_, and the product
invariant is that every reader has their own address. A reader cannot sign up at
a publisher with an address they were never handed, so the honest
`VERIFICATION_REQUIRED` handoff — "go and finish at the publisher" — was sending
people to a signup form with nothing to type. What shipped instead:

**1. `SourceSubscriptionStatus.ingestAddress` reaches its owner.** Surfaced in
the verification handoff (a read-only field with a copy button,
`components/sources/DeliveryAddressField.tsx`) and beside "Subscribe directly" on
an ACTIVE+RSS row, where moving to real delivery is an upgrade. Withheld on
`CANCELLED` — the reader just said stop.

This reverses "never leaves the server, not even to its owner", which was the
strictest reading of CLAUDE.md's "never shown in the UI". **What it costs:** the
alias is `u-<token>+<slug>@`, so its owner can now derive their own bare account
address. That is inherent to handing over any alias and is accepted. It is not a
confidentiality change for anyone else — cross-user secrecy is untouched — but an
alias that leaks becomes a spam vector into that reader's inbox, the same
exposure the bare address always had.

**2. Alias delivery stopped destroying the back catalogue.** This had to be
fixed first, or "here's your address" would have been a trap.
`processAliasedDelivery` used to `update` the aliased row's `senderId` to the
publisher's real sender. A domain-form subscribe binds to the synthetic
`feed+<slug>@discovered…` sender and the RSS editions hang off _that_ row, so
re-pointing the one subscription traded the back catalogue for the one email
that had just arrived. Measured on a real database: **inbox 8 → 1.** It now
`upsert`s a _second_ subscription instead — feed editions stay reachable under
the discovery sender, mailed ones under the real sender, and the alias stays on
the original row so Tier 0 keeps resolving. The `update` arm is empty on purpose:
an existing `UNSUBSCRIBED` row is left alone.

### The reconciliation key, and why it is not the domain

The link between "this reader's subscription" and "the sender the publisher
mails from" is keyed on **the alias** — `@unique` on `Subscription`, naming
exactly one subscription belonging to exactly one user. It is never generalised
to a domain. `upsertSender` sets `domain` from the `From:` address, so every
Substack publication shares `substack.com`; any rule keyed on that would collapse
the platform onto one sender and deliver the wrong newsletters to the wrong
readers. Because the link is per-user, a mistake in it cannot cross readers
either — which is the property the domain-keyed version could never have had.

### Proof, not argument

`tests/alias-handed-to-owner.test.ts` (6 cases, new file —
`sealed-box-isolation.test.js` is deliberately untouched) covers the paths that
only exist now the alias is in a reader's hands, including the one that actually
warranted checking: **Bob knows Alice's alias and mails it himself.** Routing is
by recipient, so the edition lands in _Alice's_ box — Bob has spent effort to
send Alice mail, which he could already do at any address she owns, and has
gained no read access at all.

The back-catalogue case was verified to bite: with the worker fix reverted it
fails with `expected [ …(2) ] to include 'Feed edition 1'`.

`tests/subscription-email-privacy.test.ts` keeps every security assertion and
gains three. The allowlist is one predicate (`bearsAlias`) naming the
owner-scoped status routes; outside it nothing carries an alias, _no_ route
carries another reader's address, the bare account address still appears nowhere,
and a positive assertion proves the allowlisted route actually returns the alias
so the allowlist cannot rot into a hole nothing fills.
