# RSS vs email: what the catalog actually looks like

**Status: Reference** — measurements taken 2026-08-20. These are the basis of the
`subscription-manager.ts:221` decision (leave it as-is; build D2 + D3 instead).
Recorded so they are not re-derived expensively.

## Read the caveat before the numbers

- **Sample is 80 of 245** seed-catalog rows, `random.seed(42)`, run from the
  `search` container (network reputation matters — `morningbrew.com/feed` returns
  403 "Just a moment…" to a laptop and 200 to Railway).
- **The extractor was a regex approximation** of `newsletter-feed.ts`, not the
  parser itself. It takes the longest of `content:encoded` / `content` /
  `description` / `summary` per `<item>`.
- **It measures feed body size, not equivalence to email.** Read every figure
  below as "is there enough here to be worth reading", **not** as "the feed
  matches the email". Treating it as the latter is the mistake this note exists
  to prevent.
  - ⚠️ **Correction (2026-08-31).** This bullet used to read "Nobody has the
    emails — inbound has never delivered a message in this deployment." **That
    stopped being true on 2026-08-30T21:33:42Z**, when a real message went
    Cloudflare → worker → API → 200; Email Routing analytics show 13 messages
    matching the catch-all between 08-20 and 08-30. Evidence in
    [`cloudflare-email-inbound.md`](cloudflare-email-inbound.md). The caveat
    itself still stands — nobody has yet compared a feed item against the
    emailed edition of the _same_ publication — but the reason is now "that
    comparison has not been done", not "no email exists".
- Neither Morning Brew nor TLDR was in the random sample, so the numbers are
  independent of the two anecdotes that prompted the investigation.

## Provider distribution (all 245 rows, not a sample)

| Provider                                                         | Count  | Share     |
| ---------------------------------------------------------------- | ------ | --------- |
| custom                                                           | 155    | 63.3%     |
| substack                                                         | 62     | 25.3%     |
| beehiiv                                                          | 15     | 6.1%      |
| cooperpress                                                      | 3      | 1.2%      |
| ghost                                                            | 2      | 0.8%      |
| sailthru                                                         | 2      | 0.8%      |
| passport / bloomberg / pico / mailchimp / wordpress / convertkit | 1 each | 0.4% each |

**`substack` + `ghost` = 64/245 = 26.1%.** Those are the only two providers with
a handler in `services/search/app/signup.py` (`_PROVIDER_HANDLERS`), so **26.1%
of the catalog is programmatically subscribable and 73.9% is not.**

For the rest a human click is _structurally_ required, not merely unimplemented:
beehiiv's signup is CAPTCHA-protected, `custom` has no shared endpoint by
definition, and sailthru/mailchimp/convertkit authenticate the **publisher**, not
the subscriber — there is no unauthenticated "add this address" endpoint, by
anti-spam design.

## Feed availability and richness (80-row sample)

**Half the catalog has no usable feed at all: 39/80 (49%).**

Of the 41 whose feed resolved and parsed:

| Median item body     | Count | Share |
| -------------------- | ----- | ----- |
| 0 B — title only     | 0     | 0%    |
| 1–999 B — stub       | 11    | 27%   |
| 1k–3k — excerpt      | 7     | 17%   |
| 3k–8k — partial      | 7     | 17%   |
| 8k+ — plausibly full | 16    | 39%   |

- **44% (18/41) are under 3 KB** — excerpt-grade.
- **39% (16/41) are 8 KB+** — plausibly full text.

### The decisive cut is by provider

| Provider    | n   | Median of medians |
| ----------- | --- | ----------------- |
| substack    | 8   | **22,762 B**      |
| ghost       | 1   | **26,474 B**      |
| cooperpress | 1   | 26,520 B          |
| custom      | 29  | **2,904 B**       |
| wordpress   | 1   | 2,200 B           |
| pico        | 1   | 1,477 B           |

**This symmetry is the whole finding.** Substack and Ghost feeds are full text
_and_ have signup handlers. `custom` feeds are an order of magnitude thinner
_and_ have none. So `subscription-manager.ts:221` — "don't bother the provider
when the feed already seeded" — fires almost exclusively where RSS is already
excellent. Where RSS is genuinely worse, **no better source was ever available**.

That inverts the intuition that the line "systematically selects the worse
source". It selects an equivalent source for the publishers it actually affects.

### Among the 39 with no usable feed

| Provider | Count |
| -------- | ----- |
| custom   | 21    |
| substack | 11    |
| beehiiv  | 5     |
| sailthru | 1     |
| ghost    | 1     |

**27 of 39 have no feed _and_ no handler** — nothing works at all for those, by
either route.

## The two anecdotes, measured separately

|              | Feed URL                      | Items | Median body | Provider | Handler? |
| ------------ | ----------------------------- | ----- | ----------- | -------- | -------- |
| Morning Brew | `/feed` → 200                 | 40    | 2,783 B     | sailthru | ✗        |
| TLDR         | `/feed` **404**, `/rss` → 200 | 20    | **0 B**     | custom   | ✗        |

TLDR's items carry no body at all (`content:encoded` count = 0 across the feed),
so `newsletter-seed-service.ts:209` substitutes `<p>{title}</p>` and the
subscription goes ACTIVE delivering headlines only. **The sample suggests this is
rarer than TLDR alone implies — 0 of 41 sampled feeds were zero-body** — so do
not generalise from it.

## Correction: the D-option analysis was done in a single-user world

**Added 2026-08-20, after the analysis below was written.** One premise used
throughout it — "Morning Brew seeds 40 editions, so the provider leg is never
invoked" — was **true for the first subscriber and false for everyone after**.

`contentHash` is global, so subscriber #2 inserts nothing, `issuesSeeded` came
back 0, and the provider leg **was** invoked — for the wrong reason, on a
publication already delivering to them. The same number also sent them to
`FAILED`. See [`second-subscriber-reports-failed.md`](second-subscriber-reports-failed.md).

What this does and does not change:

- **The catalog measurements below are unaffected.** Provider distribution, feed
  availability and body sizes are properties of publishers, not of how many
  people subscribe.
- **The decision is unaffected.** Line 221 still fires where RSS is already
  excellent, and Morning Brew is still sailthru with no handler, so the handler
  gap still binds first.
- **The reasoning was wrong in a way worth recording.** "The provider leg is
  never invoked for Morning Brew" was stated as a general fact and held only for
  a single-user database. Anything else inferred from provider-leg behaviour
  before the fix landed should be re-checked rather than trusted — in particular,
  any measurement of whether the Substack handler works, since it was being
  invoked on a path that should not have been running.

## What was decided on this basis (2026-08-20)

- **Line 221 stays.** It is not the binding constraint: Morning Brew is sailthru,
  so deleting it changes nothing for either anecdote — the handler gap binds first.
- **D1 (gate on feed _quality_ rather than existence) declined** as a principled
  fix for a problem that does not currently bite. Revisit if a Substack publisher
  ever ships excerpt-only.
- **"Never leave the platform" is not achievable as a general promise** — it is
  achievable for ~26% of the catalog. Hence D2 (say what ACTIVE means) and D3
  (publisher-assisted signup), which is the only option that serves the 74%.

## Reproducing

The probe script is not committed — it was a throwaway. To redo it: sample
`services/search/data/seed_newsletters.json`, derive `/feed`, `/rss`, `/feed.xml`
per `deriveFeedUrls`, fetch **from a container** rather than a laptop, and take
the longest body tag per item. Prefer `parseFeed` from `newsletter-feed.ts` over a
regex if the numbers will be load-bearing.
