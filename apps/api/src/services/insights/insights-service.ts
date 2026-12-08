import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { isInsightsConfigured } from '../../config.js';
import type { Config } from '../../config.js';
import type { SignedUrlSigner } from '../r2.js';
import { createR2BodyLoader } from '../typesense/r2-body.js';
import { htmlToText } from '../typesense/document.js';
import { startOfUtcDay } from '../../utils/fixed-window.js';
import { generateInsight } from './service.js';
import { MAX_BODY_CHARS } from './prompt.js';
import { INSIGHT_PROMPT_VERSION, type InsightJson } from './types.js';

/**
 * The Prisma half of the insight pipeline: decide whether an edition deserves a
 * generation, run one, and persist it.
 *
 * Three layers of idempotency, because a paid model call is the one thing here
 * that must not happen twice:
 *   1. BullMQ `jobId: insight-<issueId>` — can't be queued twice while retained.
 *   2. `IssueInsight.issueId` is unique, and a READY row at the current prompt
 *      version short-circuits (mirroring `processRawInboundEmail`'s
 *      `already-processed` guard).
 *   3. `inputHash` over the exact prompt input — an unchanged edition that
 *      somehow gets re-queued still doesn't spend anything.
 */

export interface InsightsDeps {
  prisma: PrismaClient;
  config: Config;
  logger: { info: (...args: unknown[]) => void; warn: (...args: unknown[]) => void };
  /** Loads the sanitized body from R2. Absent -> we fall back to the snippet. */
  signer?: SignedUrlSigner;
  /** Override the Anthropic call (tests). */
  fetchImpl?: typeof fetch;
  /** Best-effort mirror into the search index. */
  onEnriched?: (issueId: string, insight: InsightJson) => void | Promise<void>;
  now?: () => Date;
}

export type InsightOutcome =
  | 'generated'
  | 'already-generated'
  | 'skipped-short'
  | 'skipped-daily-cap'
  | 'skipped-disabled'
  | 'missing'
  | 'failed';

export interface ProcessInsightResult {
  outcome: InsightOutcome;
  issueId: string;
}

export function computeInputHash(bodyText: string, model: string): string {
  return createHash('sha256')
    .update(`${INSIGHT_PROMPT_VERSION}:${model}:${bodyText.slice(0, MAX_BODY_CHARS)}`)
    .digest('hex');
}

/**
 * Generate and persist the insight for one edition.
 *
 * Exported separately from the BullMQ wiring so tests drive it directly without
 * Redis — the strongest convention among the existing workers.
 */
