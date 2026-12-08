import { config } from 'zod';

/**
 * Turn off Zod 4's JIT probe, before any schema is constructed.
 *
 * Zod decides whether it can compile fast validators by running
 * `try { Function('') } catch {}` at first use. Under a strict `script-src` the
 * browser reports that as a `securitypolicyviolation` even though Zod swallows
 * the throw and falls back to the interpreted path (`schemas.js`:
 * `fastEnabled = jit && allowsEval.value`). The violation is pure noise — it
 * signals nothing broken — but it would sit in the CSP reports forever,
 * obscuring the real ones. Zod's own source names this exact case.
 *
 * WHY THIS IS A SEPARATE MODULE, not two lines in `main.tsx`:
 * ES modules evaluate every import before the importing module's body runs, and
 * the probe fires the moment the first schema is *constructed*. Calling
 * `config()` in `main.tsx` is therefore too late — measured, not assumed: with
 * the call in `main.tsx` the violation still fired, from an earlier bundle
 * chunk than `main.tsx` itself.
 *
 * So this must stay a side-effect import placed FIRST in `main.tsx`, above
 * every other import. Moving it down, or merging it back into `main.tsx`,
 * silently reintroduces the violation. `tests/zod-jitless.test.ts` pins the
 * import order.
 */
config({ jitless: true });
