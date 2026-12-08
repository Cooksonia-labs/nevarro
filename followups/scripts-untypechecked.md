# `apps/api/scripts/` was never typechecked — two scripts do not compile

**Status: Open (2026-09-07)** — the gap is closed for every script except two,
which are excluded by name and listed below.

## What was wrong

`apps/api/tsconfig.json` has `"include": ["src/**/*", …]`. Everything under
`apps/api/scripts/` therefore sat outside the compiler's view, and
`pnpm typecheck` reported success without having looked at a single line of it.
These are one-shot operational scripts run **by hand against production**, which
is the worst place for the compiler to be silent.

Noticed while adding `scripts/hydrate-thin-issues.ts` (article hydration): the
plan called for typechecking the new script explicitly, and doing that meant
building a config that could see the directory at all.

## What was done

`apps/api/tsconfig.scripts.json` + `pnpm --filter @nevarro/api typecheck:scripts`.
It extends the main config and adds `scripts/**/*`.

Switching it on for the first time surfaced **6 errors across 2 files**, all
pre-existing and unrelated to the hydration work:

| Script                             | Errors | What                                                                                                                                                                                                 |
| ---------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/gemini-smoke.ts`          | 4      | `Citation` no longer has a `domain` property (lines 44, 58); the `CorpusEdition[]` it builds no longer matches (68); `AskGenerationInput` gained/changed a field (97). The Ask types moved under it. |
| `scripts/recheck-blocked-feeds.ts` | 2      | Unchecked array indexing under `noUncheckedIndexedAccess` — `Object is possibly 'undefined'` (95) and `number \| undefined` not assignable to `number` (104).                                        |

They are **excluded by name** in `tsconfig.scripts.json`, with the reasons
inline, rather than fixed here — the hydration change must not bundle an
unrelated repair, and a narrower `include` would have hidden them instead of
recording them.

## Still open

1. Fix the six errors and delete the two `exclude` entries. `recheck-blocked-feeds.ts`
   looks like a five-minute fix; `gemini-smoke.ts` needs someone to decide what
   the script is still supposed to assert now that the Ask types have moved.
2. **`typecheck:scripts` is not wired into `pnpm typecheck` or CI.** Deliberate
   for now — turning it on while two files fail would red-bar `main`. Wire it
   into the root `typecheck` script in the same change that empties the exclude
   list, or the gate goes back to being decorative.

## Safe resume

```bash
pnpm --filter @nevarro/api typecheck:scripts   # green today, with 2 files excluded
# remove an entry from "exclude" in apps/api/tsconfig.scripts.json, re-run, fix
```
