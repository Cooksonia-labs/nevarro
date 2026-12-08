# `apps/web` tests and e2e specs are in no tsconfig — nothing typechecks them

**Status: Open** — found during a loose-end audit, 2026-08-30. Not previously
documented anywhere, which is the main reason to write this down.

## The gap

`apps/web`'s `typecheck` is `tsc -b --noEmit`, which builds two referenced
projects:

- `tsconfig.app.json` — `"include": ["src"]`
- `tsconfig.node.json` — `"include": ["vite.config.ts"]`

That is the whole surface. Everything else in `apps/web` is outside **every**
tsconfig and is therefore never typechecked:

- ~100 Vitest files under `apps/web/tests/`
- every Playwright spec (`e2e/`, `e2e-a11y/`, `e2e-visual/`)
- the four `playwright*.config.ts`, `lighthouserc.cjs`, `tailwind.config.js`
- `apps/web/scripts/*.mjs`

Lint does not compensate: `eslint.config.js` turns
`@typescript-eslint/no-explicit-any` **off** for `**/tests/**` and `**/e2e/**`.

Note this is **not** the `files: []` no-op trap documented in `docs/DEPLOY-NOW.md`
— `tsc -b` does resolve and build both referenced projects. The projects simply
don't cover the test tree.

## Why it wasn't fixed in the same pass

`apps/api` has the same shape and handled it explicitly: `tsconfig.test.json`
exists with a comment saying it is deliberately not wired into `typecheck`
because it fails on pre-existing errors. `apps/web` has no equivalent file and
no comment — so the size of the fallout is unknown until the project is created
and run, and that is its own task rather than a rider on a loose-end sweep.

The related, already-documented debt: `apps/api`'s `typecheck:tests` script
exists, is wired to nothing, and the comment in `apps/api/tsconfig.test.json`
records 83 pre-existing errors. It is now **90** — the debt is growing while the
gate is off.

## Safe resume sequence

1. Add `apps/web/tsconfig.test.json` mirroring `apps/api/tsconfig.test.json`
   (include `tests`, `e2e*`, the configs; pull in vitest + playwright types).
2. Run it and count. Triage: fix, or record the count in a comment the way
   `apps/api` does, so the number is at least visible.
3. Wire it into `typecheck` only once it is green — a gate that is known-red is
   worse than none, because it trains people to ignore the output.
4. Same for `apps/api`'s existing `typecheck:tests` (90 errors).
