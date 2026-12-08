# Comparison pages — the re-verification checklist

**Status: Open** — four pages live, all checked `2026-09-13`. Next check due
**2026-12-12** (90 days). See "If a check lapses" for what happens if it does not.

The 2026-09-13 re-verification, with every raw figure and the command that read
it, is in [`competitor-research-2026-09-13.md`](competitor-research-2026-09-13.md).
Three of four pages were already accurate; one Meco sentence was corrected. Two
things that check learned, worth carrying forward:

- **Feedly's prices are client-rendered.** `curl` returns none of them. That page
  has to be rendered (Playwright) or it cannot be checked at all — and a check
  that silently reads nothing looks identical to a check that found no change.
- **Read the sentence, not the number.** Both of that day's findings — Meco's
  trial attaching only to the annual plan, and Feedly's struck-through list price
  beside the offer price — were invisible to a dollar-amount regex.

Comparison pages are the only thing on this site that makes factual claims about
companies that are watching. They do not go stale gracefully: a page showing last
year's price is not out of date, it is **wrong**, and a competitor correcting it
publicly ranks above the page they corrected.

This file exists so a refresh is a **checklist, not a re-investigation**. Every
claim below is paired with the URL it was read from. Re-read those URLs, compare,
update `checkedOn`, done.

Data lives in `apps/web/src/pages/compare/comparisons.ts`. Adding or editing an
entry is the whole job — `comparisonRoutes()` in `apps/web/src/lib/public-meta.ts`
derives the pre-render route, canonical, sitemap entry and `lastmod` from the
array. There is no second place to register a page.

---

## How to run a refresh

1. Open each source URL in the tables below. **Read the live page** — do not
   answer from memory, and do not trust a search-result summary.
2. Where a figure has changed, update the cell and the `checkedOn` date.
3. Where a figure can no longer be established, **move the row into
   `droppedRows`** with a reason. Do not leave a stale number in place, and do
   not write `?`.
4. `pnpm --filter @nevarro/web exec vitest run tests/comparisons.test.ts`
5. Rebuild and grep the emitted HTML, not the source:
   `VITE_API_URL=… VITE_SEARCH_URL=… pnpm build` then check
   `dist/compare/<slug>.html` actually contains the new figures.

### Two traps that have already caught someone

- **`feedly.com` cannot be read with a plain fetch.** Every pricing URL returns
  an SPA shell reading "Feedly failed to load". The figures below came from a
  **headless browser render**. A fetch-based refresh will conclude Feedly
  publishes no prices, which is false.
- **`help.matterapp.com` is a different company.** It serves confident pricing
  ($1–4/user/month) for an employee-recognition Slack tool, not the read-later
  app. The read-later app is `getmatter.com`. Search results conflate them.

---

## `/compare/nevarro-vs-meco`

Sources: `https://www.meco.app/` · `https://docs.meco.app/docs/meco-pro/overview`
**`www.meco.app/pricing` 404s** — the docs site is the first-party price source.

| Claim on the page                                                                                            | Source                                                |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------- |
| PRO is "$4.99 a month" or "$39.99 USD per year"                                                              | docs.meco.app PRO overview                            |
| 7-day free trial, cancel anytime                                                                             | docs.meco.app PRO overview                            |
| Free tier: Meco address, topic groups, swipe, bookmarks, audio summaries, discovery                          | docs.meco.app PRO overview                            |
| PRO adds: up to three Gmail/Outlook accounts, save + highlight, offline, AI summaries, personalised podcasts | docs.meco.app PRO overview                            |
| Ships web, iOS and Android                                                                                   | www.meco.app (App Store + Play Store links in footer) |
| Documents "One Tap Unsubscribe" — **tier not stated by Meco**                                                | www.meco.app                                          |

Note: Meco's docs say "pricing may vary by country and platform", so a figure
seen from another region may legitimately differ from ours.

