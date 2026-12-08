# Collections — the editorial standard and the refresh plan

> **Status: Reference** — written 2026-09-13, when all five collections were read
> end to end. **Next review due 2027-09-13**, and that deadline is not only
> written here: past it the pages stop claiming a year on their own.
>
> Two pieces this file describes ship alongside it and are not on `main` yet:
> the `method` field and its rendering (#607), and `reviewedAt` + the expiry
> (#608). The shortfall table below is generated from `main` and is true today.

## Why these pages get their own standard

A "best of" page is the easiest thing in this effort to do badly, because the bad
version is indistinguishable from the good one at a glance: a headline, a
numbered list, some links. A category sorted by an arbitrary field under a "best"
headline is thin content that also makes a claim it has not earned — worse than
the category page it duplicates, because the category page at least does not
pretend.

Three things separate these from that, and all three are enforced by
`apps/web/tests/collections.test.ts` rather than by intent:

1. **A reason per entry that differentiates it within its own list.** "It is a
   good AI newsletter" on a page of AI newsletters says nothing. Two entries
   sharing a reason means the list was filled, not written.
2. **A stated selection method the reader can evaluate.** "We ranked by our
   internal score" is not one. It also has to be true — there is no score behind
   these lists, so every method says hand-picked.
3. **Nothing published that the data does not support.** No readership numbers,
   prices, ratings or cadence claims.

## The five collections

All five were read end to end on **2026-09-13**. Entry counts are usable
(indexable) entries, which is what the page renders.

| Collection                                                                           | Entries | Selection method, in short                                                                                                                    | Reviewed   |
| ------------------------------------------------------------------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| [`/best/ai-newsletters`](https://nevarroapp.com/best/ai-newsletters)                 | 8       | Hand-picked. AI as the main subject, signup page checked, a specific reason written. **Ordered most technical → friendliest.**                | 2026-09-13 |
| [`/best/technology-newsletters`](https://nevarroapp.com/best/technology-newsletters) | 5       | Hand-picked. The technology industry as the main subject. **Ordered by job: analysis, reporting, aggregation.**                               | 2026-09-13 |
| [`/best/business-newsletters`](https://nevarroapp.com/best/business-newsletters)     | 9       | Hand-picked. Business as the main subject. **Not a ranking**; the two daily digests sit together so a reader picks one.                       | 2026-09-13 |
| [`/best/finance-newsletters`](https://nevarroapp.com/best/finance-newsletters)       | 7       | Hand-picked. Explains mechanics rather than narrating prices — that criterion is why the list is short. Money Stuff leads; the rest unranked. | 2026-09-13 |
| [`/best/startup-newsletters`](https://nevarroapp.com/best/startup-newsletters)       | 6       | Hand-picked. Written _for_ founders and operators rather than about them. The two operator-written picks lead; the rest unranked.             | 2026-09-13 |

**Why these five and not others:** they are the categories with enough indexable
publications to fill a list, minus `engineering`. See the shortfall below.

## What triggers a refresh

Any one of these, not a calendar alone:

- **An entry stops being indexable.** Its signup URL stops resolving, or its
  editorial is removed. The page drops it automatically (`collectionEntries`
  filters), so the visible failure is a list quietly getting shorter — and if it
  falls under `MIN_COLLECTION_ENTRIES` the whole page unpublishes. Worth
  checking after any catalog sync.
- **A publication on a list shuts down, is acquired, or changes what it is.** The
  reason text is then wrong in a way no test can see, because it is a claim about
  the world rather than about our data.
- **A category crosses the threshold** and could support a list that does not
  exist (today: `engineering`).
- **Twelve months**, whichever comes first.

## If the refresh lapses

**The page stops claiming a year, by itself.** `reviewedAt` older than
`COLLECTION_REVIEW_MAX_AGE_DAYS` means `collectionMeta` emits
"The best AI newsletters — Nevarro" instead of "…in 2026 — Nevarro".

This is deliberate in three ways:

- **The title is the dangerous part.** "in 2026" asserts that somebody looked at
  the list during 2026. If nobody has, that is the most confident thing on a
  stale page, and nothing else about the page looks any different.
- **The page still publishes and stays in the sitemap.** A list nobody has
  re-read is not thereby wrong; it is just not something we can date. Withholding
  it would punish readers for our process.
- **It is code, not a promise in this file.** A rule written only here is a rule
  nobody runs. Bumping `reviewedAt` — which means re-reading every entry, not
  editing a typo — is what brings the year back.

It also makes `COLLECTION_YEAR` safe to bump. Before, bumping it silently
re-dated all five lists whether or not anyone had re-read them.

## Which categories cannot support a collection

Generated from the catalog, not typed:

```
COLLECTION_COVERAGE_OUT=/tmp/collection-coverage.txt \
  pnpm --filter @nevarro/web exec vitest run tests/collection-coverage.test.ts
```

Output at the commit that ships this file:

```
threshold: 5 indexable publications
collections defined: 5, published: 5

CAN SUPPORT A COLLECTION (6)
  engineering     13 indexable of  59
  business         9 indexable of  27
  ai               8 indexable of  55
  finance          7 indexable of  32
  startups         6 indexable of  28
  tech             5 indexable of  24

FALL SHORT (18 of 24)
  culture          2 indexable of  13
  design           2 indexable of  16
  economics        1 indexable of   5
  news             1 indexable of  61
  politics         1 indexable of   9
  books            0 indexable of   6
  crypto           0 indexable of  47
  food             0 indexable of  10
  gaming           0 indexable of   4
  history          0 indexable of   5
  marketing        0 indexable of  10
  media            0 indexable of   5
  music            0 indexable of   9
  productivity     0 indexable of   5
  science          0 indexable of   9
  space            0 indexable of   5
  sports           0 indexable of  13
  travel           0 indexable of  22
```

### What that table actually says

**`engineering` is the next collection.** 13 indexable publications — more than
any category including the five that already have lists — and no page. It is the
obvious sixth and the only one that needs no new editorial to start.

**The constraint is editorial coverage, not catalog size.** `crypto` holds 47
publications and can support nothing; `news` holds 61 and yields one. Both are
large and almost entirely un-editorialised. A category only becomes eligible when
someone writes editorial for five of its publications and their signup URLs
resolve — so "we have lots of X" is never a reason to expect an X collection.

**18 of 24 listable categories fall short**, and 13 of those have **zero**
indexable publications. Those categories still have directory pages; they just
cannot carry a "best of" claim, and they are `noindex` for the same reason.

## Rules that are enforced, so nobody has to remember them

| Rule                                                           | Where it fails                                       |
| -------------------------------------------------------------- | ---------------------------------------------------- |
| Every entry has a reason specific to that entry                | `collections.test.ts`                                |
| Every collection states a selection method, ≥120 chars, unique | `collections.test.ts` (#607)                         |
| No method implies a ranking algorithm; all say hand-picked     | `collections.test.ts` (#607)                         |
| No readership / price / rating claim in any reason or intro    | `collections.test.ts` `BANNED`                       |
| No year in any slug                                            | `collections.test.ts`                                |
| A stale review drops the year from the title                   | `collections.test.ts` (#608)                         |
| A collection under 5 usable entries does not publish           | `collections.test.ts`, `collection-coverage.test.ts` |
| Every entry links to a publication page that exists            | `collections.test.ts`                                |

## Known judgement calls

Recorded because they were decisions, not oversights.

- **"and priced like it"** was removed from The Information's reason (#607). The
  catalog holds no price data of any kind, so it was a factual claim the data
  does not support — the `BANNED` price pattern misses it only because it
  requires a digit.
- **"good value if two of the writers land for you"** (Every) and
  **"independently reported with FT backing"** (Sifted) were **kept**. The hard
  limit targets checkable metrics — the ratings, counts, prices and cadence the
  brief enumerates. Read maximally strictly it would ban all descriptive
  editorial, which is the entire point of these pages. If that reading is wrong,
  these two are where to start.
