/**
 * Live end-to-end check of every AI surface, through the real HTTP routes.
 *
 * Run:  pnpm --filter @nevarro/api ai-surfaces-smoke
 *
 * `gemini-smoke.ts` proves the *provider* by calling `streamAnswer` /
 * `generateReview` directly. This proves the *product*: auth, retrieval against
 * the real database, SSE framing, citation validation, and persistence — the
 * layers between a working provider and a working feature.
 *
 * It listens on a real port rather than using `app.inject()`, because the Ask
 * route calls `reply.hijack()` to stream SSE and an injected response does not
 * model that faithfully. A real socket is the only honest test of it.
 *
 * Conventions, same as the sibling script: never prints newsletter content,
 * never prints the API key, and writes nothing the routes themselves would not
 * write (one Ask conversation and its two messages).
 */
import '../src/load-env.js';
import { PrismaClient } from '@prisma/client';
import {
  hasProviderCredential,
  isAiEnabled,
  isAskConfigured,
  isInsightsConfigured,
  isSummaryConfigured,
  isTtsConfigured,
  loadConfig,
} from '../src/config.js';
import { SUBJECT_BUDGET } from '@nevarro/email';
import { sanitizeCitationMarkers } from '../src/services/ai/citations.js';
import { generateDigestSubject } from '../src/services/digest/subject-service.js';
import { currentWindowStart, windowEnd } from '../src/services/stack-review/window.js';
import { buildServer } from '../src/server.js';

const PORT = Number(process.env.SMOKE_PORT ?? 3099);
const EMAIL = process.env.SEED_DEMO_EMAIL ?? 'demo@nevarroapp.com';
const PASSWORD = process.env.SEED_DEMO_PASSWORD ?? 'demo-password-1234';

const results: { label: string; ok: boolean }[] = [];

function check(label: string, ok: boolean, detail = ''): boolean {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  results.push({ label, ok });
  return ok;
}

function info(line: string): void {
  console.log(`      ${line}`);
}

/** One SSE frame: `event: <name>` + `data: <json>`. */
interface Frame {
  event: string;
  data: unknown;
}

/**
 * Read an SSE body to completion, preserving frame order.
 *
 * Order matters here: the route must emit `sources` before any `token`, so the
 * client can render citation chips before the prose that references them.
 */
