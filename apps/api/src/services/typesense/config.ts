import type { Config } from '../../config.js';

/**
 * Typesense configuration module.
 *
 * Shapes the validated app `Config` (the four `TYPESENSE_*` env vars) into the
 * node config the Typesense client wants, and owns the "is it configured?"
 * decision. Typesense is optional — the API boots without it — so the getter
 * returns `null` when unset (callers can degrade), while `requireTypesenseConfig`
 * throws a clear, actionable error naming the missing variables for code paths
 * that genuinely need Typesense.
 *
 * The API key is server-side only and must never reach the browser.
 */

/** A single Typesense node the client connects to. */
export interface TypesenseNode {
  host: string;
  port: number;
  protocol: 'http' | 'https';
}

/** Everything the Typesense client needs to connect. */
export interface TypesenseClientConfig {
  nodes: TypesenseNode[];
  apiKey: string;
  /** Per-request timeout before the client gives up on a node. */
  connectionTimeoutSeconds: number;
}

/** Seconds a single Typesense request waits before failing over / erroring. */
export const DEFAULT_CONNECTION_TIMEOUT_SECONDS = 5;

/**
 * Thrown when Typesense is required but its env vars are missing/incomplete.
 * Carries the list of missing variables so the message is actionable.
 */
export class TypesenseConfigError extends Error {
  readonly missing: readonly string[];

  constructor(missing: readonly string[]) {
    super(
      `Typesense is not configured — set ${missing.join(', ')}. ` +
        `Add them to your .env (see .env.example).`,
    );
    this.name = 'TypesenseConfigError';
    this.missing = missing;
  }
}

/** The `TYPESENSE_*` vars required for a usable client (host + key). */
function missingVars(config: Config): string[] {
  const missing: string[] = [];
  if (!config.TYPESENSE_HOST) missing.push('TYPESENSE_HOST');
  if (!config.TYPESENSE_API_KEY) missing.push('TYPESENSE_API_KEY');
  return missing;
}

/**
 * The Typesense client config, or `null` when Typesense isn't configured.
 * Prefer this when the caller can carry on without Typesense.
 */
export function getTypesenseConfig(config: Config): TypesenseClientConfig | null {
  if (missingVars(config).length > 0) return null;
  return {
    nodes: [
      {
        // Non-null: missingVars() guarantees both are present here.
        host: config.TYPESENSE_HOST!,
        port: config.TYPESENSE_PORT,
        protocol: config.TYPESENSE_PROTOCOL,
      },
    ],
    apiKey: config.TYPESENSE_API_KEY!,
    connectionTimeoutSeconds: DEFAULT_CONNECTION_TIMEOUT_SECONDS,
  };
}

/**
 * The Typesense client config, or throw `TypesenseConfigError` naming the
 * missing vars. Use this on paths that genuinely require Typesense.
 */
export function requireTypesenseConfig(config: Config): TypesenseClientConfig {
  const resolved = getTypesenseConfig(config);
  if (!resolved) throw new TypesenseConfigError(missingVars(config));
  return resolved;
}
