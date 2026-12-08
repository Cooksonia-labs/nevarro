import type { SignedUrlSigner } from '../r2.js';
import type { IssueWithSender } from './document.js';

/**
 * Loads an edition's full body text for indexing. The body is HTML in object
 * storage (R2/MinIO) under `htmlStorageKey`, not in Postgres — so we presign a
 * short-lived GET and fetch it. Returns the raw HTML string, or `null` when
 * there's no body or the fetch fails (the indexer then falls back to the
 * snippet, so a missing body never strands a document).
 */

/**
 * Takes only the field it reads, rather than a whole `IssueWithSender`. Existing
 * callers pass the full row and are unaffected; it lets a caller that already
 * has a narrow `select` (e.g. the insight pipeline) use this without either
 * over-fetching or casting.
 */
export type BodyLoader = (issue: Pick<IssueWithSender, 'htmlStorageKey'>) => Promise<string | null>;

/** Seconds the presigned body URL is valid — only needs to outlive one fetch. */
const BODY_URL_TTL_SECONDS = 60;

export interface R2BodyLoaderOptions {
  /** Give up on a slow body fetch so indexing never hangs. */
  timeoutMs?: number;
}

export function createR2BodyLoader(
  signer: SignedUrlSigner,
  opts: R2BodyLoaderOptions = {},
): BodyLoader {
  const timeoutMs = opts.timeoutMs ?? 5_000;
  return async (issue) => {
    if (!issue.htmlStorageKey) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const { url } = await signer.signGet(issue.htmlStorageKey, BODY_URL_TTL_SECONDS);
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) return null;
      return await res.text();
    } catch {
      // Network/timeout/abort — caller falls back to the snippet.
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
}
