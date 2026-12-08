import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { type Config, isSummaryConfigured, isTtsConfigured } from '../config.js';
import { requirePlan } from '../core/plan-guard.js';
import {
  CreateIssueEventBody,
  LibraryListQuery,
  ListIssuesQuery,
  RecentlySavedQuery,
} from '../schemas/issues.js';
import {
  IssueNotFoundError,
  countIssues,
  getIssueBody,
  getIssueDetail,
  listIssues,
  listRecentlySaved,
  markAllRead,
  recordIssueEvent,
} from '../services/issues-service.js';
import { addToLibrary, listLibrary, removeFromLibrary } from '../services/library-service.js';
import { summarizeText, synthesizeSpeech } from '../services/ai-voice.js';
import {
  AI_FAILURE_MESSAGES,
  AIError,
  publicNameForAIErrorCode,
  statusForAIErrorCode,
} from '../services/ai/errors.js';
import { MAX_BODY_CHARS, htmlToText } from '../services/typesense/index.js';
import type { SignedUrlSigner } from '../services/r2.js';

export interface IssuesRoutesOptions {
  prisma: PrismaClient;
  signer: SignedUrlSigner;
  htmlUrlTtlSeconds: number;
  webOrigin: string;
  config: Config;
}

/**
 * Readable text for the summary model: the stored body when we can reach it,
 * else the 200-char snippet.
 *
 * Both AI-voice routes used to pass `issue.snippet` straight through, so the
 * model summarised a 200-char preview of a several-thousand-word edition. That
 * failed *quietly* — the output was thin but plausible, never an error. The
 * body is not on `getIssueDetail` (it only signs a URL), so it has to be
 * fetched; `getIssueBody` applies the same subscription gate that already ran.
 *
 * Reuses `htmlToText` — the same extraction Ask retrieval, the Stack Review
 * corpus and `insights-service.loadBodyText` use, so there is one definition of
 * "readable". `MAX_BODY_CHARS` bounds what we *send a model*; it is not a cap
 * on what we store, and `buildSummaryPrompt` trims further still.
 */
async function summaryTextFor(
  opts: IssuesRoutesOptions,
  userId: string,
  issue: { id: string; snippet: string | null },
): Promise<string> {
  try {
    const text = htmlToText(await getIssueBody(opts, userId, issue.id), MAX_BODY_CHARS);
    if (text) return text;
  } catch {
    // Storage unreachable — fall back to the snippet rather than 500 a summary.
  }
  return (issue.snippet ?? '').trim();
}

/**
 * Translate an AI failure into an honest reply, or `null` if it isn't one.
 *
 * `summarizeText` throws rather than returning null — deliberately, since these
 * routes back something the reader explicitly asked for. But `AIError` carried
 * no `statusCode`, so the error handler's `?? 500` turned a rejected credential,
 * a 429 and a timeout into one indistinguishable 500, and the web client (which
 * only special-cases 503) called all of them "Couldn't generate a summary right
 * now". A misconfiguration that reads as a transient blip is a misconfiguration
 * nobody goes and fixes.
 *
 * The message deliberately names no vendor and echoes no upstream body — a
 * provider error routinely quotes the prompt back, and the prompt is the
 * reader's own newsletter.
 */
function aiFailureReply(err: unknown): { status: number; body: AiFailureBody } | null {
  if (!(err instanceof AIError)) return null;
  return {
    status: statusForAIErrorCode(err.code),
    body: { error: publicNameForAIErrorCode(err.code), message: AI_FAILURE_MESSAGES[err.code] },
  };
}

interface AiFailureBody {
  error: string;
  message: string;
}

