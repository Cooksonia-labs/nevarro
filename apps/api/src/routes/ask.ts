/**
 * Ask routes — grounded, cited chat over the user's newsletters.
 *
 *   POST   /ask/conversations              open a chat (mode + optional issueId)
 *   GET    /ask/conversations              recent conversations (with at least one turn)
 *   GET    /ask/conversations/:id          one transcript
 *   DELETE /ask/conversations/:id          forget a conversation and its turns
 *   POST   /ask/conversations/:id/messages ask a question — Server-Sent Events
 *
 * The messages route streams SSE: a `sources` event (the citations), then either
 * `token` events (a generated answer) or a single `warming_up` event (retrieval-
 * only preview when ANTHROPIC_API_KEY is unset), then `done`. Everything that can
 * fail with a normal HTTP status — auth, ownership (404), the daily cap (429) —
 * happens before the response is hijacked into an event stream.
 */
import {
  AskMessageRole,
  type AskConversation,
  type PrismaClient,
  type Prisma,
} from '@prisma/client';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { type Config, isAskConfigured } from '../config.js';
import type { SignedUrlSigner } from '../services/r2.js';
import { createR2BodyLoader } from '../services/typesense/index.js';
import { retrieve } from '../services/ask/retrieval.js';
import { deriveConversationTitle, streamAnswer, type AskTurn } from '../services/ask/service.js';
import { classifyTurn } from '../services/ask/turn.js';
import { parseAskWindow } from '../services/ask/window.js';
import { loadReaderProfileLines, ReaderProfileCache } from '../services/ask/profile.js';
import { distillMemories, isDistillTurn, loadMemoryLines } from '../services/ask/memory/service.js';
import { sanitizeCitationMarkers } from '../services/ai/citations.js';
import { ASK_MODE_BY_NAME, ASK_MODE_NAME_BY_ENUM, type Citation } from '../services/ask/types.js';
import {
  type AskConversationSummary,
  CreateAskConversationBody,
  PostAskMessageBody,
} from '../schemas/ask.js';

export interface AskRoutesOptions {
  prisma: PrismaClient;
  config: Config;
  signer: SignedUrlSigner;
  /**
   * Where fire-and-forget work goes. Injectable so tests can await it; the
   * default must attach a `.catch`, because an unhandled rejection from a
   * detached promise takes the process down.
   */
  scheduleBackground?: (work: Promise<unknown>) => void;
}

/** How many prior turns to feed back as conversation history (bounds tokens). */
const HISTORY_TURNS = 20;

