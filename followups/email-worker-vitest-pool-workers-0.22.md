# Email worker — `@cloudflare/vitest-pool-workers` 0.12 → 0.22 is a migration, not a bump

**Status: Completed 2026-09-01** — migration landed on #431 (see
`build(email-worker): migrate to vitest-pool-workers 0.22 + vitest 4`). The
analysis below is kept as written on 2026-08-31 because it was accurate and it
is what made the migration quick; the resume sequence at the bottom is the one
that was followed. Two corrections found while executing it:

- The upstream codemod **does not apply to this repo at all.** It matches only
  `defineWorkersProject()` calls; `vitest.config.mts` used `defineWorkersConfig()`,
  so the codemod rewrites the import and leaves the call broken — running it is a
  silent no-op that exits 0. The config was migrated by hand to the shape the
  codemod produces (`plugins: [cloudflareTest(...)]`).
- There were **6** `setReject` type errors, not 4, plus a 7th failure the note did
  not predict: the `cloudflare:test` ambient declarations moved to the `./types`
  subpath, so `test/tsconfig.json` needed `"types": ["@cloudflare/vitest-pool-workers/types"]`.

The note's central worry — that reshaping the mocks would quietly cost coverage —
was addressed by changing only a **type** (`Mock<(reason: string) => void>` in place
of `ReturnType<typeof vi.fn>`), leaving every assertion and the runtime `vi.fn()`
untouched: 29 tests before, 29 after. Verified by mutating the reject reason in
`src/index.ts` and confirming a test fails, then restoring it.

<details>
<summary>Original note, 2026-08-31 — Status: Open, deliberately not implemented</summary>

Dependabot has this open twice, as **#431** and **#432**. The two PRs are
**byte-identical in content** (same two files, same patch): they both change
exactly one line in `services/email-worker/package.json`,

```
-    "@cloudflare/vitest-pool-workers": "^0.12.4",
+    "@cloudflare/vitest-pool-workers": "^0.22.0",
```

plus the matching `package-lock.json`. The differing titles ("sharp" in both,
"and @cloudflare/vitest-pool-workers" in #431) describe **transitive**
lockfile movement — `sharp` never appears in `package.json`. Whichever one
lands, the other becomes empty.

## Why it fails

`Email worker tests (Cloudflare)` fails at `npm ci`, in ~10s:

```
npm error ERESOLVE could not resolve
npm error While resolving: @cloudflare/vitest-pool-workers@0.22.0
npm error Found: vitest@3.2.7
npm error   dev vitest@"~3.2.0" from the root project
npm error Could not resolve dependency:
npm error peer vitest@"^4.1.0" from @cloudflare/vitest-pool-workers@0.22.0
```

`services/email-worker` is outside the pnpm workspace and pins
`vitest: "~3.2.0"`. 0.22.0 requires the vitest 4 line.

## Why "also bump vitest" is not the fix

Tried it (`vitest ^4.1.0` + pool-workers `^0.22.0`, Node 22, clean
`npm install`). Resolution succeeds — vitest 4.1.11, pool-workers 0.22.0 —
and then **both remaining CI steps fail**:

1. **`npm test`** — the config file cannot load at all:

   ```
   Error: Missing "./config" specifier in "@cloudflare/vitest-pool-workers"
   ```

   0.22.0's export map is only `.`, `./types`, and
   `./codemods/vitest-v3-to-v4`. The `./config` subpath is **gone**, and with
   it `defineWorkersConfig` — it is not exported anywhere in the package. The
   new surface is `cloudflareTest()` (a Vite plugin) and `cloudflarePool()`,
   both off the package root. So `vitest.config.mts` has to be rewritten into
   a structurally different shape, not re-pointed.

2. **`npm run typecheck`** — 4 errors in `test/email.spec.ts`, all the same
   shape: vitest 4's `Mock<Procedure | Constructable>` no longer structurally
   satisfies `ForwardableEmailMessage.setReject: (reason: string) => void`,
   so every `FakeMessage` passed to the handler is rejected.

That the package ships a `vitest-v3-to-v4` codemod is upstream saying the
same thing: this is a breaking migration.

## Why it was stopped here

The whole change buys a devDependency version. Landing it means rewriting the
worker's test config and changing the typing of the mocks in the suite that
guards **inbound email** — the ingestion path. Reshaping those mocks quickly,
at speed, is exactly how a suite keeps passing while asserting less. Not worth
trading that for a version number in the same pass as three unrelated merges.

## Safe resume sequence

1. Take **one** of #431 / #432 and close the other as a duplicate.
2. `cd services/email-worker` (Node 22 — wrangler 4 refuses below it).
3. Bump both together: `@cloudflare/vitest-pool-workers@^0.22.0` **and**
   `vitest@^4.1.0`.
4. Run the upstream codemod:
   `npx @cloudflare/vitest-pool-workers/codemods/vitest-v3-to-v4`.
5. Rewrite `vitest.config.mts` off the new root exports (`cloudflareTest` /
   `cloudflarePool`) — `defineWorkersConfig` no longer exists.
6. Fix the `setReject` typing in `test/email.spec.ts` so `FakeMessage` still
   satisfies `ForwardableEmailMessage`. **Keep every existing assertion** —
   the point of the change is types, not coverage.
7. Gate on all three CI steps, in order: `npm run typecheck`, `npm test`,
   `npx wrangler deploy --dry-run`.

## Note on the npm cache

`npm install` here fails with a misleading registry error
(`Invalid response body while trying to fetch …: EACCES … _cacache`) because
the shared `~/.npm/_cacache` is not writable in this sandbox. Pass
`--cache <a writable dir>`; it is not a network problem.

</details>