async function readSse(res: Response): Promise<Frame[]> {
  const frames: Frame[] = [];
  if (!res.body) return frames;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let split: number;
    while ((split = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, split);
      buffer = buffer.slice(split + 2);
      let event = 'message';
      const dataLines: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length === 0) continue; // heartbeat
      let data: unknown = null;
      try {
        data = JSON.parse(dataLines.join('\n'));
      } catch {
        /* keepalive or partial */
      }
      frames.push({ event, data });
    }
  }
  return frames;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const prisma = new PrismaClient();

  console.log(
    `provider=${config.AI_PROVIDER ?? 'anthropic'}  model=${config.AI_MODEL ?? '(unset)'}`,
  );
  console.log(
    `gates: ask=${isAskConfigured(config)} summary=${isSummaryConfigured(config)} ` +
      `insights=${isInsightsConfigured(config)} tts=${isTtsConfigured(config)}`,
  );
  console.log('');

  if (!isAiEnabled(config) || !hasProviderCredential(config)) {
    console.log('FAIL  AI is disabled or uncredentialled — nothing to test.');
    process.exit(1);
  }

  const app = await buildServer({ config, prisma });
  await app.listen({ port: PORT, host: '127.0.0.1' });
  const base = `http://127.0.0.1:${PORT}`;

  try {
    // ---- auth -------------------------------------------------------------
    const login = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    });
    if (!check('logged in as the demo user', login.ok, `HTTP ${login.status}`)) {
      info(`tried ${EMAIL} — seed it with: pnpm --filter @nevarro/api db:seed:demo`);
      throw new Error('cannot continue without a session');
    }
    const cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
    const authed = { cookie, 'content-type': 'application/json' };

    // ---- 1. Ask -----------------------------------------------------------
    console.log('');
    const convoRes = await fetch(`${base}/ask/conversations`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({ mode: 'library' }),
    });
    const convo = (await convoRes.json()) as { id: string };
    check('Ask: conversation created', convoRes.status === 201, `HTTP ${convoRes.status}`);

    const started = Date.now();
    const streamRes = await fetch(`${base}/ask/conversations/${convo.id}/messages`, {
      method: 'POST',
      headers: authed,
      body: JSON.stringify({
        content: 'What have my newsletters said recently? Cite your sources.',
      }),
    });
    const frames = await readSse(streamRes);
    const elapsed = Date.now() - started;

    const names = frames.map((f) => f.event);
    const firstSources = names.indexOf('sources');
    const firstToken = names.indexOf('token');
    const tokens = frames.filter((f) => f.event === 'token');
    const answer = tokens.map((f) => (f.data as { text?: string })?.text ?? '').join('');

    check(
      'Ask: streamed a real answer',
      tokens.length > 0,
      `${tokens.length} tokens, ${answer.length} chars, ${elapsed}ms`,
    );
    check('Ask: no warming-up fallback (the gate is on)', !names.includes('warming_up'));
    check('Ask: no error frame', !names.includes('error'));
    check(
      'Ask: sources arrived before the first token',
      firstSources >= 0 && firstToken >= 0 && firstSources < firstToken,
      `sources@${firstSources} token@${firstToken}`,
    );

    const sourcesFrame = frames[firstSources]?.data as { citations?: unknown[] } | undefined;
    const citationCount = sourcesFrame?.citations?.length ?? 0;
    check('Ask: retrieval returned real sources', citationCount > 0, `${citationCount} citations`);

    // The persisted transcript is the checked one — live tokens go out verbatim.
    const persisted = await prisma.askMessage.findFirst({
      where: { conversationId: convo.id, role: 'ASSISTANT' },
      orderBy: { createdAt: 'desc' },
    });
    const sanitized = sanitizeCitationMarkers(persisted?.content ?? '', citationCount);
    check('Ask: assistant turn persisted', Boolean(persisted?.content?.trim()));
    check(
      'Ask: persisted answer has no out-of-range citation markers',
      sanitized.dropped.length === 0,
      `cited=[${sanitized.cited.join(',')}] dropped=[${sanitized.dropped.join(',')}]`,
    );
    const storedCitations = (persisted?.citations as unknown[] | null) ?? [];
    check(
      'Ask: citations persisted with the turn',
      storedCitations.length > 0,
      `${storedCitations.length} stored`,
    );

    // ---- 2. Stack Review --------------------------------------------------
    //
    // Builds its own stack rather than reusing an existing one. A review only
    // has a corpus when the stack holds senders the user is subscribed to *and*
    // those senders published inside the current window (a fixed 7-day bucket
    // anchored to UTC Monday — see `stack-review/window.ts`). The seeded stacks
    // are empty, so reviewing one proves only that the empty path works. This
    // creates a stack from senders that actually published this week, reviews
    // it, then deletes it — all through the real routes.
    console.log('');
    const windowStart = currentWindowStart(new Date());
    const me0 = await prisma.user.findUnique({ where: { email: EMAIL }, select: { id: true } });
    const liveSubs = await prisma.subscription.findMany({
      where: { userId: me0?.id ?? '', status: { not: 'UNSUBSCRIBED' } },
      select: { senderId: true },
    });
    const publishing = await prisma.newsletterIssue.groupBy({
      by: ['senderId'],
      where: {
        senderId: { in: liveSubs.map((s) => s.senderId) },
        receivedAt: { gte: windowStart, lt: windowEnd(windowStart) },
      },
      _count: { _all: true },
    });
    const senders = await prisma.newsletterSender.findMany({
      where: { id: { in: publishing.map((p) => p.senderId) } },
      select: { id: true, fromName: true, domain: true },
    });

    let tempStackId: string | null = null;
    if (senders.length === 0) {
      check(
        'Stack Review: senders published inside the current window',
        false,
        'nothing published this week — cannot prove generation',
      );
    } else {
      info(
        `${senders.length} subscribed sender(s) published since ${windowStart.toISOString().slice(0, 10)}`,
      );
      const created = await fetch(`${base}/stacks`, {
        method: 'POST',
        headers: authed,
        body: JSON.stringify({ title: 'AI smoke test stack' }),
      });
      const stack = (await created.json()) as { id: string };
      tempStackId = stack.id;
      check('Stack Review: temp stack created', created.status === 201, `HTTP ${created.status}`);

      for (const s of senders) {
        await fetch(`${base}/stacks/${stack.id}/items`, {
          method: 'POST',
          headers: authed,
          body: JSON.stringify({ domain: s.domain, name: s.fromName, senderId: s.id }),
        });
      }

      const started2 = Date.now();
      const reviewRes = await fetch(`${base}/stacks/${stack.id}/review`, { headers: { cookie } });
      const okStatus = check(
        'Stack Review: endpoint answered 200',
        reviewRes.status === 200,
        `HTTP ${reviewRes.status}, ${Date.now() - started2}ms`,
      );
      if (okStatus) {
        const review = (await reviewRes.json()) as {
          topics?: { label: string; sourceIndices: number[] }[];
          narrative?: string;
          editionCount?: number;
        };
        const topics = review.topics ?? [];
        check('Stack Review: returned a narrative', Boolean(review.narrative?.trim()));
        check(
          'Stack Review: returned at least one topic',
          topics.length > 0,
          `${topics.length} topic(s)`,
        );
        // parseReview returns 0-based offsets into `editions` — NOT 1-based.
        const bounded = topics.every((t) =>
          t.sourceIndices.every(
            (i) => i >= 0 && i < (review.editionCount ?? Number.MAX_SAFE_INTEGER),
          ),
        );
        check(
          'Stack Review: every citation index is in range',
          bounded,
          `over ${review.editionCount ?? '?'} editions`,
        );
      }
    }

    const rollupRes = await fetch(`${base}/stacks/review/rollup`, { headers: { cookie } });
    check(
      'Stack Review: rollup answered 200',
      rollupRes.status === 200,
      `HTTP ${rollupRes.status}`,
    );

    if (tempStackId) {
      const del = await fetch(`${base}/stacks/${tempStackId}`, {
        method: 'DELETE',
        headers: { cookie },
      });
      check(
        'Stack Review: temp stack cleaned up',
        del.ok || del.status === 204,
        `HTTP ${del.status}`,
      );
    }

    // ---- 3. Issue summary -------------------------------------------------
    console.log('');
    const me = await prisma.user.findUnique({ where: { email: EMAIL }, select: { id: true } });
    const subs = await prisma.subscription.findMany({
      where: { userId: me?.id ?? '' },
      select: { senderId: true },
    });
    const issue = await prisma.newsletterIssue.findFirst({
      where: { senderId: { in: subs.map((s) => s.senderId) } },
      select: { id: true },
      orderBy: { receivedAt: 'desc' },
    });
    if (!issue) {
      check('Summary: a reachable issue exists', false, 'demo user has no reachable issues');
    } else {
      const sumRes = await fetch(`${base}/issues/${issue.id}/summary`, { headers: { cookie } });
      const ok = check(
        'Summary: endpoint answered 200',
        sumRes.status === 200,
        `HTTP ${sumRes.status}`,
      );
      if (ok) {
        const { summary } = (await sumRes.json()) as { summary: string };
        check(
          'Summary: non-empty text returned',
          summary.trim().length > 0,
          `${summary.length} chars`,
        );
      }
      const denied = await fetch(`${base}/issues/does-not-exist-at-all/summary`, {
        headers: { cookie },
      });
      check(
        'Summary: unreachable issue is a clean 404, not a 500',
        denied.status === 404,
        `HTTP ${denied.status}`,
      );
    }

    // ---- 3b. Daily digest subject -----------------------------------------
    //
    // Not through a route: the subject is resolved in the sweep and the preview
    // payload deliberately carries none, so the service is the real entry
    // point. Synthetic editions, like `gemini-smoke.ts` — no reader's mail is
    // sent to a vendor to satisfy a smoke test.
    //
    // **The number to watch is the accept rate**, not whether one call worked.
    // The fallback is silent and correct, so a subject that always falls back
    // looks exactly like a feature that is working. The per-call deadline was
    // once set at the median latency and sent half of all digests down the
    // fallback path with every test still green; this loop is how that was
    // found, and how it would be found again.
    console.log('');
    const digestProps = {
      topFiveOnly: false,
      issues: [
        {
          id: 'smoke-d1',
          subject: 'Frontier labs and the compute wall',
          senderName: 'Import AI',
          domain: 'example.com',
          snippet: null,
          readTimeSeconds: 540,
          url: 'https://example.com/1',
        },
        {
          id: 'smoke-d2',
          subject: 'Private equity discovers patience',
          senderName: 'The Diff',
          domain: 'example.org',
          snippet: null,
          readTimeSeconds: 480,
          url: 'https://example.com/2',
        },
      ],
    };

    const SUBJECT_ATTEMPTS = 5;
    const subjects: string[] = [];
    const subjectStartedAt = Date.now();
    for (let n = 0; n < SUBJECT_ATTEMPTS; n++) {
      const line = await generateDigestSubject({ config, logger: app.log }, digestProps);
      if (line) subjects.push(line);
    }
    const subjectMs = Date.now() - subjectStartedAt;

    check(
      'Digest subject: the model answers more often than it falls back',
      subjects.length > SUBJECT_ATTEMPTS / 2,
      `${subjects.length}/${SUBJECT_ATTEMPTS} accepted, ${Math.round(subjectMs / SUBJECT_ATTEMPTS)}ms avg`,
    );
    check(
      'Digest subject: every accepted line is header-safe and within budget',
      subjects.every((s) => !/[\r\n]/.test(s) && s.length <= SUBJECT_BUDGET && !s.includes('!')),
    );
    // Lengths only, never the lines themselves — same rule as the sibling
    // script. Read them with your own eyes when judging tone; a smoke test
    // cannot tell you whether a joke landed.
    info(`subject lengths: ${subjects.map((s) => s.length).join(', ')}`);

    // ---- 4. key hygiene ---------------------------------------------------
    console.log('');
    const key = config.GEMINI_API_KEY ?? '';
    const everythingSeen = JSON.stringify(frames) + (persisted?.content ?? '');
    check(
      'API key absent from every response body',
      key.length > 0 && !everythingSeen.includes(key),
    );
  } finally {
    await app.close();
    await prisma.$disconnect();
  }

  const failed = results.filter((r) => !r.ok);
  console.log('');
  if (failed.length === 0) {
    console.log('RESULT: PASS');
  } else {
    console.log(`RESULT: FAIL (${failed.length})`);
    for (const f of failed) console.log(`  - ${f.label}`);
  }
  process.exit(failed.length === 0 ? 0 : 1);
}

void main();
