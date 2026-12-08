/**
 * Review grounding — gathers the editions a stack's review is built from.
 *
 * A `StackItem` is keyed by `domain` and its `senderId` is nullable, so a stack
 * routinely holds newsletters the user doesn't subscribe to and for which there
 * are no local editions at all. Two tiers, per item:
 *
 *   library — the item has a `senderId` *and* the user has a live subscription:
 *             read real `NewsletterIssue` rows in-window from Postgres and load
 *             each body from R2, same as Ask's this-issue path.
 *   catalog — otherwise: fall back to the public Typesense discovery index
 *             filtered to that domain, snippet-only.
 *
 * The subscription check is the access gate, and it mirrors `getIssueDetail`:
 * having a newsletter in a stack is not permission to read its editions. The
 * catalog tier only ever surfaces public discovery data, so the fallback can't
 * launder paid body text.
 *
 * `EditionSearcher` is reused from Ask's retrieval so the injectable-fake test
 * story carries over and there's one Typesense access shape in the codebase.
 */
import { SubscriptionStatus, type PrismaClient } from '@prisma/client';
import type { Config } from '../../config.js';
import { isTypesenseConfigured } from '../../config.js';
import { htmlToText, type BodyLoader, type IssueWithSender } from '../typesense/index.js';
import { createTypesenseEditionSearcher, type EditionSearcher } from '../ask/retrieval.js';
import type { CorpusEdition, ReviewCitation } from './types.js';
import { windowEnd } from './window.js';
import { readableEditionWhere } from '../issues-service.js';

/** Editions pulled per subscribed newsletter. Enough for a trend, not a wall of text. */
const PER_SENDER_LIMIT = 4;
/** Catalog editions per unsubscribed newsletter — thinner, since it's snippets only. */
const PER_CATALOG_LIMIT = 2;
/** Total editions the model sees. Caps prompt size regardless of stack width. */
export const MAX_EDITIONS = 24;
/** Body text kept per edition. Trends live in the lede, not paragraph 40. */
const CONTENT_CHARS = 1200;
const SNIPPET_CHARS = 240;

export interface CorpusDeps {
  prisma: PrismaClient;
  config: Config;
  /** Loads an edition body from R2. Absent → ground on snippets. */
  bodyLoader?: BodyLoader;
  /**
   * Injectable catalog search. `undefined` → derive from Typesense config;
   * `null` → skip the catalog tier entirely (tests, and unconfigured installs).
   */
  searchEditions?: EditionSearcher | null;
}

