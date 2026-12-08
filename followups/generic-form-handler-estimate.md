# What a generic form handler would take (estimate — nothing built)

**Status: Reference** — measured 2026-08-31. This is a scoping estimate, not a
proposal that anything be built. It exists so the decision is made on numbers
rather than on the absence of a number.

## Why this question exists

The signup engine has handlers for exactly two providers (Substack, Ghost) =
**64/245 = 26.1%** of the catalog. The largest remaining block is `custom` at
**155/245 = 63.3%**, and it has been described as structurally unreachable
because "`custom` has no shared endpoint by definition".

That is true and also misleading. There is no shared _API_, but most of these
publishers do have an ordinary HTML signup form. The earlier failure table
recorded **"form we can't parse: 0 — there is no form parser"**, which reads as
"impossible" when it actually means **unbuilt**. This measures which.

## Method

One ordinary `GET` per signup page — exactly what a browser does on a visit.
**Nothing was submitted.** Deterministic sample (every 2nd `custom` row, fixed
stride, no RNG), so the figure is reproducible. Each page classified by whether a
`<form>` containing an email input is present in the raw HTML, whether a CAPTCHA
marker sits _inside that form_, and whether the page is client-rendered.

**Sample: 78 of 155.**

## Results

| verdict                                | n      | %         |
| -------------------------------------- | ------ | --------- |
| **submittable email form in raw HTML** | **36** | **46.2%** |
| no email field found                   | 17     | 21.8%     |
| blocked / error (403, 404, 429)        | 7      | 9.0%      |
| CAPTCHA inside the signup form         | 7      | 9.0%      |
| email input outside any form           | 5      | 6.4%      |
| needs a browser (SPA-rendered)         | 3      | 3.8%      |
| fetch failed / timeout                 | 3      | 3.8%      |

**Headline: ~46% of `custom` publishers expose a form a generic HTTP handler
could find — roughly 72 of 155, or ~29% of the whole 245-row catalog.**

### Correcting my own first number

A first pass grepped the whole document for `recaptcha|hcaptcha|turnstile` and
reported **33.3% CAPTCHA**. Scoping the check to the form that actually contains
the email input gives **9.0%**. Nineteen of 78 were site-wide bot scripts or
contact-form widgets that have nothing to do with newsletter signup — a **3.7×**
overcount. The whole-page figure is retained above only as the contrast.

## Does it need a headless browser?

**No, not for a first cut.** Only 3.8% are SPA-rendered. Plain HTTP covers ~96%
of the reachable set, so a browser is a later optimisation for a small tail, not
a prerequisite. That materially changes the cost: no Chromium in the signup path,
no per-signup browser lifecycle, no memory ceiling.

(The worker image already carries Playwright for the unsubscribe engine, so the
capability exists if the tail is ever worth chasing.)

## What building it would actually involve

Reusable today:

- `utils/net-guard.js` `fetchPublicUrl` — SSRF guard revalidated on every
  redirect hop; `readCapped` for the body. Same shape as the RFC 8058
  unsubscribe POST, which is the closest existing precedent.
- The **confirmation loop** already closes the double opt-in that follows a
  successful submit. These compose: the handler gets the signup _submitted_, the
  loop completes it. Neither is much use alone for `custom`.

New work, roughly in order of nastiness:

1. **Form discovery** — pick the form containing the email input. Easy.
2. **Hidden-field carry-through** — CSRF tokens, nonces, publication ids. Needs a
   cookie jar, since a token is usually bound to the session that served the page.
3. **Honeypots** — decoy fields that must be left empty. Filling one silently
   flags the submit as a bot. Invisible to a GET-only probe.
4. **Per-publisher failure classification** — a 200 does not mean subscribed.
   Without this the handler fails the exact way `signup.py` already can: silently.
5. **Rate limiting / reputation** — see the caveat below.

## Three things this estimate does not tell you

1. **"A form is present" is not "a submit succeeds."** Everything above is
   inferred from a GET. Honeypots, CSRF binding and server-side validation are
   only observable by actually POSTing. **Measuring that means submitting real
   signups to real publishers**, which is a side effect with consequences — it
   should be a small, deliberate, consented sample, not a 155-row sweep.
2. **The 9% blocked figure is partly _where it ran_.** This was measured from a
   laptop. The repo's own record notes `morningbrew.com/feed` returns 403 to a
   laptop and 200 from Railway. Three of the seven blocks are 403s and one is a 429. Re-running from the `search` container would likely improve it — that was
   not possible here (`railway run` executes locally; `railway ssh` is denied by
   the permission classifier).
3. **ToS.** Automated submission to a publisher's form is a different posture
   from calling a documented subscribe API. Worth a deliberate decision rather
   than an engineering default.

## The number to decide on

Handler coverage today: **26.1%**. With a generic HTML form handler at the
measured hit rate: **~55%** of the catalog. That is the size of the prize, before
discounting for submit failures that only a real POST would reveal.
