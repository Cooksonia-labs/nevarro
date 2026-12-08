import { type PrismaClient, NewsletterIssueKind } from '@prisma/client';
import { sanitizeEmailHtml } from './email/content-sanitizer.js';
import { fetchPublicUrl, NetGuardError, readCapped } from '../utils/net-guard.js';
import type { CreateClipBody, CreateClipResponse } from '../schemas/clips.js';
import type { SignedUrlSigner } from './r2.js';

export class ClipFetchError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ClipFetchError';
  }
}

export interface ClipsDependencies {
  prisma: PrismaClient;
  signer: SignedUrlSigner;
  fetchImpl?: typeof fetch;
  /** Absolute base for the image proxy, mirroring the email ingestion path. */
  proxyBase?: string;
  /**
   * Best-effort hook fired after a clip's issue is fully persisted — used to
   * send a "new in your inbox" push. Failures here never fail the clip.
   */
  onIssueCreated?: (userId: string, issueId: string) => void | Promise<void>;
}

const WEB_CLIPS_DOMAIN = 'web-clips.flimsi.local';

function webClipsFromEmail(userId: string): string {
  return `web-clips+${userId}@${WEB_CLIPS_DOMAIN}`;
}

function buildSnippet(html: string, fallback?: string): string | null {
  if (fallback) return fallback.slice(0, 280);
  const text = html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  return text.slice(0, 280);
}

async function ensureWebClipsSender(prisma: PrismaClient, userId: string): Promise<string> {
  const fromEmail = webClipsFromEmail(userId);
  const existing = await prisma.newsletterSender.findUnique({
    where: { fromEmail },
    select: { id: true },
  });
  if (existing) {
    await prisma.subscription.upsert({
      where: { userId_senderId: { userId, senderId: existing.id } },
      create: { userId, senderId: existing.id, status: 'ACTIVE' },
      update: {},
    });
    return existing.id;
  }

  const sender = await prisma.newsletterSender.create({
    data: {
      fromEmail,
      fromName: 'Web Clips',
      domain: WEB_CLIPS_DOMAIN,
      category: 'web-clips',
    },
    select: { id: true },
  });
  await prisma.subscription.create({
    data: { userId, senderId: sender.id, status: 'ACTIVE' },
  });
  return sender.id;
}

function storageKeyFor(userId: string, issueId: string): string {
  return `clips/${userId}/${issueId}.html`;
}

export async function createClip(
  deps: ClipsDependencies,
  userId: string,
  input: CreateClipBody,
): Promise<CreateClipResponse> {
  const { prisma, signer } = deps;

  const senderId = await ensureWebClipsSender(prisma, userId);

  const receivedAt = new Date();
  const publishedAt = input.publishedAt ? new Date(input.publishedAt) : null;

  // Sanitize BEFORE anything touches this HTML. It is caller-supplied (the
  // extension posts whatever the page contained, and `/clips/by-url` posts
  // whatever a fetched page contained), it is stored and later served as
  // `text/html` from `GET /issues/:id/body` with no CSP, and the mobile reader
  // loads that URL as a WebView top-level document with no sanitizer of its
  // own. The web reader happens to DOMPurify on read; mobile does not, so
  // storing raw made a clip a script-execution primitive there — reachable by
  // another user via `share-direct`, which points the recipient's inbox row at
  // the *sharer's* storage object.
  //
  // Same sanitizer the email ingestion path already uses, so clips and
  // editions cannot drift apart on what they consider safe.
  const safeHtml = sanitizeEmailHtml(input.html, { proxyBase: deps.proxyBase ?? '' }).sanitizedHtml;
  const snippet = buildSnippet(safeHtml, input.snippet);

  const issue = await prisma.newsletterIssue.create({
    data: {
      senderId,
      kind: NewsletterIssueKind.WEB_CLIP,
      subject: input.title.slice(0, 512),
      snippet,
      htmlStorageKey: 'pending',
      sourceUrl: input.url,
      author: input.author ?? null,
      publishedAt,
      readTimeSeconds: input.readTimeSeconds ?? null,
      receivedAt,
      // A clip is one reader's. NULL would mean "carried for everyone" to
      // `readableEditionWhere`, leaving the per-user synthetic sender as the
      // only barrier — and that barrier is a subscription row the subscribe
      // endpoint will create for anyone holding the sender id. See F-24.
      deliveredToUserId: userId,
    },
    select: { id: true, receivedAt: true },
  });

  const key = storageKeyFor(userId, issue.id);
  try {
    await signer.putObject(key, safeHtml, 'text/html; charset=utf-8');
    await prisma.newsletterIssue.update({
      where: { id: issue.id },
      data: { htmlStorageKey: key },
    });
  } catch (err) {
    // Compensate: a clip stuck at htmlStorageKey='pending' can never load in
    // the reader. Drop the row and surface the failure to the caller.
    await prisma.newsletterIssue.delete({ where: { id: issue.id } }).catch(() => {});
    throw err;
  }

  if (deps.onIssueCreated) {
    try {
      await deps.onIssueCreated(userId, issue.id);
    } catch {
      // best-effort notification; never fail the clip
    }
  }

  return {
    id: issue.id,
    url: input.url,
    title: input.title,
    receivedAt: issue.receivedAt.toISOString(),
  };
}

