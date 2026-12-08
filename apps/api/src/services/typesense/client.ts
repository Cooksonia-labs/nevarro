import { Client, Errors } from 'typesense';
import type { Config } from '../../config.js';
import {
  getTypesenseConfig,
  requireTypesenseConfig,
  TypesenseConfigError,
  type TypesenseClientConfig,
} from './config.js';

/**
 * Reusable Typesense client singleton.
 *
 * Mirrors the Prisma singleton in `db.ts`: one client is reused across the dev
 * process (cached on `globalThis` so `tsx watch` reloads don't leak clients),
 * while production builds a fresh client. `getTypesenseConfig`/`requireTypesenseConfig`
 * own configuration; this module owns the client instance and connection health.
 *
 * Error handling is explicit (requirement of this task):
 *   - missing env vars   → `TypesenseConfigError` (from the config module)
 *   - invalid API key     → `TypesenseConnectionError` (kind: 'unauthorized')
 *   - connection failure   → `TypesenseConnectionError` (kind: 'connection')
 */

declare global {
  var __nevarroTypesense: Client | undefined;
}

/** Why a connection attempt failed — lets callers react (retry vs. reconfigure). */
export type TypesenseConnectionErrorKind = 'unauthorized' | 'connection' | 'server';

/** Thrown by `checkTypesenseConnection` when Typesense can't be reached/used. */
export class TypesenseConnectionError extends Error {
  readonly kind: TypesenseConnectionErrorKind;

  constructor(message: string, kind: TypesenseConnectionErrorKind, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'TypesenseConnectionError';
    this.kind = kind;
  }
}

/**
 * Build a new Typesense client. Throws `TypesenseConfigError` if the required
 * env vars are missing. Prefer `getTypesenseClient` for normal use.
 */
export function createTypesenseClient(config: Config): Client {
  return clientFromConfig(requireTypesenseConfig(config));
}

function clientFromConfig(ts: TypesenseClientConfig): Client {
  return new Client({
    nodes: ts.nodes,
    apiKey: ts.apiKey,
    connectionTimeoutSeconds: ts.connectionTimeoutSeconds,
    // Fail reasonably fast rather than hammering an unreachable node.
    numRetries: 2,
    retryIntervalSeconds: 0.1,
  });
}

/**
 * The shared Typesense client. Reused in dev, fresh in production (same policy
 * as the Prisma client). Throws `TypesenseConfigError` if Typesense isn't
 * configured — guard with `isTypesenseConfigured(config)` when that's possible.
 */
export function getTypesenseClient(config: Config): Client {
  if (process.env.NODE_ENV === 'production') {
    return createTypesenseClient(config);
  }
  globalThis.__nevarroTypesense ??= createTypesenseClient(config);
  return globalThis.__nevarroTypesense;
}

/** Drop the cached dev singleton (tests / after a config change). */
export function resetTypesenseClient(): void {
  globalThis.__nevarroTypesense = undefined;
}

/** Result of a successful connection check. */
export interface TypesenseHealth {
  ok: true;
}

/**
 * Verify the client can reach Typesense and is authenticated, translating the
 * library's errors into a `TypesenseConnectionError` with a `kind` so callers
 * (and logs) get an actionable message instead of a raw axios/HTTP error.
 *
 * Uses an authenticated call (list collections) rather than `/health`: Typesense's
 * health endpoint is unauthenticated, so it can't catch a bad API key — listing
 * collections verifies reachability AND the key in one request.
 *
 * Rethrows `TypesenseConfigError` untouched when Typesense isn't configured.
 */
export async function checkTypesenseConnection(config: Config): Promise<TypesenseHealth> {
  // Surface a missing-config error before we attempt any network call.
  if (!getTypesenseConfig(config)) {
    // requireTypesenseConfig throws the descriptive TypesenseConfigError.
    requireTypesenseConfig(config);
  }
  const client = getTypesenseClient(config);
  try {
    await client.collections().retrieve();
    return { ok: true };
  } catch (err) {
    throw describeConnectionError(err, config);
  }
}

/** Map a Typesense/library error to a `TypesenseConnectionError` with a kind. */
function describeConnectionError(err: unknown, config: Config): Error {
  // Already ours (e.g. the unhealthy-status throw above) — pass through.
  if (err instanceof TypesenseConnectionError || err instanceof TypesenseConfigError) {
    return err;
  }
  const target = `${config.TYPESENSE_PROTOCOL}://${config.TYPESENSE_HOST}:${config.TYPESENSE_PORT}`;
  if (err instanceof Errors.RequestUnauthorized) {
    return new TypesenseConnectionError(
      `Typesense rejected the API key (401) at ${target}. Check TYPESENSE_API_KEY.`,
      'unauthorized',
      { cause: err },
    );
  }
  if (err instanceof Errors.ServerError || err instanceof Errors.HTTPError) {
    return new TypesenseConnectionError(
      `Typesense returned an error at ${target}: ${(err as Error).message}`,
      'server',
      { cause: err },
    );
  }
  // No HTTP response at all (DNS, refused, timeout) → a connection failure.
  const detail = err instanceof Error ? err.message : String(err);
  return new TypesenseConnectionError(
    `Could not connect to Typesense at ${target}: ${detail}`,
    'connection',
    { cause: err },
  );
}
