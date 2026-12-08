import { mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startEmlWatcher } from '../src/dev/eml-watcher.js';
import { loadEmlFixture } from './helpers/eml-fixtures.js';

const silentLogger = { info: () => {}, warn: () => {}, error: () => {} };

/** @type {import('chokidar').FSWatcher | null} */
let watcher = null;
const originalNodeEnv = process.env.NODE_ENV;

afterEach(async () => {
  process.env.NODE_ENV = originalNodeEnv;
  if (watcher) {
    await watcher.close();
    watcher = null;
  }
});

// Generous budgets: chokidar init + awaitWriteFinish (300ms stability) + the
// POST + the move can exceed vitest's default 5s when the suite runs under
// full parallel load — this file used to flake there while passing alone.
const TEST_TIMEOUT = 20_000;

/**
 * @param {() => boolean} condition
 */
async function waitFor(condition, timeoutMs = 15_000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timed out');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * Resolves once the watcher's initial scan is done. Falls through after 2s in
 * case 'ready' fired before we attached — initial-scan add events still cover
 * files written early, so proceeding is always safe.
 * @param {import('chokidar').FSWatcher} fsWatcher
 */
function watcherReady(fsWatcher) {
  return new Promise((resolve) => {
    const fallback = setTimeout(resolve, 2000);
    fsWatcher.once('ready', () => {
      clearTimeout(fallback);
      resolve(undefined);
    });
  });
}

describe('startEmlWatcher', () => {
  it('refuses to start outside NODE_ENV=development', () => {
    process.env.NODE_ENV = 'production';
    expect(
      startEmlWatcher({ logger: silentLogger, port: 3000, token: 't', dropDir: '/tmp/nope' }),
    ).toBeNull();

    process.env.NODE_ENV = 'test';
    expect(
      startEmlWatcher({ logger: silentLogger, port: 3000, token: 't', dropDir: '/tmp/nope' }),
    ).toBeNull();
  });

  it(
    'POSTs dropped .eml files to the webhook and moves them to processed/',
    { timeout: TEST_TIMEOUT },
    async () => {
      await runDropTest();
    },
  );

  async function runDropTest() {
    process.env.NODE_ENV = 'development';
    const dropDir = await mkdtemp(path.join(tmpdir(), 'eml-drop-'));

    /** @type {{ url: string, init: RequestInit }[]} */
    const calls = [];
    const fetchImpl = vi.fn(async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ status: 'accepted' }), { status: 200 });
    });

    watcher = startEmlWatcher({
      logger: silentLogger,
      port: 3000,
      token: 'secret-token',
      dropDir,
      fetchImpl,
    });
    expect(watcher).not.toBeNull();
    await watcherReady(watcher);

    const raw = await loadEmlFixture('substack-newsletter.eml');
    await writeFile(path.join(dropDir, 'incoming.eml'), raw);

    await waitFor(() => calls.length > 0);
    expect(calls[0].url).toBe('http://localhost:3000/webhooks/postmark/inbound');
    expect(calls[0].init.headers['x-postmark-webhook-token']).toBe('secret-token');
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.Subject).toBe('The State of SaaS in 2026');
    expect(body.FromFull.Email).toBe('stratechery@substack.com');

    // the move to processed/ happens after the POST resolves; poll for it
    let moved = [];
    await waitFor(() => {
      void readdir(path.join(dropDir, 'processed'))
        .then((files) => {
          moved = files;
        })
        .catch(() => {});
      return moved.length > 0;
    });
    expect(moved).toContain('incoming.eml');
    expect(calls).toHaveLength(1);
  }

  it('ignores non-.eml files', { timeout: TEST_TIMEOUT }, async () => {
    process.env.NODE_ENV = 'development';
    const dropDir = await mkdtemp(path.join(tmpdir(), 'eml-drop-'));
    const fetchImpl = vi.fn();

    watcher = startEmlWatcher({
      logger: silentLogger,
      port: 3000,
      token: 't',
      dropDir,
      fetchImpl,
    });
    await watcherReady(watcher);

    await writeFile(path.join(dropDir, 'notes.txt'), 'not an email');
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
