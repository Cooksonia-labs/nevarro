import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig, isTypesenseConfigured, type Config } from '../src/config.js';
import {
  checkTypesenseConnection,
  createTypesenseClient,
  getTypesenseConfig,
  requireTypesenseConfig,
  resetTypesenseClient,
  TypesenseConfigError,
} from '../src/services/typesense/index.js';

/** Minimal valid env; override to add/remove the TYPESENSE_* vars under test. */
function env(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://u:p@localhost:5432/nevarro',
    REDIS_URL: 'redis://localhost:6379',
    JWT_SECRET: 'x'.repeat(32),
    WEB_ORIGIN: 'http://localhost:5173',
    POSTMARK_INBOUND_SECRET: 'secret',
    R2_ACCOUNT_ID: 'a',
    R2_ACCESS_KEY_ID: 'a',
    R2_SECRET_ACCESS_KEY: 'a',
    R2_BUCKET: 'b',
    ...overrides,
  };
}

function configured(overrides: Record<string, string> = {}): Config {
  return loadConfig(
    env({ TYPESENSE_HOST: 'localhost', TYPESENSE_API_KEY: 'test-key', ...overrides }),
  );
}

beforeEach(() => resetTypesenseClient());

describe('config module', () => {
  it('is unconfigured with no TYPESENSE_* vars', () => {
    const config = loadConfig(env());
    expect(isTypesenseConfigured(config)).toBe(false);
    expect(getTypesenseConfig(config)).toBeNull();
  });

  it('builds client config from host + key, defaulting port and protocol', () => {
    const config = configured();
    expect(isTypesenseConfigured(config)).toBe(true);
    const ts = requireTypesenseConfig(config);
    expect(ts.nodes).toEqual([{ host: 'localhost', port: 8108, protocol: 'http' }]);
    expect(ts.apiKey).toBe('test-key');
    expect(ts.connectionTimeoutSeconds).toBeGreaterThan(0);
  });

  it('honours explicit port and protocol', () => {
    const ts = requireTypesenseConfig(
      configured({ TYPESENSE_PORT: '443', TYPESENSE_PROTOCOL: 'https' }),
    );
    expect(ts.nodes[0]).toEqual({ host: 'localhost', port: 443, protocol: 'https' });
  });

  it('rejects an invalid protocol at config load', () => {
    expect(() => configured({ TYPESENSE_PROTOCOL: 'ftp' })).toThrow(
      /Invalid environment configuration/,
    );
  });

  it('throws TypesenseConfigError naming every missing var', () => {
    const config = loadConfig(env());
    try {
      requireTypesenseConfig(config);
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(TypesenseConfigError);
      expect((err as TypesenseConfigError).missing).toEqual([
        'TYPESENSE_HOST',
        'TYPESENSE_API_KEY',
      ]);
      expect((err as Error).message).toContain('TYPESENSE_HOST');
      expect((err as Error).message).toContain('TYPESENSE_API_KEY');
    }
  });

  it('names only the missing var when host is set but key is not', () => {
    const config = loadConfig(env({ TYPESENSE_HOST: 'localhost' }));
    try {
      requireTypesenseConfig(config);
      expect.unreachable('should have thrown');
    } catch (err) {
      expect((err as TypesenseConfigError).missing).toEqual(['TYPESENSE_API_KEY']);
    }
  });
});

describe('client singleton', () => {
  it('throws TypesenseConfigError when building an unconfigured client', () => {
    expect(() => createTypesenseClient(loadConfig(env()))).toThrow(TypesenseConfigError);
  });

  it('maps an unreachable host to a connection-kind error', async () => {
    // Port 1 refuses immediately → a connection failure, not a timeout.
    const config = configured({ TYPESENSE_HOST: '127.0.0.1', TYPESENSE_PORT: '1' });
    await expect(checkTypesenseConnection(config)).rejects.toMatchObject({
      name: 'TypesenseConnectionError',
      kind: 'connection',
    });
  });

  it('surfaces missing config from checkTypesenseConnection', async () => {
    await expect(checkTypesenseConnection(loadConfig(env()))).rejects.toBeInstanceOf(
      TypesenseConfigError,
    );
  });
});

// Live checks against a real Typesense. Opt in with TYPESENSE_TEST_LIVE=1 and a
// running server (docker compose up -d typesense). Skipped in CI by default.
const live = process.env.TYPESENSE_TEST_LIVE === '1';
const liveHost = process.env.TYPESENSE_TEST_HOST ?? 'localhost';
const livePort = process.env.TYPESENSE_TEST_PORT ?? '8108';
const liveKey = process.env.TYPESENSE_TEST_API_KEY ?? 'nevarro-dev-typesense-key';

describe.runIf(live)('live connection', () => {
  it('returns ok with a valid key', async () => {
    const config = configured({
      TYPESENSE_HOST: liveHost,
      TYPESENSE_PORT: livePort,
      TYPESENSE_API_KEY: liveKey,
    });
    await expect(checkTypesenseConnection(config)).resolves.toEqual({ ok: true });
  });

  it('maps a bad API key to an unauthorized error', async () => {
    const config = configured({
      TYPESENSE_HOST: liveHost,
      TYPESENSE_PORT: livePort,
      TYPESENSE_API_KEY: 'definitely-wrong',
    });
    await expect(checkTypesenseConnection(config)).rejects.toMatchObject({
      name: 'TypesenseConnectionError',
      kind: 'unauthorized',
    });
  });
});
