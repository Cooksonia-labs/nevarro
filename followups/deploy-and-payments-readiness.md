# Deploy & payments readiness

**Status: Code-ready — waiting on owner.** All application code is built, merged,
and green on `main` (`Cooksonia-labs/nevarro`). The remaining work is **account-side**
(dashboards, domains, secrets, billing) and is intentionally left for the owner
to do after testing. This note is the checklist to pick up from.

---

## 1. Deploy (Railway) — account-side

Everything code-side is done: Dockerfiles for `api`, `worker`, `web`, and
`search`; CI gating; `docs/DEPLOY.md` is the full runbook. To go live:

1. Railway → New Project → add **Postgres** + **Redis** plugins.
2. Create 4 services from this repo (`Cooksonia-labs/nevarro`), per `docs/DEPLOY.md`:
   - `api` (`apps/api/Dockerfile`), `worker` (`apps/api/Dockerfile.worker`),
     `web` (`apps/web/Dockerfile`), `search` (root dir `services/search`).
   - Set the env vars from the runbook's tables. `JWT_SECRET` **must match**
     between `api`, `worker`, and `search`.
   - api + search: Healthcheck Path `/health`. Enable "Wait for CI".
3. (Optional) **Crawl cron**: a Railway cron service running
   `python -m app.crawl.run` (root `services/search`, same env + R2 creds) to
   grow the catalog from stored issues.
4. **Domains** (when ready): `api.` / `app.` / `search.flimsi.app`. Set
   `COOKIE_DOMAIN=flimsi.app` so the session cookie works cross-subdomain.

No domain is required to test — Railway gives each service a `*.up.railway.app`
URL; set `WEB_ORIGIN` / `VITE_API_URL` / `VITE_SEARCH_URL` to those for a staging
shakeout before the real domain.

---

## 2. Payments (Stripe) — STUB / not built

Flimsi has three plans on the Pricing page (`apps/web/src/pages/marketing/Pricing.tsx`):
**Free**, **Paid**, **Group** (per-seat). None of this is wired to billing yet —
the Pricing page is presentational and the Settings "Billing" section is about
**Plaid** (reading the user's card statements for cost-intelligence), which is a
_separate_ concern from Flimsi charging the user.

When you're ready to add real billing, the intended shape (not yet implemented):

**Data**

- `User.plan` enum (`FREE | PAID | GROUP`) + `stripeCustomerId`, `stripeSubscriptionId`,
  `planStatus` (`active | past_due | canceled`), `currentPeriodEnd`. New migration.
- (Group) an `Organization`/`seat` model, or reuse a team table if one lands.

**Backend (`apps/api`)**

- `services/billing/stripe.ts` — wrap the Stripe SDK (`STRIPE_SECRET_KEY`).
- `POST /billing/checkout` — create a Checkout Session for a price id
  (`STRIPE_PRICE_PAID` / `STRIPE_PRICE_GROUP`), return the redirect URL.
- `POST /billing/portal` — Stripe Billing Portal session (manage/cancel).
- `POST /webhooks/stripe` — verify signature (`STRIPE_WEBHOOK_SECRET`), handle
  `checkout.session.completed`, `customer.subscription.updated|deleted`,
  `invoice.payment_failed` → update `User.plan` + status. Mirror the existing
  Postmark/Resend webhook-verification pattern.
- A `requirePlan('PAID')` guard for paid-only features (e.g. advanced stats,
  cost graphs — the landing page already frames "Paid when you want the cost graphs").

**Frontend**

- Pricing CTAs → `POST /billing/checkout` → redirect to Stripe.
- Settings → **Billing**: show current plan + a "Manage billing" button → portal.
  (Keep the Plaid row distinct — different feature.)
- Gate paid UI on `user.plan`; soft-paywall with an upgrade prompt.

**Secrets** (add to `.env.example` + Railway when built): `STRIPE_SECRET_KEY`,
`STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PAID`, `STRIPE_PRICE_GROUP`,
`STRIPE_PORTAL_RETURN_URL`.

**Testing**: Stripe test-mode keys + the Stripe CLI (`stripe listen --forward-to
localhost:3000/webhooks/stripe`) to exercise webhooks locally; test cards
(`4242…`). Never put live keys in the repo.

Estimated as one focused feature branch (migration + billing service + 3 routes +
webhook + UI gating + tests). Ping me to build it when you want it.

---

## 3. Other open items (from the search-engine work)

See `followups/newsletter-search-engine-loose-ends.md`. The only non-account code
item left there is optional polish (semantic weight tuning, surfacing
`signupStatus` more in the UI). Branch protection is **enabled** on `main`.
