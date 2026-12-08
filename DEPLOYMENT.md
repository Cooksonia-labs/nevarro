# DEPLOYMENT — what it takes to make Nevarro live

> **This file is a pointer.** The deployment runbook lives at
> [`docs/DEPLOY.md`](docs/DEPLOY.md), and the owner's day-by-day launch
> sequence at [`docs/GO-LIVE.md`](docs/GO-LIVE.md).
>
> It used to be a near-duplicate of `docs/DEPLOY.md`, and the two drifted: this
> copy told you to point Railway's healthcheck at `/health`, which answers 200
> with a dead database — the exact failure `/ready` exists to catch. Three
> documents describing one deployment is how that survives. One does not.

## Where to look

| I want to…                                   | Read                                                             |
| -------------------------------------------- | ---------------------------------------------------------------- |
| **Do the deploy right now, in order**        | **[`docs/DEPLOY-NOW.md`](docs/DEPLOY-NOW.md) — start here**      |
| Set up the Railway project and its services  | [`docs/DEPLOY.md`](docs/DEPLOY.md)                               |
| Work through launch day by day               | [`docs/GO-LIVE.md`](docs/GO-LIVE.md)                             |
| Know what is ready and what is still blocked | [`docs/DEPLOYMENT-READINESS.md`](docs/DEPLOYMENT-READINESS.md)   |
| Configure the search index                   | [`docs/TYPESENSE.md`](docs/TYPESENSE.md)                         |
| Activate the AI surfaces                     | [`docs/AI_ACTIVATION.md`](docs/AI_ACTIVATION.md)                 |
| Understand inbound mail                      | [`docs/RECEIVING-NEWSLETTERS.md`](docs/RECEIVING-NEWSLETTERS.md) |

The "Connect Stripe" row that used to sit in this table pointed at
`docs/runbooks/connect-stripe.md`, which **#369 deleted along with the billing
code**. It had been a dead link since. There is no payment provider to connect,
and `PLAN_ENFORCEMENT` is coerced to `false` at config-parse time.

The per-service Railway configuration is committed as `railway.json` beside each
service — see the table in `docs/DEPLOY.md`.
