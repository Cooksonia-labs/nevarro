# Competitor re-verification — 2026-09-13

> **Status: Reference** — every figure below was read from the competitor's own
> live page on **2026-09-13**, with the command that produced it recorded beside
> it. Nothing here is written from memory, and nothing that could not be read is
> filled in.
>
> Previous check: 2026-09-08. Next due **2026-12-12** (90 days), and the pricing
> sections withdraw themselves at 180 — see `comparison-page-maintenance.md`.

## Result in one line

**Three of four pages were already accurate. One sentence was wrong and is fixed.**
All eight recorded source URLs returned 200.

| Competitor | Published figures                                                      | Verified today     | Outcome                        |
| ---------- | ---------------------------------------------------------------------- | ------------------ | ------------------------------ |
| Meco       | $4.99/mo, $39.99/yr, 7-day trial                                       | all present        | **one correction** — see below |
| Readwise   | $9.99/mo annual · $12.99/mo · Lite $5.59 · 30 days free · 50% academic | all present        | accurate                       |
| Matter     | _price row deliberately dropped_                                       | drop still correct | accurate                       |
| Feedly     | Pro $6/mo · Pro+ $12/mo · promo $8.25 · Enterprise quote-only          | all present        | accurate                       |

---

## Meco — one correction

Source: `https://docs.meco.app/docs/meco-pro/overview`, fetched 2026-09-13.

Raw, verbatim:

> "How much does Meco PRO cost? **You can try PRO free for 7 days. After that,
> it's $39.99 USD per year. Or you can choose the monthly option with no trial
> for $4.99 a month.** Please note pricing may vary by country and platform. You
> can cancel anytime."

> "Can I try the PRO subscription to see if it's for me? Yes! We offer a **7-day
> free trial** so you can explore all Meco PRO features."

**What was wrong.** The page said _"Meco PRO at $4.99/month or $39.99/year with a
7-day free trial"_, which reads as though the trial covers both plans. It does
not — the monthly option is explicitly "with no trial". Corrected to:

> "Free tier, plus Meco PRO at $39.99/year with a 7-day free trial, or
> $4.99/month with no trial."

Small, and precisely the class of thing these pages exist not to get wrong: a
competitor reading it would have been right to object.

Also confirmed from `https://www.meco.app/` (fetched 2026-09-13), supporting rows
already published: "Meco is available on **iOS (mobile and iPad), Android** and
through our Web Reader"; "**One Tap Unsubscribe**"; "Connect **Gmail, Outlook** or
new email".

## Readwise — accurate

Source: `https://readwise.io/pricing`, fetched 2026-09-13. Prices are in the page's
own JS as billing-interval swaps:

```
$("#billing-interval-text-annual").html("$9.99 per month");    $("#charge-amount").html("$119.88");
$("#billing-interval-text-monthly").html("$12.99 per month");  $("#charge-amount").html("$12.99");
$("#billing-interval-text-annual").html("$5.59 per month");    $("#charge-amount").html("$67.08");
$("#billing-interval-text-monthly").html("$6.99 per month");   $("#charge-amount").html("$6.99");
```

> "Readwise is free for first 30 days."

> "Is there a discount for students? Yes! We offer a **50% discount to students
> and other members of academia.**"

> "What's the difference between Readwise Lite and the full Readwise? … If you
> want the full power of the web app … we'd recommend the full Readwise. **This
> plan also includes access to our own, all-in-one reading app: Reader.**"

Every published figure matches. **One nuance recorded rather than buried:** the
page states Reader comes with the full plan; it never says in so many words that
Lite excludes it. Our row says Lite "does not include it", which is the only
reading that makes the sentence meaningful, but it is an inference from an
inclusion rather than a quoted exclusion.

**Newly available and not published:** Lite billed monthly is **$6.99**. The row
does not need it and was left alone; noted so the next check does not treat it as
a change.

## Matter — the dropped price row is still the right call

Sources fetched 2026-09-13:

