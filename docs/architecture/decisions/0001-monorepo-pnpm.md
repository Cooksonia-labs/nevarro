# ADR 0001 — Use pnpm workspaces (not Nx or Turborepo) for the monorepo

- **Status:** Accepted
- **Date:** 2026-05-17

## Context

Nevarro is a monorepo with at least two deployable apps (`apps/api`, `apps/web`) and a
forthcoming shared types package (`packages/shared-types`). We need a way to manage
multiple TypeScript packages, share dependencies efficiently, and run scripts across
workspaces.

The realistic choices today are:

- **pnpm workspaces** — plain package manager, no extra orchestrator.
- **Nx** — full task runner / generator framework on top of a package manager.
- **Turborepo** — task pipeline + remote cache, lighter than Nx, on top of a package
  manager.

## Decision

Use **pnpm workspaces** alone, with no Nx or Turborepo for now.

## Rationale

- **Right-sized.** Phase 1 has two apps and one (future) shared package. Nx and Turbo
  are designed for repos with many packages, complex dependency graphs, and CI cache
  pressure — none of which we have. Adding either now is solving a problem we don't
  have.
- **Lower learning curve.** pnpm workspaces is just `package.json` + a workspace file.
  No generators, no project graph, no opinionated `nx.json` to maintain. Anyone who
  knows npm can navigate the repo.
- **Fast enough.** pnpm's content-addressable store already gives us disk-efficient
  installs and good cold-cache performance. Until CI times become a real bottleneck,
  Turbo's remote cache is overkill.
- **Reversible.** Both Turborepo and Nx can be layered on top of a pnpm workspace
  later without restructuring the repo. The cost of waiting is low; the cost of
  premature adoption is config sprawl.
- **One source of conventions.** `CLAUDE.md` already documents commit, branch, and
  command conventions. Adding Nx generators would create a second, competing source.

## Consequences

- Cross-workspace scripts run via `pnpm -r` or per-workspace npm scripts; we accept
  that there is no task graph or remote cache.
- If we hit any of these triggers, revisit this ADR:
  1. More than ~5 packages with non-trivial inter-dependencies.
  2. CI times dominated by re-running unchanged work.
  3. Need for code generation / scaffolding beyond what a few scripts can do.
- A follow-up ADR will record the migration if/when we adopt Turborepo or Nx.
