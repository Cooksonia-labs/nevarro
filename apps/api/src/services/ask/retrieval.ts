/**
 * Ask retrieval — turns a question into grounding `RetrievedSource[]` for one of
 * the three modes. Answers are strictly grounded, so this is where "what may the
 * model see" is decided.
 *
 *   this_issue — no index: load the open edition's body from R2, chunk + rank it.
 *   library    — the Node Typesense edition index filtered to the user's senders
 *                (Postgres keyword fallback when Typesense is unconfigured).
 *   discover   — the newsletter **catalog** (the set the Discover space
 *                searches), falling back to the edition index filtered to
 *                `discoverable` and deduped per newsletter, then to Postgres.
 *
 * Both searches are injectable (`searchEditions`, `searchCatalog`) so the whole
 * module tests against fakes with no running service.
 */
import { Prisma, type PrismaClient, SubscriptionStatus } from '@prisma/client';
import { readableEditionWhere } from '../issues-service.js';
import type { Config } from '../../config.js';
import { isTypesenseConfigured } from '../../config.js';
import {
  getTypesenseClient,
  htmlToText,
  NEWSLETTER_ISSUES_COLLECTION,
  type BodyLoader,
} from '../typesense/index.js';
import { chunkText, rankPassages, tokenize } from './chunk.js';
import { type CatalogNewsletter, type CatalogSearcher, searchCatalog } from './catalog.js';
import { extractDiscoveryTopic } from './topic.js';
import { type NewsSearcher, resolveNewsSearcher } from './news.js';
import { type AskWindow, windowFilterClause } from './window.js';
import type { AskModeName, RetrievedSource } from './types.js';

const SNIPPET_CHARS = 240;

export interface EditionSearchParams {
  query: string;
  /** Typesense `filter_by` expression, or undefined for no filter. */
  filterBy?: string | undefined;
  limit: number;
}

/** One edition hit from the index — the fields Ask grounds and cites on. */
export interface EditionHit {
  issueId: string;
  subject: string;
  senderId: string;
  senderName: string;
  snippet: string;
  body?: string | undefined;
  receivedAtSeconds?: number | undefined;
  sourceUrl?: string | undefined;
  score: number;
}

export type EditionSearcher = (params: EditionSearchParams) => Promise<EditionHit[]>;

export interface AskRetrievalDeps {
  prisma: PrismaClient;
  config: Config;
  /** Loads an edition's body HTML from R2 for this-issue passage ranking. */
  bodyLoader?: BodyLoader;
  /**
   * Injectable edition search. `undefined` → derive from Typesense config;
   * `null` → force the Postgres fallback (used in tests and when unconfigured).
   */
  searchEditions?: EditionSearcher | null;
  /**
   * Injectable catalog search. `undefined` → derive from `SEARCH_SERVICE_URL`;
   * `null` → force the edition-index path (tests, and any environment without
   * the search service).
   */
  searchCatalog?: CatalogSearcher | null;
  /**
   * Injectable news search. `undefined` → derive from `ASK_NEWS_ENABLED`;
   * `null` → force it off. Same contract as the other two, so a test never
   * reaches a real publisher to make its point.
   */
  searchNews?: NewsSearcher | null;
}

export interface RetrieveParams {
  mode: AskModeName;
  query: string;
  userId: string;
  issueId?: string;
  limit?: number;
  /**
   * The time window the question named, if any. Resolved once by the caller
   * (`routes/ask.ts`) so the same window reaches retrieval and the prompt —
   * parsing it twice invites the two disagreeing about what "this week" meant.
   */
  window?: AskWindow | null;
}