function sse(reply: FastifyReply, event: string, data: unknown): void {
  if (reply.raw.writableEnded) return;
  reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/**
 * Keep a hijacked SSE response from going quiet for too long.
 *
 * `server.ts` sets `connectionTimeout`, which is a socket *inactivity* timeout —
 * and an answer stream is legitimately silent while the model thinks, which on a
 * long retrieved context can outlast it. A comment line (`:` prefix) is ignored
 * by every EventSource client but counts as activity, so the socket survives.
 * It also defeats the idle timeouts of any proxy sitting between us and the
 * browser, which would otherwise cut the stream with no error anyone can see.
 *
 * Returns the stop function; callers must call it on every exit path.
 */
const HEARTBEAT_MS = 15_000;

function startHeartbeat(reply: FastifyReply): () => void {
  const timer = setInterval(() => {
    if (reply.raw.writableEnded) return;
    reply.raw.write(': keepalive\n\n');
  }, HEARTBEAT_MS);
  // Never hold the process open for a heartbeat during shutdown.
  timer.unref();
  const stop = (): void => clearInterval(timer);
  // A client that navigates away closes the socket; without this the interval
  // outlives the request it belongs to.
  reply.raw.on('close', stop);
  return stop;
}

function startOfUtcDay(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function summarize(convo: AskConversation): AskConversationSummary {
  return {
    id: convo.id,
    mode: ASK_MODE_NAME_BY_ENUM[convo.mode],
    boundIssueId: convo.boundIssueId,
    title: convo.title,
    createdAt: convo.createdAt.toISOString(),
    updatedAt: convo.updatedAt.toISOString(),
  };
}

/** Prior turns oldest-first, skipping empty assistant placeholders (invalid to replay). */
async function loadHistory(prisma: PrismaClient, conversationId: string): Promise<AskTurn[]> {
  const rows = await prisma.askMessage.findMany({
    where: { conversationId, content: { not: '' } },
    orderBy: { createdAt: 'desc' },
    take: HISTORY_TURNS,
    select: { role: true, content: true },
  });
  return rows.reverse().map((m) => ({
    role: m.role === AskMessageRole.ASSISTANT ? ('assistant' as const) : ('user' as const),
    content: m.content,
  }));
}

export function askRoutes(opts: AskRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    const { prisma, config } = opts;
    const bodyLoader = createR2BodyLoader(opts.signer);
    // Per-route-instance, not module scope: a module-level cache is shared by
    // every test server in a run and bleeds one suite's reader into another's.
    const profileCache = new ReaderProfileCache();
    const scheduleBackground =
      opts.scheduleBackground ??
      ((work: Promise<unknown>) => {
        void work.catch((err: unknown) => app.log.error({ err }, 'ask background work failed'));
      });
    const retrievalDeps = { prisma, config, bodyLoader };
    // `logger` gives the AI service somewhere to emit its per-call telemetry.
    const serviceDeps = { config, logger: app.log };

    app.post('/ask/conversations', async (request, reply) => {
      const user = request.requireUser();
      const body = CreateAskConversationBody.parse(request.body);
      const convo = await prisma.askConversation.create({
        data: {
          userId: user.id,
          mode: ASK_MODE_BY_NAME[body.mode],
          boundIssueId: body.mode === 'this_issue' ? (body.issueId ?? null) : null,
        },
      });
      return reply.status(201).send(summarize(convo));
    });

    app.get('/ask/conversations', async (request, reply) => {
      const user = request.requireUser();
      const convos = await prisma.askConversation.findMany({
        // Conversations with no turns are debris, not history: the row is created
        // before the first question is validated, so every attempt that bounces off
        // the daily cap (429, below) leaves a titleless orphan behind. The user
        // never saw those as a chat, so the history list must not either.
        where: { userId: user.id, messages: { some: {} } },
        orderBy: { updatedAt: 'desc' },
        take: 50,
      });
      return reply.send({ conversations: convos.map(summarize) });
    });

    app.get('/ask/conversations/:id', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      const convo = await prisma.askConversation.findFirst({
        where: { id, userId: user.id },
        include: { messages: { orderBy: { createdAt: 'asc' } } },
      });
      if (!convo) {
        return reply.status(404).send({ error: 'NotFound', message: 'Conversation not found' });
      }
      return reply.send({
        ...summarize(convo),
        messages: convo.messages.map((m) => ({
          id: m.id,
          role: m.role === AskMessageRole.ASSISTANT ? 'assistant' : 'user',
          content: m.content,
          citations: (m.citations as Citation[] | null) ?? [],
          createdAt: m.createdAt.toISOString(),
        })),
      });
    });

    app.delete('/ask/conversations/:id', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      // Ownership lives in the `where`, not in a preceding read — there is no window
      // between the check and the delete. Turns go with it via the cascade on
      // `AskMessage.conversationId`. 404 (not 403) for someone else's id, matching
      // the read above: a wrong guess must not confirm the conversation exists.
      const result = await prisma.askConversation.deleteMany({ where: { id, userId: user.id } });
      if (result.count === 0) {
        return reply.status(404).send({ error: 'NotFound', message: 'Conversation not found' });
      }
      return reply.status(204).send();
    });

    app.post('/ask/conversations/:id/messages', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      const body = PostAskMessageBody.parse(request.body);

      const convo = await prisma.askConversation.findFirst({ where: { id, userId: user.id } });
      if (!convo) {
        return reply.status(404).send({ error: 'NotFound', message: 'Conversation not found' });
      }

      // Per-user daily cap on questions asked.
      const usedToday = await prisma.askMessage.count({
        where: {
          role: AskMessageRole.USER,
          createdAt: { gte: startOfUtcDay() },
          conversation: { userId: user.id },
        },
      });
      if (usedToday >= config.ASK_DAILY_MESSAGE_LIMIT) {
        return reply
          .status(429)
          .send({ error: 'RateLimited', message: 'Daily Ask limit reached. Try again tomorrow.' });
      }

      const modeName = ASK_MODE_NAME_BY_ENUM[convo.mode];
      const history = await loadHistory(prisma, convo.id); // prior turns, before this one
      // Decided here, before retrieval, because it decides *whether* retrieval
      // runs. It cannot be delegated to the model: by the time the model reads
      // the question, the sources are already in its user message, and the only
      // way to let it opt out would be an "unless the question is social,
      // ignore the Sources" escape in the grounding contract.
      const kind = classifyTurn(body.content);

      // Resolved once, here, and threaded to both retrieval and the prompt.
      // Parsing it in each place would let the two disagree about what "this
      // week" meant — retrieval filtering from one instant while the answer
      // claims another — and the reader would have no way to see the gap.
      // Only a content turn has a window: "hi" naming a month is still "hi".
      const window = kind === 'content' ? parseAskWindow(body.content, new Date()) : null;

      await prisma.askMessage.create({
        data: { conversationId: convo.id, role: AskMessageRole.USER, content: body.content },
      });
      await prisma.askConversation.update({
        where: { id: convo.id },
        data: {
          updatedAt: new Date(),
          title: convo.title ?? deriveConversationTitle(body.content),
        },
      });

      // Retrieval runs before the hijack so a failure surfaces as a normal 500.
      // Skipped entirely for small talk: a greeting has nothing to retrieve,
      // and whatever came back would become binding grounding.
      //
      // The profile loads alongside it rather than after, so knowing who the
      // reader is costs no wall clock on the path to the first token. It is
      // wanted on *every* kind of turn — a greeting is exactly when the
      // reader's name and an empty library matter most.
      const [sources, profile, memories] = await Promise.all([
        kind === 'content'
          ? retrieve(retrievalDeps, {
              mode: modeName,
              query: body.content,
              userId: user.id,
              window,
              ...(convo.boundIssueId ? { issueId: convo.boundIssueId } : {}),
            })
          : Promise.resolve([]),
        loadReaderProfileLines(prisma, profileCache, user.id, (err) =>
          app.log.warn({ err, userId: user.id }, 'ask reader profile load failed'),
        ),
        loadMemoryLines(prisma, user.id, (err) =>
          app.log.warn({ err, userId: user.id }, 'ask memory load failed'),
        ),
      ]);
      const citations = sources.map((s) => s.citation);

      // Take over the response for Server-Sent Events. Hijacking bypasses
      // Fastify's onSend hooks — including CORS — so mirror fastifyCors's config
      // here, or the browser blocks reading the cross-origin stream. Pin the
      // header to the configured WEB_ORIGIN allow-list; do NOT reflect
      // request.headers.origin — with credentials that would let any site read
      // the stream.
      reply.hijack();
      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        'Access-Control-Allow-Origin': config.WEB_ORIGIN,
        'Access-Control-Allow-Credentials': 'true',
      });
      const stopHeartbeat = startHeartbeat(reply);
      try {
        // `kind` rides along so the panel can say what it is actually doing —
        // "Reading your newsletters…" is a lie when nothing was retrieved.
        sse(reply, 'sources', { citations, kind });

        let answer = '';
        try {
          if (isAskConfigured(config)) {
            for await (const chunk of streamAnswer(serviceDeps, {
              mode: modeName,
              question: body.content,
              kind,
              history,
              sources,
              profile,
              memories,
              window,
            })) {
              answer += chunk;
              sse(reply, 'token', { text: chunk });
            }
          } else {
            sse(reply, 'warming_up', {
              message:
                'Ask is warming up — here are the issues that match. Answering turns on once the assistant is connected.',
            });
          }
        } catch (err) {
          app.log.error({ err }, 'ask stream failed');
          sse(reply, 'error', { message: 'Something went wrong generating the answer.' });
        }

        // Validate the [n] markers against the sources actually supplied, then
        // persist the cleaned answer. Deliberately after the stream, not during
        // it: a marker can straddle two deltas, so rewriting tokens in flight
        // would mean buffering and losing the incremental UX. Live tokens go out
        // verbatim; the transcript a reader re-opens is the checked one.
        const sanitized = sanitizeCitationMarkers(answer, sources.length);
        if (sanitized.dropped.length > 0) {
          app.log.warn(
            {
              conversationId: convo.id,
              dropped: sanitized.dropped,
              sourceCount: sources.length,
            },
            'ask answer cited missing sources',
          );
        }

        const assistant = await prisma.askMessage.create({
          data: {
            conversationId: convo.id,
            role: AskMessageRole.ASSISTANT,
            content: sanitized.text,
            citations: citations as unknown as Prisma.InputJsonValue,
          },
        });
        await prisma.askConversation.update({
          where: { id: convo.id },
          data: { updatedAt: new Date() },
        });

        sse(reply, 'done', { messageId: assistant.id });

        // Learn something about the reader — after `done`, never awaited, so it
        // cannot delay a reply. Gated on a content turn (there is nothing to
        // learn from "hi"), on a credentialled provider, and on the turn
        // number; `distillMemories` applies the per-user cooldown itself.
        if (kind === 'content' && isAskConfigured(config) && isDistillTurn(history)) {
          scheduleBackground(
            distillMemories(
              {
                prisma,
                config,
                logger: app.log,
                onMemoriesChanged: (userId) => profileCache.delete(userId),
              },
              {
                userId: user.id,
                conversationId: convo.id,
                history,
                question: body.content,
              },
            ),
          );
        }
      } finally {
        // Covers the persist calls above too: they sit outside the inner catch,
        // so before this a Prisma failure left the hijacked response open with
        // the heartbeat ticking against a socket nobody would ever end.
        stopHeartbeat();
        if (!reply.raw.writableEnded) reply.raw.end();
      }
    });
  };
}
