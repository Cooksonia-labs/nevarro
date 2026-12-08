/**
 * Live Gemini smoke test — the one check that actually spends money.
 *
 * Run:  pnpm --filter @nevarro/api gemini:smoke
 *
 * Deliberately NOT a vitest file. The normal suite must never depend on a live
 * model or a real credential, and a test that silently skips when a key is
 * absent is worse than no test — it reads as green forever. This is a script you
 * run on purpose.
 *
 * It exercises both AI surfaces through the real path:
 *
 *   Ask           question + sources -> AI service -> Gemini -> streamed deltas
 *                 -> accumulated answer -> citation-marker validation
 *   Stack Review  editions -> AI service -> Gemini (JSON mode) -> parseReview
 *                 -> Zod schema + positional citation validation
 *
 * Two things it deliberately does not do:
 *
 * - **It never touches the database.** The evidence below is synthetic, so no
 *   real newsletter content is sent to a vendor and nothing about the output
 *   depends on local data. Retrieval is already covered by the unit suite; what
 *   is unproven until a real key exists is the *provider*.
 * - **It never prints model output.** A grounded answer is a function of its
 *   sources, and on any real run those are the reader's own newsletters. Only
 *   lengths, counts and verdicts reach stdout.
 */
import '../src/load-env.js';
import { hasProviderCredential, isAiEnabled, loadConfig } from '../src/config.js';
import { sanitizeCitationMarkers } from '../src/services/ai/citations.js';
import { streamAnswer } from '../src/services/ask/service.js';
import type { RetrievedSource } from '../src/services/ask/types.js';
import { generateReview } from '../src/services/stack-review/service.js';
import type { CorpusEdition } from '../src/services/stack-review/types.js';

/** Synthetic evidence — no DB, no real newsletter text, deterministic. */
const SOURCES: RetrievedSource[] = [
  {
    citation: {
      issueId: 'smoke-1',
      subject: 'Quarterly infrastructure notes',
      senderId: 'smoke-sender-1',
      senderName: 'Test Dispatch',
      domain: 'example.com',
      snippet: '',
      origin: 'library',
    },
    content:
      'The team migrated the primary datastore to Postgres 16 in March. ' +
      'Read latency fell from 40ms to 12ms at the median.',
  },
  {
    citation: {
      issueId: 'smoke-2',
      subject: 'A second dispatch',
      senderId: 'smoke-sender-2',
      senderName: 'Other Dispatch',
      domain: 'example.org',
      snippet: '',
      origin: 'library',
    },
    content:
      'Follow-up on the database work: connection pooling was tuned after the ' +
      'Postgres 16 migration, and p99 read latency is now under 30ms.',
  },
];

const EDITIONS: CorpusEdition[] = SOURCES.map((s) => ({
  citation: { ...s.citation },
  content: s.content,
}));

const QUESTION = 'Which database did the team migrate to, and what happened to read latency?';

/** Everything the logger sees, so we can prove the key never reached it. */
const logLines: string[] = [];
const captureLogger = {
  info: (...args: unknown[]) => logLines.push(args.map((a) => JSON.stringify(a)).join(' ')),
  warn: (...args: unknown[]) => logLines.push(args.map((a) => JSON.stringify(a)).join(' ')),
};

const results: boolean[] = [];

function check(label: string, ok: boolean, detail = ''): boolean {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  results.push(ok);
  return ok;
}

