# The landing page promises a mobile app and a browser extension that are not distributed

**Status: Open** — `en` fixed 2026-09-08; 19 locales still carry the claim.

## What was wrong

`apps/web/src/pages/marketing/feature-showcase.tsx`, under the heading
**"Everywhere you read"**, told every visitor:

> The full web app, a native-feel iOS & Android app, a Chrome / Firefox
> clipper, and a daily digest on your schedule.

Neither the mobile app nor the extension is distributed:

- `apps/mobile` has **no `eas.json`**. `docs/mobile-app.md` §"Shipping" lists
  `eas build:configure` as step 2 of a sequence nobody has run, and there is no
  `apps.apple.com` or `play.google.com` URL anywhere in the repo.
- `apps/extension` has a manifest and builds, but is not on the Chrome Web Store
  or addons.mozilla.org — again, no store URL anywhere in the repo.

Both exist as code. Neither is something a visitor can get. Under a heading
that says "Everywhere you read", naming them is telling someone they can.

## Why it mattered enough to fix mid-flight

This was dormant-ish while the page was client-rendered — a crawler that did not
execute JavaScript never saw it. Pre-rendering (#563/#564) put it into the served
HTML, so it became a published promise and a search-result snippet. It was found
while building the `/compare/nevarro-vs-meco` page, where the same claim would
have gone into a table against a competitor that genuinely ships iOS, Android
and web — the kind of inaccuracy a competitor corrects in public.

## What was changed

`en` now reads:

> The full web app in any browser, plus a daily digest on your schedule. Native
> mobile apps and a browser clipper are in development.

## Still open

The other **19 locales** carry the original wording. Same shape as
`followups/pricing-meta-locale-drift.md`: a bulk i18n edit wants a
parse-and-regenerate pass rather than 19 hand edits, and it wants doing once.

There is also a second-order question worth deciding rather than drifting into:
**when the mobile app or the extension does ship, who updates this string?**
Nothing currently connects "is it in a store" to "does the marketing say so".
A test asserting the copy only names a platform that has a store URL recorded
somewhere in the repo would close that, and would have caught this.

## Related

- `followups/pricing-meta-locale-drift.md` — the same class of problem in
  `PRICING_META`, found the same way.