/** Default Typesense-backed edition searcher. */
export function createTypesenseEditionSearcher(config: Config): EditionSearcher {
  return async ({ query, filterBy, limit }) => {
    const client = getTypesenseClient(config);
    const res = await client
      .collections(NEWSLETTER_ISSUES_COLLECTION)
      .documents()
      .search({
        q: query.trim() || '*',
        query_by: 'subject,snippet,body',
        per_page: Math.min(Math.max(limit, 1), 50),
        include_fields: 'id,subject,snippet,body,sender_name,sender_id,received_at,source_url',
        // Only include filter_by when set — exactOptionalPropertyTypes rejects `undefined`.
        ...(filterBy ? { filter_by: filterBy } : {}),
      });
    const hits = (res.hits ?? []) as Array<{
      document: Record<string, unknown>;
      text_match?: number;
    }>;
    return hits.map((h, i) => {
      const d = h.document;
      return {
        issueId: String(d.id ?? ''),
        subject: String(d.subject ?? ''),
        senderId: String(d.sender_id ?? ''),
        senderName: String(d.sender_name ?? ''),
        snippet: typeof d.snippet === 'string' ? d.snippet : '',
        body: typeof d.body === 'string' ? d.body : undefined,
        receivedAtSeconds: typeof d.received_at === 'number' ? d.received_at : undefined,
        sourceUrl: typeof d.source_url === 'string' ? d.source_url : undefined,
        score: typeof h.text_match === 'number' ? h.text_match : hits.length - i,
      };
    });
  };
}

/**
 * Does this query have anything to search *for*?
 *
 * `tokenize` drops one-character tokens and 48 stop words, so "what is it",
 * "how do we" and "why" all reduce to nothing. That used to be invisible:
 * `keywordOr` returned `undefined`, the Postgres `where` collapsed to "this
 * reader's senders", and the retriever handed back the six newest issues in
 * date order — presented to the model as relevant grounding, which under
 * "answer ONLY from the numbered Sources" it then had to talk about. The
 * Typesense path had the same hole wearing a different hat: `q: query || '*'`
 * matches everything.
 *
 * Returning nothing is the honest answer. The prompt has a branch for empty
 * sources that refuses and asks a narrowing question.
 *
 * Note this does NOT catch "hi" or "hello" — both survive tokenization. Small
 * talk is `classifyTurn`'s job, upstream; this is the separate bug underneath.
 */
function hasSearchableTerms(query: string): boolean {
  return tokenize(query).length > 0;
}

function resolveSearcher(deps: AskRetrievalDeps): EditionSearcher | null {
  // An explicit value (including null) always wins so tests stay hermetic.
  if (deps.searchEditions !== undefined) return deps.searchEditions;
  return isTypesenseConfigured(deps.config) ? createTypesenseEditionSearcher(deps.config) : null;
}

/** Same injection contract as {@link resolveSearcher}: explicit wins, `null` forces off. */
function resolveCatalogSearcher(deps: AskRetrievalDeps): CatalogSearcher | null {
  if (deps.searchCatalog !== undefined) return deps.searchCatalog;
  if (!deps.config.SEARCH_SERVICE_URL) return null;
  return (params) => searchCatalog({ config: deps.config }, params);
}

/**
 * One catalog newsletter → a grounding source.
 *
 * `content` is the catalog's own description — public copy the publication
 * writes about itself. That matters for the same reason the comment on
 * {@link hitToSource} does: `content` is pasted verbatim into the prompt and the
 * model may quote it, so it must never be newsletter body text belonging to a
 * reader who hasn't subscribed. A marketing description is safe by construction,
 * where the edition path has to be careful to send only a snippet.
 *
 * `issueId` is empty: a catalog result is a *publication*, not an edition, and
 * there is no issue to open. `AskCitations` only dereferences `issueId` for
 * `kind: 'issue'`; a newsletter follows its `url`.
 */
