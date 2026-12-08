import type { PrismaClient } from '@prisma/client';
import type { Config } from '../../config.js';
import { isTypesenseConfigured } from '../../config.js';
import { createTypesenseClient } from '../typesense/client.js';
import { updateIssueEnrichment, type IndexLogger } from '../typesense/indexer.js';
import type { InsightJson } from './types.js';

/**
 * Mirror a generated insight into the search index.
 *
 * This is the first thing to populate `services/typesense/ai-metadata.ts`, which
 * was written — with all-optional fields and a matching collection schema —
 * specifically so an AI pipeline could land without a collection migration. So
 * this is a small mapping function rather than new infrastructure.
 *
 * Strictly second to the Postgres write and entirely best-effort: Postgres is
 * the source of truth the feed reads, so a search outage must never lose a
 * generation we paid for.
 */
export interface EnrichIndexDeps {
  prisma: PrismaClient;
  config: Config;
  logger: IndexLogger;
}

export async function enrichIssueInIndex(
  deps: EnrichIndexDeps,
  issueId: string,
  insight: InsightJson,
): Promise<void> {
  if (!isTypesenseConfigured(deps.config)) return;

  try {
    const client = createTypesenseClient(deps.config);
    await updateIssueEnrichment({ client, logger: deps.logger }, issueId, {
      summary: insight.summary,
      summaryStatus: 'ready',
      // `topics` is the facetable field; an insight carries exactly one category.
      topics: insight.category ? [insight.category] : [],
      entities: insight.entities,
      model: deps.config.ANTHROPIC_MODEL,
      // The wire contract is 0..10 (what the product shows); `AiEnrichment`
      // documents `importanceScore` as 0..1. Convert rather than store two
      // scales that will eventually disagree.
      importanceScore: insight.importanceScore / 10,
      generatedAt: Math.floor(Date.now() / 1000),
    });
  } catch (err) {
    deps.logger.warn({ err, issueId }, 'failed to mirror insight into the search index');
  }
}