| URL                                       | Status  |
| ----------------------------------------- | ------- |
| `https://www.getmatter.com/pricing`       | **404** |
| `https://www.getmatter.com/pricing-plans` | **404** |
| `https://www.getmatter.com/patron`        | 200     |
| App Store listing `id1501592184`          | 200     |

`/patron`, verbatim — still future-tense and still undated:

> "Matter Premium **will cost** $8/month or $60/year and will include features
> that go beyond the basics…"

The App Store listing today, in page order — **ten** in-app purchases, which is
exactly what the published rationale says:

```
Matter Premium (Annual)   $79.99      Matter Pro (Monthly)      $12.99
Matter Premium (Monthly)   $7.99      Matter Premium            $99.99
Matter Pro (Annual)       $59.99      Matter Premium (Annual)   $79.99
Matter Premium (Monthly)  $14.99      Matter Patron Tier       $149.99
Matter Pro Weekly          $2.99      Matter Pro (Annual)       $79.99
```

Every element of the published rationale re-verified: Premium Monthly at **both**
$7.99 and $14.99; Premium Annual $79.99; **Pro Annual at both $59.99 and $79.99**;
Premium $99.99; Patron $149.99. A new subscriber cannot tell from this which price
they would pay, so the row stays dropped.

**A near-miss worth recording.** My first extraction from that page found only
four offers and none of the $7.99/$14.99/$59.99 pairs — which, taken at face
value, would have led me to "correct" an accurate page into a wrong one. The
four-result scrape was an incomplete regex, not a changed listing. A partial
extraction is not a finding; re-extract before concluding anything has changed.

## Feedly — accurate, but curl cannot see it

**`curl` returns no prices at all** from `https://feedly.com/i/pro` — they are
client-rendered. Verified by rendering the page in Chromium (Playwright) and
reading `document.body.innerText`:

```
Pro          $6  per month billed annually        1,000 feeds · Search · Notes and highlights
Pro+         $8.25 / $12  per month billed annually   "SAVE 30%"  "You're saving $45 on your first year!"
Enterprise   "To get a price estimate please contact our sales team"
Free plan    "follow up to 100 feeds and organize them into 3 folders"
```

The promotional figure renders as `$825$12` in flattened text — a struck-through
list price beside the offer price. **The arithmetic settles it:** $12/mo billed
annually is $144/yr; the page says you save $45 in the first year; $144 − $45 =
$99, which is $8.25/mo. That is the published figure, confirmed three ways.

Pro+ features confirmed for rows already published: "Mute the noise with Feedly
AI", "Deduplication", "Follow newsletters", "RSS Builder". Enterprise confirms
"Team feeds and boards", "Slack & Microsoft Teams", "API access", "SSO/SAML".

**`https://feedly.com/i/pricing` renders 272 characters and no prices** — it is not
a usable source. `https://feedly.com/i/pro` is, and is the one recorded.

## What this changes

- One sentence corrected (Meco's trial).
- `checkedOn` bumped to **2026-09-13** on all four pages. This was a single
  replace across the file, guarded by asserting it found exactly four dates — and
  it is only correct because all four were genuinely re-checked above. **If a
  future pass verifies three of four, do not repeat this shortcut:** bump the
  three by hand and leave the fourth alone. A date claiming a check nobody made
  is the exact lie the field exists to prevent, and a find-replace cannot tell
  the difference.
- The date feeds `lastmod` in the sitemap through `comparisonRoutes()`, so the
  sitemap moves with the content rather than with the deploy.

## Method, for the next person

```bash
# Static pages — Meco, Readwise, Matter
curl -s -L --max-time 30 -o out.html '<url>'
sed 's/<[^>]*>/ /g' out.html | tr -s ' \n' ' ' | grep -oE '.{80}\$[0-9]+.{80}'

# Feedly — prices are client-rendered; curl sees nothing
# Render with Playwright and read document.body.innerText
```

Read the surrounding sentence, not the bare number. Both of today's findings —
Meco's trial and Feedly's struck-through price — were invisible to a
dollar-amount regex and obvious in the sentence around it.
