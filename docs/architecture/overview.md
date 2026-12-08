# Architecture overview

Nevarro is a five-layer system. Each layer has a narrow responsibility and a defined
contract with the layer above and below it. The same shape applies whether we're
delivering an inbox view, a cost report, or a digest email — only the data flowing
through it changes.

```mermaid
flowchart TD
    A["Client<br/>React + Vite + Tailwind"] --> B["API Gateway<br/>Fastify (HTTP + auth + rate limit)"]
    B --> C["Service Layer<br/>Domain logic (inbox, cost, habits, digest)"]
    C --> D["Data Layer<br/>Prisma + PostgreSQL + Redis"]
    C --> E["Integrations<br/>Postmark, R2, BullMQ workers, OAuth, Plaid"]
    E -.events.-> C
```

## Layers

1. **Client** — React + TypeScript + Vite, styled with Tailwind. Talks to the API
   over JSON; holds session state via httpOnly cookies. Knows nothing about the
   database or third-party services directly.

2. **API Gateway** — Fastify. Handles HTTP routing, request validation (zod schemas),
   authentication, rate limiting, and logging. Does no domain logic itself; it
   delegates to the service layer.

3. **Service Layer** — Pure TypeScript modules that own the business rules: newsletter
   classification, digest assembly, cost roll-ups, reading-habit scoring. This is the
   layer that gets unit-tested heavily and stays free of HTTP and DB framework
   concerns.

4. **Data Layer** — PostgreSQL accessed through Prisma; Redis used for cache, sessions,
   and BullMQ queues. The service layer talks to data through narrow repository
   functions, not raw Prisma queries everywhere.

5. **Integrations** — Outbound and inbound adapters: Postmark Inbound (webhook in),
   nodemailer/SES (mail out), Cloudflare R2 (raw HTML storage), BullMQ workers
   (digests, unsubscribe automation), OAuth providers (Gmail, Outlook), and later
   Plaid for cost data. Integrations are isolated behind interfaces so the service
   layer can be tested without hitting external systems.

## Why this shape

- **Replaceability.** Any integration (e.g. Postmark → SES Inbound) can change without
  touching the service layer.
- **Testability.** Service-layer logic is plain functions over plain data; no HTTP or
  Prisma mocks needed for most tests.
- **Auditable boundaries.** Auth lives at the gateway; secrets and external calls live
  at the integrations layer. Nothing in the middle reaches around them.
