import { pino } from 'pino';
import { hasProviderCredential, loadConfig } from '../src/config.js';
import { createPrismaClient } from '../src/db.js';
import { createR2Signer } from '../src/services/r2.js';
import { generateInsightForIssue } from '../src/services/insights/insights-service.js';

/**
 * Run N real editions through the insight pipeline and print what came back,
 * plus the distribution of importance scores.
 *
 * This exists because the prompt had **never been run against a real model** —
 * no credential was available when it was written, so it was verified only by
 * unit tests with an injected fake. The unit tests prove the parser
 * survives bad output; they say nothing about whether the output is any good.
 *
 * What to look for:
 *   - Summaries that state the news ("Boeing moved X"), not the newsletter
 *     ("This issue discusses Boeing"). The latter means rule 1 isn't landing.
 *   - Key points carrying an actual specific — a number, a name, a date.
 *   - **A score distribution centred on 3-5.** If most editions come back 7+,
 *     the anchoring in the prompt has failed and the feed's ranking is
 *     meaningless, because everything is important.
 *   - `action_items` mostly empty. A model inventing homework is a bad sign.
 *
 * Cost depends on AI_PROVIDER and the model behind it. Nothing is written unless --commit
 * is passed, so a dry run can't disturb existing insights.
 *
 * Usage:
 *   pnpm --filter @nevarro/api sample-insights -- --limit 20
 *   pnpm --filter @nevarro/api sample-insights -- --limit 20 --commit
 */
async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const limitFlag = argv.indexOf('--limit');
  const limit = limitFlag !== -1 ? Number(argv[limitFlag + 1]) : 10;
  const commit = argv.includes('--commit');

  const config = loadConfig();
  // Provider-aware, not `ANTHROPIC_API_KEY`. This script refused to run against
  // a fully credentialled Gemini deploy because it asked the wrong vendor's
  // question — the exact failure `hasModelCredential`'s comment describes, one
  // layer up. `hasProviderCredential` answers it for whichever provider is
  // selected.
  if (!hasProviderCredential(config)) {
    throw new Error(
      `AI_PROVIDER=${config.AI_PROVIDER ?? 'anthropic'} has no credential — nothing to sample against`,
    );
  }

  const logger = pino({ name: 'nevarro-sample-insights' });
  const prisma = createPrismaClient();
  const signer = createR2Signer({
    accountId: config.R2_ACCOUNT_ID,
    accessKeyId: config.R2_ACCESS_KEY_ID,
    secretAccessKey: config.R2_SECRET_ACCESS_KEY,
    bucket: config.R2_BUCKET,
    ...(config.R2_ENDPOINT ? { endpoint: config.R2_ENDPOINT } : {}),
  });

  try {
    const issues = await prisma.newsletterIssue.findMany({
      where: { kind: 'NEWSLETTER', insight: null },
      orderBy: { receivedAt: 'desc' },
      take: limit,
      select: { id: true, subject: true, sender: { select: { fromName: true } } },
    });

    if (issues.length === 0) {
      logger.info('no un-analysed editions found');
      return;
    }

    const scores: number[] = [];
    for (const issue of issues) {
      const result = await generateInsightForIssue(
        {
          prisma,
          // Force it on for the sample regardless of the deployed switch.
          config: { ...config, INSIGHTS_ENABLED: true },
          logger,
          signer,
        },
        issue.id,
      );

      const row = await prisma.issueInsight.findUnique({
        where: { issueId: issue.id },
        select: {
          headline: true,
          summary: true,
          importanceScore: true,
          category: true,
          keyPoints: true,
          actionItems: true,
        },
      });

      console.log(`\n── ${issue.sender.fromName} — ${issue.subject}`);
      console.log(`   outcome: ${result.outcome}`);
      if (row?.importanceScore != null) {
        scores.push(row.importanceScore);
        console.log(`   ${row.importanceScore}/10  [${row.category}]  ${row.headline}`);
        console.log(`   ${row.summary}`);
        for (const point of row.keyPoints) console.log(`     • ${point}`);
        for (const item of row.actionItems) console.log(`     → ${item}`);
      }

      if (!commit) {
        await prisma.issueInsight.deleteMany({ where: { issueId: issue.id } });
      }
    }

    if (scores.length > 0) {
      const histogram = new Map<number, number>();
      for (const score of scores) histogram.set(score, (histogram.get(score) ?? 0) + 1);
      const mean = scores.reduce((a, b) => a + b, 0) / scores.length;

      console.log('\n── importance distribution');
      for (let score = 0; score <= 10; score++) {
        const count = histogram.get(score) ?? 0;
        if (count > 0)
          console.log(`   ${String(score).padStart(2)}  ${'█'.repeat(count)} ${count}`);
      }
      console.log(`   mean ${mean.toFixed(1)} over ${scores.length} editions`);
      // The failure mode this script exists to catch.
      if (mean >= 6.5) {
        console.log(
          '   WARNING: mean is high — the anchoring is not landing, so ranking is meaningless',
        );
      }
    }

    console.log(commit ? '\nInsights kept.' : '\nDry run — generated insights were deleted.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