async function runAsk(config: ReturnType<typeof loadConfig>): Promise<string> {
  let answer = '';
  let deltas = 0;
  const startedAt = Date.now();

  for await (const delta of streamAnswer(
    { config, logger: captureLogger },
    // `profile` and `memories` are required (`services/ask/service.ts:68,95`)
    // and `buildReaderBlock` reads `.length` off both unguarded. This call
    // omitted them for as long as they have existed, so the script threw a
    // `TypeError` inside `streamAnswer` and reported `FAIL unknown:` **for any
    // credential, working or not** — a credential gate that could only fail.
    //
    // Empty arrays rather than fixtures on purpose: the reader context is the
    // one input that is per-user, and this script deliberately sends no user
    // data to a vendor. The production route supplies the real values
    // (`routes/ask.ts:298-307`), so Ask itself was never affected.
    //
    // Nothing caught it because `apps/api/tsconfig.json` includes only
    // `src/**`, so this whole directory is invisible to `pnpm typecheck`.
    {
      mode: 'library',
      question: QUESTION,
      history: [],
      sources: SOURCES,
      profile: [],
      memories: [],
    },
  )) {
    answer += delta;
    deltas += 1;
  }
  const elapsed = Date.now() - startedAt;

  check(
    'Assistant: Gemini responded',
    answer.trim().length > 0,
    `${deltas} deltas, ${answer.length} chars, ${elapsed}ms`,
  );
  check('Assistant: response is usable prose', answer.trim().length > 10);

  // Citation validation: every [n] marker must point at supplied evidence.
  const sanitized = sanitizeCitationMarkers(answer, SOURCES.length);
  const inRange = sanitized.cited.every((n) => n >= 1 && n <= SOURCES.length);
  check(
    'Assistant: citations validated',
    inRange,
    `cited=[${sanitized.cited.join(',')}] dropped=[${sanitized.dropped.join(',')}]`,
  );
  if (sanitized.dropped.length > 0) {
    console.log(
      `      note: ${sanitized.dropped.length} out-of-range marker(s) were stripped before the ` +
        'client would see them. The validator did its job; the model cited badly.',
    );
  }
  return answer;
}

async function runStackReview(config: ReturnType<typeof loadConfig>): Promise<string> {
  const startedAt = Date.now();
  const review = await generateReview(
    { config, logger: captureLogger },
    { stackTitle: 'Infrastructure', editions: EDITIONS, previousTopics: [] },
  );
  const elapsed = Date.now() - startedAt;

  // generateReview returns null on *either* an unreachable model or output that
  // failed the Zod schema, so a non-null result proves both legs at once.
  const ok = check(
    'Stack Review: generated and passed the Zod schema',
    review !== null,
    review === null ? 'returned null (unreachable, or schema rejected the output)' : `${elapsed}ms`,
  );
  if (!ok || review === null) return '';

  check(
    'Stack Review: structured output has topics + narrative',
    review.topics.length > 0 && review.narrative.trim().length > 0,
    `${review.topics.length} topic(s)`,
  );

  // parse.ts drops out-of-range indices and then drops topics left with none, so
  // every surviving citation is positionally valid by construction. Asserting it
  // here proves the validator actually ran rather than being bypassed.
  // NOTE the base: the model cites 1-based (the prompt numbers editions from
  // [1]) and `parseReview` returns 0-based offsets into `editions`. Asserting
  // 1-based here rejected a perfectly valid index 0.
  const everyCitationInRange = review.topics.every((t) =>
    t.sourceIndices.every((i) => i >= 0 && i < EDITIONS.length),
  );
  check('Stack Review: every citation indexes real supplied evidence', everyCitationInRange);

  return `${review.narrative} ${review.topics.map((t) => t.label).join(' ')}`;
}

async function main(): Promise<void> {
  const config = loadConfig();

  console.log(
    `provider=${config.AI_PROVIDER ?? 'anthropic'}  model=${config.AI_MODEL ?? '(unset)'}`,
  );
  console.log('');

  if (!isAiEnabled(config)) {
    console.log('FAIL  AI_ENABLED is false — nothing to smoke test.');
    process.exit(1);
  }
  if (!hasProviderCredential(config)) {
    console.log('FAIL  the selected provider has no credential (GEMINI_API_KEY unset?).');
    process.exit(1);
  }

  let modelOutput = '';
  try {
    modelOutput += await runAsk(config);
    console.log('');
    modelOutput += await runStackReview(config);
  } catch (err) {
    const code = (err as { code?: string }).code ?? 'unknown';
    const message = err instanceof Error ? err.message : String(err);
    console.log(`FAIL  ${code}: ${message}`);
    results.push(false);
  }

  // The key never appeared in anything logged, nor in any model output.
  console.log('');
  const key = config.GEMINI_API_KEY ?? '';
  const haystack = `${logLines.join('\n')}\n${modelOutput}`;
  check(
    'API key absent from logs and model output',
    key.length > 0 && !haystack.includes(key),
    `${logLines.length} log lines scanned`,
  );

  // Usage should be real numbers from the provider, never invented.
  const telemetry = logLines.filter((l) => l.includes('ai call'));
  console.log('');
  console.log('telemetry lines:');
  for (const line of telemetry) console.log(`  ${line}`);

  const failed = results.filter((r) => !r).length;
  console.log('');
  console.log(failed === 0 ? 'RESULT: PASS' : `RESULT: FAIL (${failed} check(s))`);
  process.exit(failed === 0 ? 0 : 1);
}

void main();