function catalogToSource(n: CatalogNewsletter): RetrievedSource {
  const readership =
    n.subscribers && n.subscribers > 0 ? `${n.subscribers.toLocaleString('en-US')} readers` : null;
  const facts = [n.category, readership, n.paid ? 'paid' : 'free'].filter(Boolean).join(' · ');
  return {
    citation: {
      issueId: '',
      subject: n.name,
      senderId: n.id,
      senderName: n.domain || n.category || '',
      snippet: truncate(n.description ?? facts, SNIPPET_CHARS),
      kind: 'newsletter',
      ...(n.signupUrl ? { url: n.signupUrl } : {}),
      // Everything the UI needs to render the real DiscoverCard — including a
      // working subscribe — rather than a chip that only links out. All of it
      // comes from the catalog; the model contributes none of it.
      newsletter: {
        id: n.id,
        name: n.name,
        domain: n.domain,
        description: n.description ?? '',
        signupUrl: n.signupUrl ?? '',
        subscribed: n.subscribed,
        paid: n.paid,
        plans: n.plans,
        source: n.source,
        ...(n.category ? { category: n.category } : {}),
        ...(n.subscribers != null ? { subscribers: n.subscribers } : {}),
        ...(n.hot ? { hot: true } : {}),
        ...(n.founded ? { founded: n.founded } : {}),
        ...(n.author ? { author: n.author } : {}),
      },
    },
    content: [n.name, facts, n.description ?? ''].filter(Boolean).join(' — '),
    score: n.score,
  };
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

function hitToSource(hit: EditionHit, kind: 'issue' | 'newsletter'): RetrievedSource {
  // `kind: 'newsletter'` is a discover hit — a publication the reader does NOT
  // subscribe to. Snippet only there, never the body: `content` is pasted
  // verbatim into the prompt by `buildSourcesBlock`, and the system prompt
  // permits quoting, so a body here republishes a newsletter to someone who
  // never subscribed to it. `stack-review/corpus.ts` faced the same two-tier
  // problem and drew the line in the same place — "the catalog tier must never
  // republish the full body of a newsletter the reader doesn't subscribe to".
  //
  // `kind: 'issue'` is library/this_issue, both subscription-scoped, so the
  // body is the reader's own and is what makes a grounded answer possible.
  const content =
    kind === 'newsletter' ? hit.snippet || hit.subject : hit.body || hit.snippet || hit.subject;
  return {
    citation: {
      issueId: hit.issueId,
      subject: hit.subject,
      senderId: hit.senderId,
      senderName: hit.senderName,
      snippet: truncate(hit.snippet || content, SNIPPET_CHARS),
      kind,
      receivedAt: hit.receivedAtSeconds
        ? new Date(hit.receivedAtSeconds * 1000).toISOString()
        : undefined,
      url: hit.sourceUrl,
    },
    content,
    score: hit.score,
  };
}

/** Keep only the top-scoring hit per sender so Discover surfaces newsletters, not editions. */
function dedupeBySender(hits: EditionHit[]): EditionHit[] {
  const best = new Map<string, EditionHit>();
  for (const hit of hits) {
    const current = best.get(hit.senderId);
    if (!current || hit.score > current.score) best.set(hit.senderId, hit);
  }
  return [...best.values()].sort((a, b) => b.score - a.score);
}

async function subscribedSenderIds(prisma: PrismaClient, userId: string): Promise<string[]> {
  const subs = await prisma.subscription.findMany({
    where: { userId, status: { not: SubscriptionStatus.UNSUBSCRIBED } },
    select: { senderId: true },
  });
  return subs.map((s) => s.senderId);
}

/**
 * this_issue: rank passages of the open edition's body against the question.
 *
 * `userId` is required and is the access gate, not a nicety. This is the only
 * retrieval mode that takes an edition id straight from the caller —
 * `AskConversation.boundIssueId`, set from the request body at conversation
 * creation — so without a subscription check any reader could bind a chat to an
 * arbitrary `NewsletterIssue.id` and have its body loaded from R2, chunked, and
 * handed back as `sources` snippets.
 *
 * The check mirrors `getIssueDetail` in `issues-service.ts`: subscription to the
 * edition's sender is what grants access, and a miss is indistinguishable from
 * the edition not existing (both return nothing) so the existence of an
 * unsubscribed newsletter isn't leaked.
 */
export async function retrieveThisIssue(
  deps: AskRetrievalDeps,
  {
    issueId,
    userId,
    query,
    limit = 5,
  }: { issueId: string; userId: string; query: string; limit?: number | undefined },
): Promise<RetrievedSource[]> {
  // `findFirst` + the F-1 predicate, mirroring `getIssueDetail` — which is what
  // this used to claim to do while checking only the subscription. `issueId`
  // comes from `AskConversation.boundIssueId`, which the caller supplies, so
  // without this a reader could bind a conversation to another reader's
  // personalized edition and have its **body** chunked into the prompt.
  const issue = await deps.prisma.newsletterIssue.findFirst({
    where: { id: issueId, ...readableEditionWhere(userId) },
    include: { sender: true },
  });
  if (!issue) return [];

  const subscription = await deps.prisma.subscription.findUnique({
    where: { userId_senderId: { userId, senderId: issue.senderId } },
    select: { status: true },
  });
  if (!subscription || subscription.status === SubscriptionStatus.UNSUBSCRIBED) return [];

  const base = {
    issueId: issue.id,
    subject: issue.subject,
    senderId: issue.senderId,
    senderName: issue.sender.fromName,
    kind: 'issue' as const,
    receivedAt: issue.receivedAt.toISOString(),
    url: issue.sourceUrl ?? undefined,
  };

  const bodyHtml = deps.bodyLoader ? await deps.bodyLoader(issue) : null;
  const text = bodyHtml ? htmlToText(bodyHtml) : (issue.snippet ?? '');
  const passages = chunkText(text);
  const ranked = rankPassages(passages, query, limit);

  if (ranked.length === 0) {
    // The lead fallback is right for a real question whose words happen not to
    // hit a passage ("summarize this", "what's the takeaway") — the reader
    // asked about *this* edition, so grounding on its opening is responsive.
    // It is wrong when there is no question at all, where it degenerates into
    // "here is the top of the page" and the model dutifully summarises it.
    // `classifyTurn` already keeps greetings out of retrieval entirely; this is
    // the same rule one layer down, for a content turn that tokenizes to
    // nothing.
    if (!hasSearchableTerms(query)) return [];
    const lead = passages[0]?.text ?? issue.snippet ?? issue.subject;
    return [
      { citation: { ...base, snippet: truncate(lead, SNIPPET_CHARS) }, content: lead, score: 0 },
    ];
  }
  return ranked.map((p) => ({
    citation: { ...base, snippet: truncate(p.text, SNIPPET_CHARS) },
    content: p.text,
    score: p.score,
  }));
}

/**
 * library: the user's subscribed senders' editions, plus outside news when the
 * question named a time window.
 *
 * The blend is ordered deliberately — **editions first, news after**. The
 * prompt tells the model to lead with what the reader's own newsletters said,
 * and `buildSourcesBlock` numbers sources in array order, so putting the
 * library first means `[1]` is the reader's own material in the common case.
 *
 * The news leg runs only for a windowed question. That is the cost control and
 * also the product line: "what did Stratechery say about X" is a question about
 * the library and should stay in it, while "what is going on with AI in the past
 * week" is a question about the world that six newsletters can only partly
 * answer.
 */
export async function retrieveLibrary(
  deps: AskRetrievalDeps,
  {
    userId,
    query,
    limit = 6,
    window = null,
  }: {
    userId: string;
    query: string;
    limit?: number | undefined;
    window?: AskWindow | null | undefined;
  },
): Promise<RetrievedSource[]> {
  if (!hasSearchableTerms(query)) return [];

  // Concurrent, not sequential. The two have nothing to say to each other, and
  // awaiting them in turn would put a feed fetch (up to ASK_NEWS_TIMEOUT_MS)
  // entirely in front of the database round trip — pure added latency on the
  // path to the first token, on the one question shape that is already the
  // slowest. Ordering of the *result* is fixed below and does not depend on
  // which finishes first.
  const [editions, news] = await Promise.all([
    retrieveLibraryEditions(deps, userId, query, limit, window),
    window ? retrieveNews(deps, query, window) : Promise.resolve([]),
  ]);
  return [...editions, ...news];
}

/**
 * The news half of {@link retrieveLibrary}, isolated so a publisher outage is a
 * missing half rather than a failed answer.
 *
 * `createFeedNewsSearcher` already swallows per-feed failures, but an injected
 * searcher is arbitrary code and `retrieve` sits inside the SSE handler — a
 * throw here would abort the stream after the reader has seen it start.
 */
async function retrieveNews(
  deps: AskRetrievalDeps,
  query: string,
  window: AskWindow,
): Promise<RetrievedSource[]> {
  const searcher = resolveNewsSearcher({ config: deps.config }, deps.searchNews);
  if (!searcher) return [];
  try {
    return await searcher({ query, window, limit: deps.config.ASK_NEWS_MAX_ITEMS });
  } catch {
    return [];
  }
}

/** The library half: subscribed senders' editions, optionally bounded by `window`. */
async function retrieveLibraryEditions(
  deps: AskRetrievalDeps,
  userId: string,
  query: string,
  limit: number,
  window: AskWindow | null,
): Promise<RetrievedSource[]> {
  const senderIds = await subscribedSenderIds(deps.prisma, userId);
  if (senderIds.length === 0) return [];

  const searcher = resolveSearcher(deps);
  if (searcher) {
    // This expression is a **recall** device, not the access boundary, and the
    // `||` is why it cannot be one: a personalized edition carries the real
    // publisher's `sender_id`, so it matches the first disjunct for every
    // subscriber and the owner clause widens the set instead of narrowing it.
    // The owner arm is still wanted — it is what finds a reader's own web clips,
    // which carry a synthetic sender.
    //
    // The window is `&&`-ed around the whole disjunction, not appended to it.
    // `a || b && c` binds as `a || (b && c)` in Typesense as in most grammars,
    // which would leave the sender arm unfiltered and silently return editions
    // from outside the window the reader asked for.
    const senderScope = `(sender_id:[${senderIds.join(',')}]) || (owner_user_id:=${userId})`;
    const filterBy = window
      ? `(${senderScope}) && ${windowFilterClause(window)}`
      : `(${senderScope})`;
    const hits = await searcher({ query, filterBy, limit });
    // Postgres is the authority. `EditionHit` carries no `owner_user_id` (it is
    // not in `include_fields`), so the index cannot be trusted to have excluded
    // anything — and the index is the path that runs in production, which is
    // exactly how F-9 was mis-assessed. One id query per Ask call.
    const readable = await readableIssueIds(
      deps.prisma,
      userId,
      hits.map((h) => h.issueId),
    );
    return hits.filter((h) => readable.has(h.issueId)).map((h) => hitToSource(h, 'issue'));
  }
  return libraryFallback(deps.prisma, userId, senderIds, query, limit, window);
}

/**
 * discover: newsletters the reader could subscribe to.
 *
 * The **catalog** is the real answer — it is the set the Discover space
 * searches, and the only one that can honestly rank "the best" (it carries
 * readership and paid/free). The edition index is the fallback: it only knows
 * publications Nevarro happens to have received an edition from, which makes
 * coverage accidental rather than complete.
 *
 * Falling back rather than failing is deliberate. `searchCatalog` resolves to
 * `null` for an unset `SEARCH_SERVICE_URL`, a down service, a timeout or an
 * empty answer, and in every one of those cases the old behaviour is still
 * better than nothing.
 */
export async function retrieveDiscover(
  deps: AskRetrievalDeps,
  { query, userId, limit = 6 }: { query: string; userId: string; limit?: number | undefined },
): Promise<RetrievedSource[]> {
  if (!hasSearchableTerms(query)) return [];

  const catalog = resolveCatalogSearcher(deps);
  if (catalog) {
    // The catalog wants a topic, not a sentence: "cooking", not "find me
    // cooking newsletters". The edition index below keeps the raw question —
    // it matches against body text, where the extra words cost little.
    const found = await catalog({ query: extractDiscoveryTopic(query), userId, limit });
    if (found && found.length > 0) return found.map(catalogToSource);
  }

  const searcher = resolveSearcher(deps);
  if (searcher) {
    const hits = await searcher({ query, filterBy: 'discoverable:=true', limit: limit * 3 });
    return dedupeBySender(hits)
      .slice(0, limit)
      .map((h) => hitToSource(h, 'newsletter'));
  }
  return discoverFallback(deps.prisma, query, limit);
}

/** Dispatch to the retriever for `params.mode`. */
export async function retrieve(
  deps: AskRetrievalDeps,
  params: RetrieveParams,
): Promise<RetrievedSource[]> {
  switch (params.mode) {
    case 'this_issue':
      if (!params.issueId) return [];
      return retrieveThisIssue(deps, {
        issueId: params.issueId,
        userId: params.userId,
        query: params.query,
        limit: params.limit,
      });
    case 'library':
      return retrieveLibrary(deps, {
        userId: params.userId,
        query: params.query,
        limit: params.limit,
        window: params.window ?? null,
      });
    case 'discover':
      return retrieveDiscover(deps, {
        query: params.query,
        userId: params.userId,
        limit: params.limit,
      });
  }
}

// --- Postgres fallbacks (Typesense unconfigured) ---------------------------

/**
 * Non-optional by design. This used to return `undefined` for an empty term
 * list, and every caller spread it as `...(keyword ?? {})` — which silently
 * turned a keyword search into "everything, newest first". Callers now guard
 * with `hasSearchableTerms` before they get here, and the type is what keeps
 * the collapse from being reintroduced.
 */
function keywordOr(terms: [string, ...string[]]): Prisma.NewsletterIssueWhereInput {
  return {
    OR: terms.flatMap((t) => [
      { subject: { contains: t, mode: Prisma.QueryMode.insensitive } },
      { snippet: { contains: t, mode: Prisma.QueryMode.insensitive } },
    ]),
  };
}

/** Narrow `tokenize`'s output to the non-empty tuple `keywordOr` requires. */
function searchTerms(query: string): [string, ...string[]] {
  const terms = tokenize(query).slice(0, 6);
  const [first, ...rest] = terms;
  // Unreachable: every caller checks `hasSearchableTerms` first. Throwing beats
  // a silent match-all if a future caller forgets.
  if (first === undefined) throw new Error('searchTerms called with no searchable terms');
  return [first, ...rest];
}

/**
 * The ids among `issueIds` this reader may actually read.
 *
 * Exists because the index cannot answer it — see the comment at the call site.
 * Returns a Set so the caller filters in one pass and order is preserved by the
 * caller's own array rather than by Postgres.
 */
async function readableIssueIds(
  prisma: PrismaClient,
  userId: string,
  issueIds: string[],
): Promise<Set<string>> {
  if (issueIds.length === 0) return new Set();
  const rows = await prisma.newsletterIssue.findMany({
    where: { id: { in: issueIds }, ...readableEditionWhere(userId) },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

async function libraryFallback(
  prisma: PrismaClient,
  userId: string,
  senderIds: string[],
  query: string,
  limit: number,
  window: AskWindow | null,
): Promise<RetrievedSource[]> {
  const rows = await prisma.newsletterIssue.findMany({
    // `AND`, not two spreads. `readableEditionWhere` and `keywordOr` both return
    // an object keyed `OR`, so `{...a, ...b}` silently drops the first — the
    // predicate vanishes and the query still runs, still returns rows, and
    // still looks right. Caught by the test in this file, not by review.
    where: {
      AND: [
        { senderId: { in: senderIds } },
        readableEditionWhere(userId),
        keywordOr(searchTerms(query)),
        // Spread, so no window contributes no clause at all rather than an
        // always-true one — the un-windowed query stays byte-identical to what
        // it was before this leg existed.
        ...(window ? [{ receivedAt: { gte: window.since } }] : []),
      ],
    },
    include: { sender: true },
    orderBy: { receivedAt: 'desc' },
    take: limit,
  });
  return rows.map((issue, i) => ({
    citation: {
      issueId: issue.id,
      subject: issue.subject,
      senderId: issue.senderId,
      senderName: issue.sender.fromName,
      snippet: truncate(issue.snippet ?? issue.subject, SNIPPET_CHARS),
      kind: 'issue' as const,
      receivedAt: issue.receivedAt.toISOString(),
      url: issue.sourceUrl ?? undefined,
    },
    content: issue.snippet ?? issue.subject,
    score: rows.length - i,
  }));
}

async function discoverFallback(
  prisma: PrismaClient,
  query: string,
  limit: number,
): Promise<RetrievedSource[]> {
  const rows = await prisma.newsletterIssue.findMany({
    // Personalized copies excluded in the query, matching `discoverable` in the
    // Typesense document. Synthetic senders are still dropped below rather than
    // here because that rule is a domain suffix, which Prisma cannot express as
    // cheaply — but an edition addressed to one reader must never be a candidate
    // at all, so that half does belong in the where.
    where: { kind: 'NEWSLETTER', deliveredToUserId: null, ...keywordOr(searchTerms(query)) },
    include: { sender: true },
    orderBy: { receivedAt: 'desc' },
    take: limit * 5,
  });
  const bySender = new Map<string, (typeof rows)[number]>();
  for (const issue of rows) {
    // Synthetic senders (web-clips / welcome) aren't discoverable newsletters.
    if (issue.sender.domain.endsWith('flimsi.local')) continue;
    if (!bySender.has(issue.senderId)) bySender.set(issue.senderId, issue);
  }
  return [...bySender.values()].slice(0, limit).map((issue, i) => ({
    citation: {
      issueId: issue.id,
      subject: issue.subject,
      senderId: issue.senderId,
      senderName: issue.sender.fromName,
      snippet: truncate(issue.snippet ?? issue.subject, SNIPPET_CHARS),
      kind: 'newsletter' as const,
      receivedAt: issue.receivedAt.toISOString(),
      url: issue.sourceUrl ?? undefined,
    },
    content: issue.snippet ?? issue.subject,
    score: bySender.size - i,
  }));
}
