# Open-source release — steps only an operator can take

> **Status: Open.** The code for the open-source release is done. These steps
> change live infrastructure or need a decision, so they were not taken from the
> repository.

## Before merging the release

1. **Analytics key.** The PostHog project key left `index.html`; analytics now
   load only when the web build is given `VITE_POSTHOG_KEY` (and optionally
   `VITE_POSTHOG_HOST`). Set both as **build** variables on the `web` service
   before the release deploys, or nevarroapp.com reports nothing from then on.
   Rebuild — `VITE_*` values are baked in at build time.
2. **Terms of Service.** The Billing section and a new "Open-source software"
   section were rewritten for the free, AGPL release (English and French;
   `LAST_UPDATED` 2026-12-08). Have them reviewed before they go live.
3. **Demo account.** Confirm production has no account for the local-dev demo
   credentials documented in the README (`demo@nevarroapp.com`, and the older
   `demo@flimsi.app`). Those credentials are public by design for local use.

## Session signing keys (SECURITY-REVIEW F-8)

The code ships; it takes effect only when keys are deployed. Follow
[docs/SELF-HOSTING.md](../docs/SELF-HOSTING.md) → "Session signing keys":

1. `pnpm --filter @nevarro/api jwt-keygen`; set `JWT_SIGNING_KEY` on `api` and
   `worker` (leave `JWT_ACCEPT_HS256=true`).
2. Set `JWT_PUBLIC_KEY` on `search` and remove its `JWT_SECRET`.
3. After the longest-lived HS256 token has expired (90 days covers extension
   tokens), set `JWT_ACCEPT_HS256=false` on `api` and `worker`.

## Not in this file

Two remaining security items concern deployed credentials and repository
settings. They are tracked privately and are not listed here.
