# Nevarro

## Product brief

_The short, true summary of this product. Rhynia reads it to write outreach emails, so every line here must stay true. Do not promise anything that is not listed under "What it does today"._

- **What it is:** Nevarro, a newsletter reader and discovery app. Subscribe inside Nevarro and issues arrive in a calm reading inbox, not your personal email.
- **Who it is for:** people who read many newsletters.
- **The problem:** newsletters crowd the personal inbox, leak your address and are hard to find, read and cancel.
- **What it does today:** newsletter discovery and one-click subscribe; a separate delivery address with an alias per subscription; a long-form reader (themes, table of contents, footnotes); one-click unsubscribe; reading stats; what your paid newsletters cost; shareable Stacks; daily digest and weekly saved email; optional Ask (answers from your own newsletters, with citations).
- **Not built or not proven yet:** the browser extension and the mobile app are in development and not in any store.
- **Status:** live at nevarroapp.com.
- **Price:** free, every feature for every account. Open source (AGPL-3.0); you can host your own copy.
- **Never say:** that there is a paid plan, or that the extension or mobile app can be installed from a store.
- **Website:** https://nevarroapp.com

**A newsletter reader and discovery app.** Subscribe to newsletters inside Nevarro and their
issues arrive in a calm reading inbox instead of your personal email.

[![CI](https://github.com/Cooksonia-labs/nevarro/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Cooksonia-labs/nevarro/actions/workflows/ci.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

Nevarro is free and open source. The hosted version runs at **[nevarroapp.com](https://nevarroapp.com)**,
and every feature is available to every account. You can also run your own copy.

![The Nevarro reading Home](docs/screenshots/home.png)

---

## Features

- **Discovery.** Search a catalogue of newsletters by topic or name and subscribe in one click.
- **A focused inbox.** Each account gets its own delivery address, with a separate alias per
  subscription, so you can see which publication leaked your address. Issues are grouped by day
  and sorted by what you actually open.
- **A reader built for long-form.** Light, dark, sepia and high-contrast themes, a table of
  contents, adjustable width and type size, footnote popovers and an image lightbox.
- **One-click unsubscribe.** Tries the publisher's one-click unsubscribe, then their unsubscribe
  address, then their page.
- **Reading stats.** Streaks, time per issue, top senders and a day-by-hour heatmap.
- **What your newsletters cost.** Spend across paid subscriptions, cost per read, and the ones
  you pay for but never open.
- **Stacks.** Named, shareable lists of newsletters on one subject.
- **Daily digest** on your schedule, plus a weekly email of what you saved.
- **Ask** (optional, needs an AI provider key). Questions answered from your own newsletters,
  with citations.
- **Web app, browser extension and mobile app** sharing one API client. The extension and mobile
  app are in development and not yet in any store.

| Home                                          | Reader                                      | Discovery                                    |
| --------------------------------------------- | ------------------------------------------- | -------------------------------------------- |
| ![Home, dark](docs/screenshots/home-dark.png) | ![Reader](docs/screenshots/home-reader.png) | ![Discovery](docs/screenshots/discovery.png) |

---

## Quick start (local development)

You need **Node 20+**, **pnpm 9** (`corepack enable`) and **Docker** with Compose v2.

```bash
git clone https://github.com/Cooksonia-labs/nevarro.git
cd nevarro
pnpm start:local
```

That one command copies the env templates, starts Postgres, Redis, Typesense and MinIO in
Docker, applies migrations, seeds a demo account, runs the API and web app, and opens
<http://localhost:5173>. Log in as `demo@nevarroapp.com` / `demo-password-1234`. `Ctrl+C` stops
everything.

Prefer the steps one at a time:

```bash
pnpm install
cp .env.example .env && cp .env.example apps/api/.env
docker compose up -d
pnpm db:migrate:dev
pnpm --filter @nevarro/api db:seed:demo   # optional demo data
pnpm dev                                  # API on :3000, web on :5173
```

AI features run against a built-in fake provider in development (`AI_PROVIDER=fake`), so no
API key is needed to see every screen.

## Self-hosting

Nevarro runs as four containers (API, background worker, web, search) plus Postgres, Redis,
S3-compatible object storage and, optionally, Typesense. Receiving real newsletters needs a mail
domain you control. The full guide, with the required environment variables, is in
**[docs/SELF-HOSTING.md](docs/SELF-HOSTING.md)**.

---

## How it is built

| Part                    | Stack                                                                  |
| ----------------------- | ---------------------------------------------------------------------- |
| `apps/api`              | Node 20, TypeScript, Fastify, Prisma, PostgreSQL 16 + pgvector, BullMQ |
| `apps/web`              | React, Vite, Tailwind CSS, TanStack Query, served by Caddy             |
| `apps/mobile`           | Expo (React Native)                                                    |
| `apps/extension`        | Manifest V3 browser extension (Chrome and Firefox)                     |
| `services/search`       | Python, FastAPI, Typesense                                             |
| `services/email-worker` | Cloudflare Worker that relays inbound mail to the API                  |
| `packages/*`            | Shared API client, React hooks, UI kit, email templates, catalog       |

```mermaid
flowchart LR
    P[Publishers] -->|email| W[Email worker]
    W --> API[API · Fastify]
    API --> DB[(Postgres)]
    API --> Q[(Redis · BullMQ)]
    Q --> WK[Worker]
    WK --> S3[(Object storage)]
    Web[Web app] --> API
    Web --> SR[Search service]
    Mobile[Mobile app] --> API
    Ext[Extension] --> API
```

The architecture tour — data model, how a newsletter arrives, ranking, the AI provider layer,
security posture and testing — is in **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

## Common commands

| Command                        | What it does                              |
| ------------------------------ | ----------------------------------------- |
| `pnpm dev`                     | API and web dev servers                   |
| `pnpm test`                    | Every workspace's Vitest suite            |
| `pnpm lint` / `pnpm typecheck` | ESLint and TypeScript across the monorepo |
| `pnpm format`                  | Prettier                                  |
| `pnpm db:migrate:dev`          | Apply Prisma migrations locally           |
| `pnpm db:studio`               | Open Prisma Studio                        |

The API tests need Postgres and Redis running (`docker compose up -d`). The search service has
its own Python test suite; see [services/search/README.md](services/search/README.md).

---

## Contributing

Bug reports, fixes and ideas are welcome. Read **[CONTRIBUTING.md](CONTRIBUTING.md)** first: it
covers the branch and commit conventions, the checks CI runs, and the project's design rules.
Everyone taking part agrees to the [Code of Conduct](CODE_OF_CONDUCT.md).

Found a security problem? Please don't open a public issue. See **[SECURITY.md](SECURITY.md)**.

## Licence

Copyright © 2026 Cooksonia and contributors.

Nevarro is free software: you can redistribute it and/or modify it under the terms of the
**GNU Affero General Public License, version 3** ([LICENSE](LICENSE)). If you run a modified
version as a network service, the AGPL requires you to offer its source code to your users; the
app's footer and account menu link to the source, so point `SOURCE_REPO_URL`
(`apps/web/src/lib/paywall.ts`) at your fork.

The Nevarro name and logo are trademarks and are not licensed under the AGPL; see
[TRADEMARKS.md](TRADEMARKS.md). The newsletter catalog lists third-party publications; see
[packages/catalog/DATA-NOTICE.md](packages/catalog/DATA-NOTICE.md).