## `/compare/nevarro-vs-readwise-reader`

Sources: `https://readwise.io/pricing` · `https://readwise.io/read`

| Claim on the page                                                                                         | Source                     |
| --------------------------------------------------------------------------------------------------------- | -------------------------- |
| Reader is **not sold separately** — bundled into the full Readwise plan                                   | readwise.io/pricing        |
| Full plan $9.99/month billed annually; $12.99 billed monthly                                              | readwise.io/pricing        |
| Lite $5.59/month billed annually, **excludes** Reader                                                     | readwise.io/pricing        |
| Free for the first 30 days; 50% academic discount                                                         | readwise.io/pricing        |
| Saves articles, PDFs, EPUBs, newsletters, RSS, YouTube, X threads                                         | readwise.io/read           |
| Web, extensions (Chrome/Firefox/Safari), Mac + Windows desktop, iOS + Android, e-ink mode, send-to-Kindle | readwise.io/read           |
| Works offline; text-to-speech; full-text search; Daily Review; export to Notion/Obsidian                  | readwise.io/read + pricing |

**Watch this one:** the bundling is the page's load-bearing fact. If Readwise
ever sells Reader standalone, the price row and the verdict both need rewriting,
not just a number swap.

## `/compare/nevarro-vs-matter`

Sources: `https://www.getmatter.com/` · `https://www.getmatter.com/patron` ·
`https://apps.apple.com/us/app/matter-reading-app/id1501592184`

**This page deliberately has no price row.** Do not add one without new evidence.

| Claim on the page                                                                            | Source        |
| -------------------------------------------------------------------------------------------- | ------------- |
| Saves articles, threads, PDFs, YouTube videos, podcast episodes                              | getmatter.com |
| Runs on iPhone, iPad and web                                                                 | getmatter.com |
| Connect Gmail or use a unique Matter address; free and paid subscriptions                    | getmatter.com |
| Transcribes YouTube and podcasts to time-synced text; reads articles aloud; audio highlights | getmatter.com |
| Offline full-text search, including within an article                                        | getmatter.com |

**Why price is omitted, and what would change it.** `getmatter.com` has no
pricing page — `/pricing` and `/pricing-plans` both 404. The only first-party
figure is on the **undated** `/patron` post, in the future tense: "Matter Premium
will cost $8/month or $60/year". The App Store contradicts it and itself, listing
ten overlapping SKUs (Premium Monthly at both $7.99 and $14.99; Premium Annual
$79.99; Pro Annual at both $59.99 and $79.99; Premium $99.99; Patron $149.99),
because Apple shows legacy purchases beside current ones.

A price row becomes publishable if **any** of these appears: a dated pricing page
on `getmatter.com`; an in-app purchase list that resolves to one current monthly
and one current annual SKU; or Matter telling us directly. Tier boundaries
(what is free vs Premium) are omitted for the same reason.

## `/compare/nevarro-vs-feedly`

Source: `https://feedly.com/i/pro` — **requires a rendered browser** (see traps above).

| Claim on the page                                                                                   | Source           |
| --------------------------------------------------------------------------------------------------- | ---------------- |
| Free plan: up to 100 feeds, 3 folders, web and mobile                                               | feedly.com/i/pro |
| Pro $6/month billed annually (no promotional strikethrough shown)                                   | feedly.com/i/pro |
| Pro+ listed $12/month billed annually, shown at a promotional $8.25 first year                      | feedly.com/i/pro |
| Enterprise is quote-only ("contact our sales team")                                                 | feedly.com/i/pro |
| Feed limits: 100 free / 1,000 Pro / 2,500 Pro+ / 7,500 Enterprise                                   | feedly.com/i/pro |
| **"Follow newsletters" is a Pro+ feature**                                                          | feedly.com/i/pro |
| Pro+ adds Feedly AI: mute filters, AI Feeds, topics, de-duplication, RSS Builder, Google News feeds | feedly.com/i/pro |
| Enterprise adds team feeds/boards, Slack + MS Teams, API, SSO/SAML                                  | feedly.com/i/pro |