const FETCH_TIMEOUT_MS = 10_000;
const MAX_FETCH_BYTES = 2_000_000;

function extractTitle(html: string, fallback: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m || !m[1]) return fallback;
  const title = m[1].replace(/\s+/g, ' ').trim();
  return title.length > 0 ? title.slice(0, 512) : fallback;
}

export async function fetchAndCreateClip(
  deps: ClipsDependencies,
  userId: string,
  url: string,
): Promise<CreateClipResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  let html: string;
  try {
    // The URL is whatever the caller posted (`z.string().url()` happily accepts
    // `http://127.0.0.1:8090`, `http://169.254.169.254/`, `http://[::1]/`), and
    // the fetched body is PERSISTED as the caller's clip and read back through
    // `GET /issues/:id/body` — so an unguarded fetch here is a full-read SSRF
    // into whatever the API can reach, available to anyone who can register.
    // `redirect: 'follow'` made a public host enough to bounce inward.
    //
    // `fetchPublicUrl` is the primitive the image proxy already uses: http(s)
    // only, DNS-resolved and rejected on private/link-local ranges, and every
    // redirect hop re-validated (a plain `redirect: 'follow'` would skip that).
    const res = await fetchPublicUrl(url, {
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      init: {
        signal: controller.signal,
        headers: {
          'User-Agent': 'NevarroClipper/1.0 (+https://nevarroapp.com)',
          Accept: 'text/html,application/xhtml+xml',
        },
      },
    });
    if (!res.ok) {
      throw new ClipFetchError(res.status, `Upstream returned ${res.status}`);
    }
    const ctype = res.headers.get('content-type') ?? '';
    if (!ctype.includes('text/html') && !ctype.includes('application/xhtml')) {
      throw new ClipFetchError(415, `Unsupported content-type: ${ctype || 'unknown'}`);
    }
    // Count while reading rather than `arrayBuffer()`-then-check: the old order
    // let a host that lies about (or never declares) its length allocate
    // without bound in this process before anyone objected. `proxy-image.js`
    // fixed exactly this; clips never got the same treatment.
    const body = await readCapped(res, MAX_FETCH_BYTES);
    if (body === null) {
      throw new ClipFetchError(413, `Page exceeds ${MAX_FETCH_BYTES} bytes`);
    }
    html = new TextDecoder('utf-8').decode(body);
  } catch (err) {
    if (err instanceof ClipFetchError) throw err;
    if (err instanceof NetGuardError) {
      throw new ClipFetchError(400, err.message);
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ClipFetchError(504, 'Fetch timed out');
    }
    throw new ClipFetchError(502, err instanceof Error ? err.message : 'Fetch failed');
  } finally {
    clearTimeout(timer);
  }

  const title = extractTitle(html, url);
  return createClip(deps, userId, { url, title, html });
}