interface StackItemRef {
  domain: string;
  name: string;
  senderId: string | null;
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

function resolveSearcher(deps: CorpusDeps): EditionSearcher | null {
  // An explicit value (including null) always wins so tests stay hermetic.
  if (deps.searchEditions !== undefined) return deps.searchEditions;
  return isTypesenseConfigured(deps.config) ? createTypesenseEditionSearcher(deps.config) : null;
}

/** Which of these sender ids does the user actually still subscribe to? */
async function liveSubscribedSenderIds(
  prisma: PrismaClient,
  userId: string,
  senderIds: string[],
): Promise<Set<string>> {
  if (senderIds.length === 0) return new Set();
  const subs = await prisma.subscription.findMany({
    where: {
      userId,
      senderId: { in: senderIds },
      status: { not: SubscriptionStatus.UNSUBSCRIBED },
    },
    select: { senderId: true },
  });
  return new Set(subs.map((s) => s.senderId));
}

/** Real in-window editions for the senders the user subscribes to. */
async function libraryEditions(
  deps: CorpusDeps,
  userId: string,
  senderIds: string[],
  domainBySenderId: Map<string, string>,
  windowStart: Date,
): Promise<CorpusEdition[]> {
  if (senderIds.length === 0) return [];
  const end = windowEnd(windowStart);

  // One query per sender so a single prolific newsletter can't crowd the others
  // out of a shared `take`.
  const perSender = await Promise.all(
    senderIds.map((senderId) =>
      deps.prisma.newsletterIssue.findMany({
        // This corpus is read for its **bodies** (`editionContent` below), so a
        // missing readable predicate here is a content leak, not a count one:
        // another reader's personalized edition would be summarized into this
        // reader's Stack review. F-1 in SECURITY-REVIEW.md.
        where: {
          senderId,
          receivedAt: { gte: windowStart, lt: end },
          ...readableEditionWhere(userId),
        },
        include: { sender: true },
        orderBy: { receivedAt: 'desc' },
        take: PER_SENDER_LIMIT,
      }),
    ),
  );

  const rows = perSender.flat();
  return Promise.all(
    rows.map(async (issue) => {
      const content = await editionContent(deps, issue);
      const citation: ReviewCitation = {
        issueId: issue.id,
        subject: issue.subject,
        senderId: issue.senderId,
        senderName: issue.sender.fromName,
        domain: domainBySenderId.get(issue.senderId) ?? issue.sender.domain,
        snippet: truncate(issue.snippet ?? content, SNIPPET_CHARS),
        origin: 'library',
        receivedAt: issue.receivedAt.toISOString(),
        url: issue.sourceUrl ?? undefined,
      };
      return { citation, content };
    }),
  );
}

/** Body text for one edition, falling back to its snippet when R2 is unavailable. */
async function editionContent(deps: CorpusDeps, issue: IssueWithSender): Promise<string> {
  if (!deps.bodyLoader) return truncate(issue.snippet ?? issue.subject, CONTENT_CHARS);
  try {
    const html = await deps.bodyLoader(issue);
    if (!html) return truncate(issue.snippet ?? issue.subject, CONTENT_CHARS);
    return truncate(htmlToText(html), CONTENT_CHARS);
  } catch {
    // A missing or unreadable body must not sink the whole review — the snippet
    // is thinner grounding but still real.
    return truncate(issue.snippet ?? issue.subject, CONTENT_CHARS);
  }
}

/** Public catalog editions for a newsletter the user doesn't subscribe to. */
async function catalogEditions(
  searcher: EditionSearcher,
  items: StackItemRef[],
): Promise<CorpusEdition[]> {
  const perItem = await Promise.all(
    items.map(async (item) => {
      try {
        const hits = await searcher({
          // `q` is the newsletter's own name: we want its recent editions, not a
          // topic match. Ranking within one publication barely matters here.
          query: item.name,
          filterBy: `discoverable:=true && sender_domain:=${item.domain}`,
          limit: PER_CATALOG_LIMIT,
        });
        return hits.map((hit): CorpusEdition => {
          const snippet = truncate(hit.snippet || hit.subject, SNIPPET_CHARS);
          return {
            citation: {
              issueId: hit.issueId,
              subject: hit.subject,
              senderId: hit.senderId,
              senderName: hit.senderName || item.name,
              domain: item.domain,
              snippet,
              origin: 'catalog',
              receivedAt: hit.receivedAtSeconds
                ? new Date(hit.receivedAtSeconds * 1000).toISOString()
                : undefined,
              url: hit.sourceUrl,
            },
            // Snippet-only on purpose: the catalog tier must never republish the
            // full body of a newsletter the reader doesn't subscribe to.
            content: snippet,
          };
        });
      } catch {
        // One unreachable domain shouldn't cost us the rest of the stack.
        return [];
      }
    }),
  );
  return perItem.flat();
}

/**
 * Gather grounding for one stack's window. Library editions come first so that
 * when `MAX_EDITIONS` truncates, what survives is what the reader actually
 * receives.
 */
export async function gatherCorpus(
  deps: CorpusDeps,
  params: { userId: string; items: StackItemRef[]; windowStart: Date },
): Promise<CorpusEdition[]> {
  const { userId, items, windowStart } = params;
  if (items.length === 0) return [];

  const withSender = items.filter((i): i is StackItemRef & { senderId: string } =>
    Boolean(i.senderId),
  );
  const subscribed = await liveSubscribedSenderIds(
    deps.prisma,
    userId,
    withSender.map((i) => i.senderId),
  );

  const domainBySenderId = new Map(withSender.map((i) => [i.senderId, i.domain]));
  const librarySenderIds = withSender
    .filter((i) => subscribed.has(i.senderId))
    .map((i) => i.senderId);
  const fallbackItems = items.filter((i) => !i.senderId || !subscribed.has(i.senderId));

  const searcher = resolveSearcher(deps);
  const [library, catalog] = await Promise.all([
    libraryEditions(deps, userId, librarySenderIds, domainBySenderId, windowStart),
    searcher ? catalogEditions(searcher, fallbackItems) : Promise.resolve([]),
  ]);

  return [...library, ...catalog].slice(0, MAX_EDITIONS);
}
