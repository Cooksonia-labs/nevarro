import type { PrismaClient } from '@prisma/client';
import type { Config } from '../../config.js';
import { isTypesenseConfigured } from '../../config.js';
import type { SignedUrlSigner } from '../r2.js';
import { getTypesenseClient } from './client.js';
import { createR2BodyLoader } from './r2-body.js';
import { ensureCollection, indexIssue, type IndexerDeps, type IndexLogger } from './indexer.js';

/**
 * Live auto-indexing hook. Returns a best-effort `(issueId) => Promise<void>` to
 * drop into the existing `onIssueCreated` fan-out, so every newly-created
 * edition is indexed the same way it triggers a push notification.
 *
 * When Typesense isn't configured it returns a no-op, so wiring this in changes
 * nothing for deploys without `TYPESENSE_*`. The collection is ensured once
 * (lazily, memoized) so the first edition after a fresh Typesense still indexes.
 * Never throws — a Typesense problem must not break issue creation.
 */
export interface IssueIndexHookDeps {
  prisma: PrismaClient;
  config: Config;
  signer: SignedUrlSigner;
  logger?: IndexLogger;
}

export function createIssueIndexHook(deps: IssueIndexHookDeps): (issueId: string) => Promise<void> {
  if (!isTypesenseConfigured(deps.config)) {
    return async () => {};
  }

  const indexerDeps: IndexerDeps = {
    client: getTypesenseClient(deps.config),
    prisma: deps.prisma,
    loadBodyText: createR2BodyLoader(deps.signer),
    ...(deps.logger ? { logger: deps.logger } : {}),
  };

  // Ensure the collection exactly once, and reuse the result for every call.
  let ensured: Promise<unknown> | undefined;
  const ensureOnce = () => {
    ensured ??= ensureCollection(
      indexerDeps.client,
      deps.logger ? { logger: deps.logger } : {},
    ).catch((err) => {
      deps.logger?.error({ err }, 'typesense: ensureCollection failed');
      ensured = undefined; // let a later edition retry the ensure
      throw err;
    });
    return ensured;
  };

  return async (issueId: string) => {
    try {
      await ensureOnce();
      await indexIssue(indexerDeps, issueId); // graceful: logs + returns, never throws
    } catch (err) {
      // ensureOnce can reject; swallow so issue creation is never affected.
      deps.logger?.error({ err, issueId }, 'typesense: auto-index skipped');
    }
  };
}
