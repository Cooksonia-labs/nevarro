/**
 * One-time rename of the client storage namespace, `flimsi:` -> `nevarro:`.
 *
 * The product was renamed to Nevarro; the storage keys were not. `flimsi:theme`
 * is the one an outsider can actually see — it is read by the pre-paint theme
 * script inlined in `index.html`, so it sits in the shipped page source of every
 * page, which is how an external audit found it. The other twenty-odd are only
 * visible in devtools, but they share the prefix, and renaming one key while
 * leaving the rest would just mean the next person has to guess which
 * convention to copy.
 *
 * **A prefix sweep rather than a key-by-key migration**, for three reasons:
 * the cost is the same whether it covers one key or all of them; it cannot miss
 * one, which a hand-written list can; and at least one key is built at runtime
 * (`space:${id}:intro-seen`), so there is no complete list to write down.
 *
 * Both stores are swept. `sessionStorage` is not an afterthought here —
 * `pending-plan`, `pending-stack`, `pending-subscribe`, `ref` and the
 * attribution keys all live there, and those are mid-flow state: losing
 * `pending-subscribe` drops the newsletter someone picked before signing up.
 */

export const STORAGE_PREFIX = 'nevarro:';
const LEGACY_PREFIX = 'flimsi:';

/**
 * Copy every `flimsi:*` entry to its `nevarro:*` name and remove the original.
 *
 * Idempotent, and deliberately **non-destructive on collision**: a key that
 * already exists under the new name wins, because that is the value the running
 * app has been writing. The legacy entry is still removed, so a second visit
 * does no work.
 *
 * Wrapped whole rather than per-key: in Safari's private mode every
 * `localStorage` access throws, and a half-swept namespace is worse than an
 * unswept one. Failing silently is correct — the app's own storage helpers all
 * fail closed already, so the result is the same as a reader who has never
 * visited before.
 */
export function migrateStorageNamespace(store: Storage): void {
  try {
    const legacy = Object.keys(store).filter((k) => k.startsWith(LEGACY_PREFIX));
    for (const oldKey of legacy) {
      const value = store.getItem(oldKey);
      const newKey = STORAGE_PREFIX + oldKey.slice(LEGACY_PREFIX.length);
      if (value !== null && store.getItem(newKey) === null) {
        store.setItem(newKey, value);
      }
      store.removeItem(oldKey);
    }
  } catch {
    // Storage blocked or full. Nothing to migrate means nothing to lose.
  }
}

/**
 * Sweep both stores. Call once, before anything reads a key.
 *
 * Safe to call before React mounts: every consumer in the app reads its key
 * lazily (inside a function, a hook, or a `useState` initialiser), so none has
 * run by the time this does.
 *
 * It does **not** cover the pre-paint theme script in `index.html` — that runs
 * while the HTML is parsing, long before this module is fetched. That script
 * reads both names itself; see the comment there, and note its bytes are pinned
 * by a CSP hash in `apps/web/Caddyfile`.
 */
export function migrateAllStorageNamespaces(): void {
  if (typeof window === 'undefined') return;
  migrateStorageNamespace(window.localStorage);
  migrateStorageNamespace(window.sessionStorage);
}
