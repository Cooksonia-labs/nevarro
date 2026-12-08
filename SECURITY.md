# Security policy

Nevarro handles people's private reading and their inbound email, so security reports are
taken seriously and handled first.

## Reporting a vulnerability

**Please do not open a public issue, pull request or discussion for a security problem.**

Report it privately, in either of these ways:

1. **GitHub private vulnerability reporting** — on this repository, open the **Security** tab and
   choose **Report a vulnerability**.
2. **Email** — **hello@nevarroapp.com** with `SECURITY` at the start of the subject line.

Please include what an attacker can do, the steps to reproduce it, the affected component (for
example `apps/api`, `services/search`, `services/email-worker`) and the commit you tested.

## What to expect

- An acknowledgement within **3 business days**.
- An assessment, with a severity and a plan, within **10 business days**.
- A fix for the hosted service at nevarroapp.com, and a release note in this repository once
  the fix is deployed. We will credit you in that note unless you ask us not to.

We ask that you give us a reasonable time to fix the problem before disclosing it, avoid
accessing or changing other people's data, and avoid degrading the service for other users while
you test. Good-faith research that follows these rules is welcome, and we will not pursue it.

## Scope

In scope: the code in this repository, and the hosted service at `nevarroapp.com`,
`api.nevarroapp.com` and `search.nevarroapp.com`.

Out of scope: copies of Nevarro run by other people (report to whoever runs them),
denial-of-service by volume, social engineering, and reports from automated scanners with no
demonstrated impact.

## Supported versions

Only the latest commit on `main` is supported. There are no maintained release branches.

## Past reviews

[`SECURITY-REVIEW.md`](SECURITY-REVIEW.md) is the project's own adversarial review. Findings that
have been fixed are written up in full; findings that were still open when it was written are
listed by identifier and severity only, until they are fixed.

## If you run your own instance

- Generate your own `JWT_SECRET`, `EMAIL_UNSUBSCRIBE_SECRET`, inbound webhook secrets and VAPID
  keys. Never reuse values from examples or another deployment.
- `JWT_SECRET` must be identical on the API, the worker and the search service, and must be at
  least 32 random characters.
- Keep the API and search service behind exactly one trusted proxy hop, or adjust
  `apps/api/src/trust-proxy.ts`; rate limiting depends on reading the client address correctly.
- Never run `prisma/seed-demo.ts` against a production database. It creates an account with a
  published password and refuses to run against non-local hosts for that reason.
