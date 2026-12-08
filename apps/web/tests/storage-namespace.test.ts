import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  STORAGE_PREFIX,
  migrateAllStorageNamespaces,
  migrateStorageNamespace,
} from '../src/lib/storage-namespace';

/**
 * The rename of `flimsi:*` client storage to `nevarro:*`.
 *
 * The whole point of this module is that nobody loses anything, so that is what
 * these cover. A rename that silently drops a returning reader's pinned theme,
 * language, reader width, shortcut bindings and "seen" flags would present as
 * the app resetting itself for everyone, once, on deploy — and it would do it
 * in a way no existing test could notice, because every one of those keys has
 * a sensible default.
 */
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('migrateStorageNamespace', () => {
  it('carries a legacy value over to the new name', () => {
    localStorage.setItem('flimsi:theme', 'dark');

    migrateStorageNamespace(localStorage);

    expect(localStorage.getItem('nevarro:theme')).toBe('dark');
    expect(localStorage.getItem('flimsi:theme')).toBeNull();
  });

  /**
   * One sweep, every key — including ones built at runtime. There is no
   * hand-written list to fall out of date, which is the reason this is a prefix
   * sweep rather than a per-key migration: `space:${id}:intro-seen` could not
   * appear in such a list.
   */
  it('moves every key under the prefix, including dynamic ones', () => {
    const keys = [
      'flimsi:theme',
      'flimsi:lang',
      'flimsi:reader:width',
      'flimsi:shortcuts:v1',
      'flimsi:space:abc123:intro-seen',
    ];
    for (const k of keys) localStorage.setItem(k, `v:${k}`);

    migrateStorageNamespace(localStorage);

    for (const k of keys) {
      const moved = STORAGE_PREFIX + k.slice('flimsi:'.length);
      expect(localStorage.getItem(moved), `${k} did not move`).toBe(`v:${k}`);
      expect(localStorage.getItem(k)).toBeNull();
    }
  });

  it('leaves keys outside the namespace alone', () => {
    localStorage.setItem('unrelated', 'keep me');
    localStorage.setItem('flimsiesque', 'not a namespaced key');

    migrateStorageNamespace(localStorage);

    expect(localStorage.getItem('unrelated')).toBe('keep me');
    expect(localStorage.getItem('flimsiesque')).toBe('not a namespaced key');
  });

  /**
   * The new name wins: it is what the running app has been writing, so it is
   * the fresher value. The legacy entry is still cleared, or the sweep would
   * have work to do on every single load forever.
   */
  it('does not clobber a value already under the new name', () => {
    localStorage.setItem('flimsi:theme', 'dark');
    localStorage.setItem('nevarro:theme', 'light');

    migrateStorageNamespace(localStorage);

    expect(localStorage.getItem('nevarro:theme')).toBe('light');
    expect(localStorage.getItem('flimsi:theme')).toBeNull();
  });

  it('is idempotent', () => {
    localStorage.setItem('flimsi:inbox:density', 'cozy');

    migrateStorageNamespace(localStorage);
    migrateStorageNamespace(localStorage);

    expect(localStorage.getItem('nevarro:inbox:density')).toBe('cozy');
    expect(Object.keys(localStorage).filter((k) => k.startsWith('flimsi:'))).toEqual([]);
  });

  /**
   * Safari's private mode throws on every storage access. Failing silently is
   * right — the app's own storage helpers already fail closed, so the result is
   * a reader who looks new. A half-swept namespace would be worse than an
   * unswept one, which is why the whole loop is inside one try.
   */
  it('fails closed when storage is blocked', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });

    expect(() => migrateStorageNamespace(localStorage)).not.toThrow();

    getItem.mockRestore();
  });
});

describe('migrateAllStorageNamespaces', () => {
  /**
   * `sessionStorage` is not an afterthought. `pending-subscribe`,
   * `pending-plan`, `pending-stack`, `ref` and the attribution keys live there,
   * and they hold mid-flow state — dropping `pending-subscribe` loses the
   * newsletter someone picked immediately before signing up, at the exact
   * moment they are most likely to notice.
   */
  it('sweeps both stores', () => {
    localStorage.setItem('flimsi:theme', 'dark');
    sessionStorage.setItem('flimsi:pending-subscribe', 'sender-1');

    migrateAllStorageNamespaces();

    expect(localStorage.getItem('nevarro:theme')).toBe('dark');
    expect(sessionStorage.getItem('nevarro:pending-subscribe')).toBe('sender-1');
    expect(localStorage.getItem('flimsi:theme')).toBeNull();
    expect(sessionStorage.getItem('flimsi:pending-subscribe')).toBeNull();
  });
});

/**
 * The namespace is renamed everywhere, not half-renamed.
 *
 * A one-key fix would have left the app split across two prefixes with nothing
 * saying which to copy. This reads the tree so the rule survives whoever adds
 * the 24th key.
 *
 * **The test and e2e directories are scanned as well as `src`, and that is not
 * thoroughness for its own sake** — it is where the only real near-miss
 * happened. This branch was cut before five other PRs merged, so the sweep that
 * renamed 82 literals never saw the files they added, and
 * `tests/legal-pages.test.tsx` arrived afterwards still writing `flimsi:lang`.
 * A test that seeds a dead key does not fail loudly; it renders the English
 * fallback and asserts against whatever that produces. A src-only scan had
 * nothing to say about it.
 */
describe('no source still writes the old namespace', () => {
  it.each(['src', 'tests', 'e2e', 'e2e-a11y', 'e2e-visual'])(
    'has no `flimsi:` literals left in %s',
    async (dirName) => {
      const { readFileSync, readdirSync, statSync, existsSync } = await import('node:fs');
      const { join } = await import('node:path');

      const root = join(import.meta.dirname, '..', dirName);
      if (!existsSync(root)) return;

      const offenders: string[] = [];
      const walk = (dir: string) => {
        for (const entry of readdirSync(dir)) {
          // Generated Playwright session state, gitignored and rewritten by the
          // setup project — not source anyone edits.
          if (entry === '.auth' || entry === 'node_modules') continue;
          const full = join(dir, entry);
          if (statSync(full).isDirectory()) {
            walk(full);
            continue;
          }
          if (!/\.(ts|tsx)$/.test(entry)) continue;
          // The migration module owns the legacy prefix — it is the thing doing
          // the move — and this file is what proves it works, so both have to
          // name the old prefix. Everything else referencing it is a bug.
          if (/storage-namespace\.(test\.)?ts$/.test(entry)) continue;
          // Postgres credentials, where `flimsi:` is `user:password` rather than
          // a storage key. The blind sweep rewrote these two and would have
          // broken the e2e database login; they are deliberately untouched.
          if (/playwright.*\.config\.ts$/.test(entry)) continue;
          if (readFileSync(full, 'utf8').includes('flimsi:')) offenders.push(full);
        }
      };
      walk(root);

      expect(offenders).toEqual([]);
    },
  );
});
