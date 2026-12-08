/**
 * Who Ask is talking to.
 *
 * Ask knew nothing about its reader — not their name, not their timezone, not
 * what they subscribe to — so every answer was pitched at a stranger. All of
 * this already exists in the database and none of it was wired up.
 *
 * Deliberately statistical-free and LLM-free: these are facts the reader gave
 * us. The learned, model-distilled layer is separate.
 *
 * Two rules govern what goes in here.
 *
 * **A model provider is a client.** Everything is fetched with an explicit
 * `select` so a column added later cannot ride along by default, and the
 * obvious identifiers are excluded on purpose — email, username, plan,
 * referral code, avatar, and above all `Subscription.ingestAddress`, which the
 * schema says is never serialized to a client.
 *
 * **A date, never the hour.** The model needs today's date to resolve "this
 * week" and to follow the voice rule about relative vs absolute times. It must
 * not be told the hour: being handed the time of day is exactly what let it
 * open with "Good morning".
 */
import { SubscriptionStatus, type PrismaClient } from '@prisma/client';

/** How long a cached profile stays fresh. A new subscription showing up late costs nothing. */
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 5_000;

/** Enough senders to characterise a reader, few enough to stay one prompt line. */
const TOP_SENDERS = 5;

export interface ReaderProfile {
  displayName: string | null;
  timezone: string;
  /** Onboarding topic slugs, e.g. "tech", "finance". */
  interests: string[];
  /** Active subscriptions, excluding synthetic internal senders. */
  subscriptionCount: number;
  /** Up to five sender names, most-recently-delivered first. */
  topSenders: string[];
  /** Today where the reader is, as YYYY-MM-DD. No time component, on purpose. */
  localDate: string;
}

/**
 * Today's date in the reader's zone.
 *
 * `en-CA` because it formats as YYYY-MM-DD. An unknown or malformed timezone
 * makes `Intl` throw, and a bad profile must never break an answer, so fall
 * back to UTC.
 */
export function localDateFor(timezone: string, now: Date): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(now);
  } catch {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }).format(now);
  }
}

/** A reader we know nothing about — the shape a failed load degrades to. */
export function emptyProfile(now: Date = new Date()): ReaderProfile {
  return {
    displayName: null,
    timezone: 'UTC',
    interests: [],
    subscriptionCount: 0,
    topSenders: [],
    localDate: localDateFor('UTC', now),
  };
}

/**
 * Render the profile as prompt lines. Pure — unit-tested.
 *
 * Every line is omitted when its data is missing, so a reader who has filled
 * nothing in contributes nothing rather than a block of nulls.
 */
export function buildReaderProfileLines(p: ReaderProfile): string[] {
  const lines: string[] = [];

  if (p.displayName) lines.push(`They go by ${p.displayName}.`);
  lines.push(`Their timezone is ${p.timezone}; today's date there is ${p.localDate}.`);
  if (p.interests.length > 0) lines.push(`Topics they picked: ${p.interests.join(', ')}.`);

  if (p.subscriptionCount === 0) {
    // The cold-start case, and the one the reported bug lived in. A brand-new
    // account's only content is the seeded welcome issue, so without this the
    // assistant's honest "I couldn't find that" reads as a malfunction rather
    // than as an empty library.
    lines.push(
      'They have not added any newsletters yet, so there is nothing to search. If they ask for something from their library, say plainly that it is empty and point them at Add new.',
    );
  } else {
    const recent =
      p.topSenders.length > 0 ? ` Recent ones include ${p.topSenders.join(', ')}.` : '';
    lines.push(`They subscribe to ${p.subscriptionCount} newsletters.${recent}`);
  }

  lines.push(
    'Use this to pitch your answers. Do not recite it back at them and do not flatter them with it.',
  );
  return lines;
}

/**
 * Load the profile. Two indexed queries plus a count; never throws.
 *
 * `topSenders` is ordered by `lastIssueAt`, not by taste affinity. The affinity
 * path needs a 500-row `UserIssueEvent` scan and a JS tally, which is a lot of
 * machinery to put on the Ask hot path for one line of prompt text —
 * "who delivers to this reader" is the question the prompt actually asks, and
 * an existing indexed column answers it. Swapping in the tally later is a
 * one-function change behind this same interface.
 */
export async function loadReaderProfile(
  prisma: PrismaClient,
  userId: string,
  now: Date = new Date(),
): Promise<ReaderProfile> {
  // Synthetic internal senders (welcome, web clips, imports) are not
  // newsletters the reader chose, and counting them tells a brand-new account
  // it has a library.
  const realSubscription = {
    userId,
    status: { not: SubscriptionStatus.UNSUBSCRIBED },
    sender: { domain: { not: { endsWith: 'flimsi.local' } } },
  };

  const [user, subs, subscriptionCount] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { displayName: true, timezone: true, interests: true },
    }),
    prisma.subscription.findMany({
      where: realSubscription,
      select: { sender: { select: { fromName: true } } },
      orderBy: { lastIssueAt: 'desc' },
      take: TOP_SENDERS,
    }),
    prisma.subscription.count({ where: realSubscription }),
  ]);

  const timezone = user?.timezone ?? 'UTC';
  return {
    displayName: user?.displayName ?? null,
    timezone,
    interests: user?.interests ?? [],
    subscriptionCount,
    topSenders: subs.map((s) => s.sender.fromName).filter((n): n is string => Boolean(n)),
    localDate: localDateFor(timezone, now),
  };
}

interface CacheEntry {
  value: ReaderProfile;
  expires: number;
}

/**
 * Per-user TTL + LRU cache, modelled on `AboutCache` in `newsletter-about.ts`.
 *
 * Not Redis: this is two indexed queries, staleness is invisible, and a Redis
 * dependency on the Ask hot path would buy a cross-process hit rate we do not
 * need. Instantiate it inside the route closure, not at module scope, or test
 * servers share one and bleed into each other.
 */
export class ReaderProfileCache {
  private map = new Map<string, CacheEntry>();

  constructor(
    private ttlMs = CACHE_TTL_MS,
    private max = CACHE_MAX,
    private now: () => number = Date.now,
  ) {}

  get(userId: string): ReaderProfile | undefined {
    const entry = this.map.get(userId);
    if (!entry) return undefined;
    if (entry.expires <= this.now()) {
      this.map.delete(userId);
      return undefined;
    }
    return entry.value;
  }

  set(userId: string, value: ReaderProfile): void {
    this.map.delete(userId); // re-insert so it counts as most-recent
    this.map.set(userId, { value, expires: this.now() + this.ttlMs });
    while (this.map.size > this.max) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  /** Drop a reader's entry so a newly-learned fact lands on the next turn. */
  delete(userId: string): void {
    this.map.delete(userId);
  }
}

/**
 * Cached profile lines for the prompt.
 *
 * Never throws: a profile is an enhancement, and failing to load one must not
 * turn into a 500 on an answer the reader was waiting for.
 */
export async function loadReaderProfileLines(
  prisma: PrismaClient,
  cache: ReaderProfileCache,
  userId: string,
  onError?: (err: unknown) => void,
): Promise<string[]> {
  try {
    const cached = cache.get(userId);
    if (cached) return buildReaderProfileLines(cached);
    const profile = await loadReaderProfile(prisma, userId);
    cache.set(userId, profile);
    return buildReaderProfileLines(profile);
  } catch (err) {
    onError?.(err);
    return [];
  }
}