export async function generateInsightForIssue(
  deps: InsightsDeps,
  issueId: string,
): Promise<ProcessInsightResult> {
  const { prisma, config, logger } = deps;
  const now = deps.now ?? (() => new Date());

  if (!isInsightsConfigured(config)) {
    return { outcome: 'skipped-disabled', issueId };
  }

  const issue = await prisma.newsletterIssue.findUnique({
    where: { id: issueId },
    select: {
      id: true,
      subject: true,
      snippet: true,
      htmlStorageKey: true,
      receivedAt: true,
      sender: { select: { fromName: true, domain: true } },
      insight: { select: { id: true, status: true, promptVersion: true, inputHash: true } },
    },
  });
  if (!issue) return { outcome: 'missing', issueId };

  const existing = issue.insight;
  if (existing?.status === 'READY' && existing.promptVersion === INSIGHT_PROMPT_VERSION) {
    return { outcome: 'already-generated', issueId };
  }

  // Body first: whether it's worth generating depends on how much there is.
  const bodyText = await loadBodyText(deps, issue);
  if (bodyText.length < config.INSIGHTS_MIN_BODY_CHARS) {
    await recordSkip(prisma, issueId, 'Too little readable text to summarise.', now());
    return { outcome: 'skipped-short', issueId };
  }

  const inputHash = computeInputHash(bodyText, config.ANTHROPIC_MODEL);
  if (existing?.inputHash === inputHash && existing.status !== 'FAILED') {
    return { outcome: 'already-generated', issueId };
  }

  // Global daily ceiling, counted in Postgres so it survives restarts — the
  // same durable pattern `ASK_DAILY_MESSAGE_LIMIT` uses, applied globally
  // because users can't trigger a generation themselves.
  const generatedToday = await prisma.issueInsight.count({
    where: { status: 'READY', generatedAt: { gte: startOfUtcDay(now()) } },
  });
  if (generatedToday >= config.INSIGHTS_DAILY_LIMIT) {
    await recordSkip(prisma, issueId, 'Daily insight limit reached.', now());
    logger.warn({ issueId, limit: config.INSIGHTS_DAILY_LIMIT }, 'insight daily cap reached');
    return { outcome: 'skipped-daily-cap', issueId };
  }

  const insight = await generateInsight(
    { config, ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}) },
    {
      senderName: issue.sender.fromName,
      senderDomain: issue.sender.domain,
      subject: issue.subject,
      receivedAt: issue.receivedAt,
      bodyText,
    },
  );

  if (!insight) {
    await prisma.issueInsight.upsert({
      where: { issueId },
      update: {
        status: 'FAILED',
        detail: 'The model returned nothing usable.',
        attempts: { increment: 1 },
        inputHash,
      },
      create: {
        issueId,
        status: 'FAILED',
        detail: 'The model returned nothing usable.',
        attempts: 1,
        inputHash,
        promptVersion: INSIGHT_PROMPT_VERSION,
      },
    });
    return { outcome: 'failed', issueId };
  }

  const data = {
    status: 'READY' as const,
    headline: insight.headline,
    summary: insight.summary,
    keyPoints: insight.keyPoints,
    entities: insight.entities,
    actionItems: insight.actionItems,
    category: insight.category,
    importanceScore: insight.importanceScore,
    model: config.ANTHROPIC_MODEL,
    promptVersion: INSIGHT_PROMPT_VERSION,
    inputHash,
    detail: null,
    generatedAt: now(),
  };

  // Postgres first: it's the source of truth the feed reads, so a search-index
  // outage can never lose a generation we paid for.
  await prisma.issueInsight.upsert({
    where: { issueId },
    update: data,
    create: { issueId, ...data, attempts: 1 },
  });

  if (deps.onEnriched) {
    try {
      await deps.onEnriched(issueId, insight);
    } catch {
      // best-effort mirror; never fail a generation we already stored
    }
  }

  logger.info(
    { issueId, importance: insight.importanceScore, category: insight.category },
    'insight generated',
  );
  return { outcome: 'generated', issueId };
}

async function recordSkip(
  prisma: PrismaClient,
  issueId: string,
  detail: string,
  now: Date,
): Promise<void> {
  await prisma.issueInsight
    .upsert({
      where: { issueId },
      update: { status: 'SKIPPED', detail, generatedAt: null },
      create: {
        issueId,
        status: 'SKIPPED',
        detail,
        promptVersion: INSIGHT_PROMPT_VERSION,
        updatedAt: now,
      },
    })
    .catch((err: unknown) => {
      // A concurrent job won the unique race; its row is just as good.
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
    });
}

/**
 * Readable text for the model: the stored body when we can reach it, else the
 * 200-char snippet. Reuses `htmlToText` — the same extraction Ask retrieval and
 * the Stack Review corpus use, so there's one definition of "readable".
 */
async function loadBodyText(
  deps: InsightsDeps,
  issue: { htmlStorageKey: string | null; snippet: string | null },
): Promise<string> {
  if (deps.signer && issue.htmlStorageKey) {
    try {
      const load = createR2BodyLoader(deps.signer);
      const html = await load({ htmlStorageKey: issue.htmlStorageKey });
      if (html) return htmlToText(html, MAX_BODY_CHARS);
    } catch {
      // fall through to the snippet
    }
  }
  return (issue.snippet ?? '').trim();
}
