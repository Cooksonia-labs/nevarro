# Phase 1 — Foundations

> Status: in progress. This document is a stub; fleshed out as each step lands.

Phase 1 establishes the scaffolding that every later phase builds on: monorepo layout,
Fastify + Postgres + Prisma backend, React + Vite frontend, auth, an inbound-webhook
stub, dev tooling, and CI. **No newsletter feature logic ships in Phase 1.**

## Steps

1. **Project conventions** — `CLAUDE.md`, `README.md`, dotfiles, architecture overview,
   first ADR. _(this step)_
2. _TBD — scaffolding, tooling, etc. Filled in as the plan firms up._

## Explicitly NOT in Phase 1

- Newsletter ingestion / classification
- Digest generation
- Cost intelligence
- Reading-habit analytics
- TTS, recommendations, OAuth provider scanning
- Mobile, social sharing, Plaid

These belong to Phase 2 and Phase 3 — see [`PHASE_2.md`](PHASE_2.md) and
[`PHASE_3.md`](PHASE_3.md).
