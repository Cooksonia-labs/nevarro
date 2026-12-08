# Public beta — loose ends

**Status: Open** — narrowed to two items, both account-side. Everything that was
a code problem has been fixed; see "Closed" below.

Landed on `feat/public-beta` (3 commits): `005da4a` beta flag + paywall +
messaging, `effe707` the Claude provider seam, `bb44aea` the pricing-CTA fix.

## What shipped

- **`apps/web/src/lib/beta.ts` `BETA`** gates everything. Pricing copy (20
  locales), plan cards and the whole Stripe path stay in the tree, dormant —
  ending the beta is flipping one constant.
- **Paywall off.** The API needed no change (`PLAN_ENFORCEMENT` already defaults
  off; production refuses to boot with it on and no Stripe key). The only two
  client gates that actually withheld anything — CSV export, cost-per-read — now
  read `BETA`, as do both account-menu upgrade rows and Settings → Billing.
- **Beta is visible** on the landing (eyebrow, hero note, band in place of the
  pricing teaser, FAQ answer), in the public header, and in the app chrome
  (permanent `BetaChip` on the Home rail and inbox header, dismissible
  `BetaBanner` above the shell).
- **Feedback is one click.** `FeedbackDialog` is mounted in `HomeShell`, wired to
  the banner CTA and a new ⌘K "Send feedback"; `/home` previously had no route
  to it at all.

## Open

### 1. Nothing is actually delivered yet — the real beta blocker

DNS/MX and Postmark are still unconfigured, so no newsletter reaches a tester's
inbox. A beta tester signs up, completes onboarding and lands on an empty
reading Home. **No code change fixes this**; it is account-side. Until it's
done, testers can exercise discovery, the reader (via the seeded welcome issue)
and feedback, but not the actual product loop.

See `project_flimsi_email_delivery_model` — `dev/eml-drop/` is the local
workaround, not a beta one.

### 2. AWS provider: which surface, and SigV4

`apps/api/src/services/ai/messages-endpoint.ts` is the single seam all four
Claude callers go through. `ANTHROPIC_PROVIDER` selects `anthropic` (default,
unchanged) / `bedrock` / `aws`; URL shaping, Bedrock's `anthropic.` model-id
prefix, the OAuth beta header and the credential guards are all done and tested.
A short-term API key or auth token in `ANTHROPIC_AUTH_TOKEN` is now a complete,
working path — that was **not** true when this file was first written (see
"Closed", item 1).

Still needs a decision only the maintainer can make:

- **Which AWS surface?** _Amazon Bedrock_ (partner-operated, `anthropic.`-prefixed
  ids, feature subset — no web search/fetch, no Batches/Files/Models API) or
  _Claude Platform on AWS_ (Anthropic-operated, same-day API parity, bare ids,
  needs a workspace id). Different endpoints, different packages.
- **Which credential?** Standard AWS access keys need SigV4 signing, which means
  adding the official `@anthropic-ai/bedrock-sdk` or `@anthropic-ai/aws-sdk`
  client to resolve the credential chain and sign. Hand-rolling SigV4 would be
  unverifiable without live credentials, so it hasn't been.

Note the streaming path (`services/ask/service.ts`) parses SSE off a raw
`ReadableStream`; moving to an SDK client changes that code and the `fetchImpl`
injection four test suites depend on. Deliberate work, not a drive-by.

## Closed

1. **The AWS credential enabled nothing.** `isSummaryConfigured`,
   `isAskConfigured`, `isInsightsConfigured` and the insights worker all checked
   `ANTHROPIC_API_KEY` alone, so a correct AWS deployment would have had a
   working transport, a valid credential, and every AI feature silently off. All
   four now go through `hasModelCredential`.
2. **A bearer token to the first-party API 401s** without
   `anthropic-beta: oauth-2025-04-20`. Added for that provider only.
3. **The beta banner never reached `/inbox`** — mounted now, which exposed a
   latent `fixed ... top-14` in the discover overlay that assumed the header was
   the first thing on the page. Anchored to the content row instead.
4. **Misconfiguration now fails at boot**, not at the first AI request:
   `loadConfig` rejects an AWS provider with no `AWS_REGION`, and rejects both
   credentials at once (which the API refuses as an auth error).
5. **Authed a11y runs clean** — 23/23, both themes, covering the banner and the
   fifth guide beat. Running it found a real serious `color-contrast` failure:
   `.click()` parks the pointer on a rail button, its `group-hover` tooltip fades
   in, and the audit fired mid-fade. Pre-existing; the spec now parks the pointer
   off-rail first.
6. **Visual baselines rebuilt** — all 44, plus `home-beta-{light,dark}`.

### The baseline trap worth remembering

`--update-snapshots` will not refresh a stale baseline that still _passes_.
`maxDiffPixelRatio: 0.01` on a 900×1400 canvas tolerates ~12,600 changed pixels
— enough to hide the whole BETA chip, two missing rail icons, and the switch
from initial-avatars to real logos. The set had drifted to where some baselines
showed the chip and some didn't, and `inbox-densities` / `login` / `signup` were
stale too, from changes long before the beta. **Deleting the PNGs and
regenerating is the only way to force a refresh**; a bare `test:visual:update`
silently leaves the rotten ones in place.

### Not doing: hiding the Assistant rail entry

An earlier revision of this file suggested hiding it because the space "renders
nothing". That was wrong on two counts. `AssistantSpace` renders a live ask bar
plus honest "Soon" cards and invents no results, and with the credential guard
fixed the ask bar actually works the moment a credential is set. Hiding it would
remove a working feature.

## Not done on purpose

- `pricing.copy.ts`, `PlanCards`, Stripe and the billing routes are **not**
  deleted — all dormant behind `BETA`.
- `/pricing` stays routable, just unlinked from the nav and carrying a beta
  notice. Deleting the route would take 20 locales of copy, the i18n parity
  test, the axe entry and eight visual baselines with it.
- `/waitlist` untouched (`WAITLIST_COUNT = 0`, already unlinked) — an open beta
  doesn't need it.
- Mobile and the extension have no plan gating and aren't part of a web beta.