export function issuesRoutes(opts: IssuesRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    app.get('/issues', async (request) => {
      const user = request.requireUser();
      const query = ListIssuesQuery.parse(request.query);
      return listIssues(opts, user.id, query);
    });

    app.get('/issues/counts', async (request) => {
      const user = request.requireUser();
      return countIssues(opts, user.id);
    });

    app.post('/issues/read-all', async (request) => {
      const user = request.requireUser();
      return markAllRead(opts, user.id);
    });

    // Static paths, registered before `/issues/:id` — same rule as
    // `/stacks/pinned`, so "library" is never parsed as an issue id.
    app.get('/issues/library', async (request) => {
      const user = request.requireUser();
      const { limit } = LibraryListQuery.parse(request.query);
      return listLibrary(opts, user.id, limit);
    });

    app.get('/issues/recently-saved', async (request) => {
      const user = request.requireUser();
      const { limit } = RecentlySavedQuery.parse(request.query);
      return listRecentlySaved(opts, user.id, limit);
    });

    app.post('/issues/:id/library', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      try {
        return await addToLibrary(opts, user.id, id);
      } catch (err) {
        if (err instanceof IssueNotFoundError) return reply.code(404).send({ error: 'Not found' });
        throw err;
      }
    });

    app.delete('/issues/:id/library', async (request) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      // Deliberately not gated on readability: undo must work even if the
      // reader has unsubscribed in the meantime, or a keep could get stuck.
      return removeFromLibrary(opts, user.id, id);
    });

    app.get('/issues/:id', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      try {
        return await getIssueDetail(opts, user.id, id);
      } catch (err) {
        if (err instanceof IssueNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', message: 'Issue not found' });
        }
        throw err;
      }
    });

    app.get('/issues/:id/body', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      try {
        const html = await getIssueBody(opts, user.id, id);
        return (
          reply
            .header('Content-Type', 'text/html; charset=utf-8')
            .header('Cache-Control', 'private, no-store')
            // `security-headers.ts` deliberately sets no CSP because the API
            // serves JSON, leaving HTML routes to set their own — the share
            // routes do. This one was missed, which mattered more than the
            // others: it is the single endpoint the mobile reader loads as a
            // WebView *top-level document*, with no client-side sanitizer.
            //
            // `default-src 'none'` denies scripts outright, so a sanitizer miss
            // stops being code execution. `img-src 'self'` is not incidental
            // either: every image is already rewritten through `/proxy/image`,
            // so same-origin is sufficient, and it closes the CSS
            // `background-image` beacon that the `style` attribute would
            // otherwise fire straight at the sender.
            .header(
              'Content-Security-Policy',
              "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; " +
                "font-src 'self' data:; base-uri 'none'; form-action 'none'; " +
                "frame-ancestors 'self'",
            )
            .send(html)
        );
      } catch (err) {
        if (err instanceof IssueNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', message: 'Issue not found' });
        }
        throw err;
      }
    });

    app.get('/issues/:id/summary', async (request, reply) => {
      const user = request.requireUser();
      if (!isSummaryConfigured(opts.config)) {
        return reply
          .status(503)
          .send({ error: 'NotConfigured', message: 'AI summaries are not configured.' });
      }
      const { id } = request.params as { id: string };
      try {
        const issue = await getIssueDetail(opts, user.id, id);
        const summary = await summarizeText(
          { config: opts.config },
          { subject: issue.subject, text: await summaryTextFor(opts, user.id, issue) },
        );
        return reply.send({ summary });
      } catch (err) {
        if (err instanceof IssueNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', message: 'Issue not found' });
        }
        const ai = aiFailureReply(err);
        if (ai) return reply.status(ai.status).send(ai.body);
        throw err;
      }
    });

    // Pro — the "Listen to editions" row. The browser-speech reader in the web
    // app needs no server call, so this gates the premium synthesized voice.
    app.get(
      '/issues/:id/audio',
      { preHandler: [requirePlan(opts.config, 'PAID')] },
      async (request, reply) => {
        const user = request.requireUser();
        if (!isSummaryConfigured(opts.config) || !isTtsConfigured(opts.config)) {
          return reply
            .status(503)
            .send({ error: 'NotConfigured', message: 'AI voice is not configured.' });
        }
        const { id } = request.params as { id: string };
        try {
          const issue = await getIssueDetail(opts, user.id, id);
          const summary = await summarizeText(
            { config: opts.config },
            { subject: issue.subject, text: await summaryTextFor(opts, user.id, issue) },
          );
          const { audio, contentType } = await synthesizeSpeech({ config: opts.config }, summary);
          return reply
            .header('Content-Type', contentType)
            .header('Cache-Control', 'private, max-age=3600')
            .send(audio);
        } catch (err) {
          if (err instanceof IssueNotFoundError) {
            return reply.status(404).send({ error: 'NotFound', message: 'Issue not found' });
          }
          const ai = aiFailureReply(err);
          if (ai) return reply.status(ai.status).send(ai.body);
          throw err;
        }
      },
    );

    app.post('/issues/:id/events', async (request, reply) => {
      const user = request.requireUser();
      const { id } = request.params as { id: string };
      const body = CreateIssueEventBody.parse(request.body);
      try {
        const event = await recordIssueEvent(opts, user.id, id, {
          type: body.type,
          ...(body.readingSeconds !== undefined ? { readingSeconds: body.readingSeconds } : {}),
        });
        return reply.status(201).send(event);
      } catch (err) {
        if (err instanceof IssueNotFoundError) {
          return reply.status(404).send({ error: 'NotFound', message: 'Issue not found' });
        }
        throw err;
      }
    });
  };
}