**The $8.25 is a promotion and will expire.** The page states the $12 list price
as the price and describes $8.25 as promotional on the date checked, so an expiry
makes the page imprecise rather than false — but re-check it first at each refresh.

**Watch this one:** "Follow newsletters" sitting on Pro+ is the single fact the
comparison turns on. If Feedly moves newsletters down to Pro or the free plan,
the `Newsletters` row and `verdictUs` both need rewriting.

---

## Claims about _our_ side that need re-checking too

A false claim about Nevarro is worse than one about a competitor — it is the one
a signing-up user discovers within a day. These are asserted on every page:

| Claim                                            | Where it is true from                                                                            | What would falsify it                                                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Free $0 / Pro $19 per month ($16 annual)         | `pricing.data.ts` `PLAN_PRICING`                                                                 | any edit to that file                                                                                                         |
| **No payment provider — Pro cannot be bought**   | `20260816141500_remove_stripe_billing`; no `stripe` dep in any `package.json`; no checkout route | billing being re-wired. **Every page says Pro-gated features are unavailable — that becomes false the moment checkout works** |
| Catalogue is **237** publications                | `packages/catalog/src/publications.json` `"count": 237`                                          | a `sync-from-seed.mjs` run. Note 659 is the _search corpus_ row count, not this                                               |
| Web only; no mobile app or extension distributed | `followups/unshipped-platform-claims.md`                                                         | an `eas.json` + a real store URL                                                                                              |
| Offline reading not supported                    | absent from `FEATURE_KEYS`                                                                       | a service-worker read path                                                                                                    |
| One-click subscribe **is not claimed anywhere**  | `assign-rungs.ts:204` — "4 acceptances in 9 attempts", and acceptance is not delivery            | a confirmed end-to-end delivery, measured                                                                                     |

---

## Review cadence, and what happens if it lapses

**Recommended: every 90 days.** That is deliberately half the 180-day threshold in
`apps/web/tests/comparisons.test.ts`, so a missed check surfaces as a scheduled
task with 90 days of slack rather than as a red build with no warning.

Two mechanisms, doing different jobs:

1. **`comparisons.test.ts` fails at 180 days.** This stops a _rebuild_ shipping a
   stale page. It does nothing about a page already deployed — the pre-rendered
   HTML sitting on disk does not re-run tests.
2. **The page hides its own pricing at 180 days.** `visibleRows()` in
   `comparisons.ts` drops **every row quoting a currency figure** — not just the
   row labelled `Price` — and `ComparePage.tsx` shows a short notice in its place.
   Because pre-rendering happens at build time, a build after the deadline emits
   the page with its prices already gone.

   Keyed on the figure rather than the label on purpose: Feedly's `Newsletters`
   row quotes the Pro+ tier because that is the entire point of the row, and a
   label-based rule would have left it behind. This is pinned by a test.

   **Verified by back-dating all four pages to `2025-01-01` and rebuilding:**
   every price disappeared from the emitted HTML — including Feedly's `$12` in
   the newsletters row — the notice appeared on all four, and the feature rows
   survived. Restoring the dates brought the prices back. Both directions were
   checked, because a suppression that cannot be shown to fire is not a control.

   **One deliberate exception.** The figures inside `droppedRows` prose survive.
   On the Matter page that is the App Store SKU list, and it is not a claim that
   Matter costs those amounts today — it is the record of _why we refuse to state
   a price_. Deleting that at 180 days would remove the reasoning that stops the
   next person filling the gap with a guess.

Both are needed. The test protects us; the suppression protects the reader. A page
more than six months unchecked shows its feature comparison — which rots far more
slowly — and says plainly that the pricing was withdrawn pending a re-check,
rather than showing a figure nobody has verified since last year.
