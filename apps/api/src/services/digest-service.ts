import { notMutedWhere, readableEditionWhere } from './issues-service.js';
import {
  DEFAULT_CADENCE,
  expectedEditionsHaveArrived,
  senderCadence,
} from './digest/arrival-expectation.js';
import {
  ROTATION_POOL,
  localDayNumber,
  rotatingHand,
  stableSeed,
} from './digest/recommendation-rotation.js';
import { buildRecommendations } from './recommendations/hybrid-ranker.js';
import { recommendationReason } from './recommendations/reason.js';
import type { TrendScores } from './recommendations/trends.js';
import {
  type Prisma,
  type PrismaClient,
  SubscriptionStatus,
  UserIssueEventType,
  type UserDigestPreference,
  type User,
} from '@prisma/client';
import { renderDigestEmail, type DigestEmailProps } from '@nevarro/email';
import type {
  DigestPreferenceResponse,
  DigestPreviewResponse,
  UpdateDigestPreferenceBody,
} from '../schemas/digest.js';

export interface DigestDependencies {
  prisma: PrismaClient;
  /**
   * Required, deliberately. This used to be optional with a
   * `http://localhost:5173` default — every caller passes `config.WEB_ORIGIN`,
   * so the default never ran, but it sat here as a silent trap: the next
   * caller to forget it would have emitted localhost links into real digest
   * email, with nothing failing. Making it required moves that from "hope" to
   * a compile error.
   */
  webOrigin: string;
  /**
   * Public origin of this API (`config.API_PUBLIC_URL`), for the `/logo` proxy
   * the digest's publisher chips point at. Required for the same reason
   * `webOrigin` is: a default here would ship `http://localhost:3000` image
   * sources into real mail, and nothing would fail — the chips would just
   * silently fall back to initials for every reader.
   */
  apiOrigin: string;
  /**
   * Current trend scores for the footer recommendations.
   *
   * **Injected, not fetched here.** `fetchTrendScores` talks to the search
   * service, and `RankerDependencies.trends` carries the same prop for the same
   * stated reason: the ranker "stays pure of I/O it doesn't own", and every
   * test stays deterministic without stubbing `fetch`. The sweep fetches once
   * for the whole batch rather than once per reader.
   *
   * Optional, unlike the two origins above — they are required because a
   * default would silently ship `localhost` links into real mail, which is a
   * correctness hazard. Omitting trends only means no trend signal, which
   * `trends.ts` calls the correct default for a caller that has not opted in.
   */
  trends?: TrendScores;
  now?: () => Date;
}

export class InvalidTimezoneError extends Error {
  constructor(public readonly timezone: string) {
    super(`Invalid timezone: ${timezone}`);
    this.name = 'InvalidTimezoneError';
  }
}

function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function offsetMinutes(d: Date, tz: string): number {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(d).reduce<Record<string, string>>((acc, p) => {
    acc[p.type] = p.value;
    return acc;
  }, {});
  // `hour12: false` asks for a 24-hour clock, and ICU is not consistent about
  // what midnight is called on one: Node 20 formats it as **"24"** (h24), Node
  // 24 as "00" (h23). Feeding 24 to `Date.UTC` rolls into the next day, so the
  // offset comes back 1440 minutes wrong and every derived instant lands a day
  // out.
  //
  // Latent until something formatted midnight — every existing caller passes a
  // send-time like 08:00. `startOfLocalDay` is the first, and it failed only on
  // CI, because CI pins Node 20 (`.nvmrc`) and local runs were on 24.
  const hour = Number(parts.hour) % 24;
  const asUtcMs = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    hour,
    Number(parts.minute),
    Number(parts.second),
  );
  return (asUtcMs - d.getTime()) / 60_000;
}

function zonedTimeToUtc(y: number, m: number, d: number, hh: number, mm: number, tz: string): Date {
  const naive = new Date(Date.UTC(y, m - 1, d, hh, mm));
  const off1 = offsetMinutes(naive, tz);
  let utc = new Date(naive.getTime() - off1 * 60_000);
  const off2 = offsetMinutes(utc, tz);
  if (off2 !== off1) {
    utc = new Date(naive.getTime() - off2 * 60_000);
  }
  return utc;
}

function tzCalendar(
  d: Date,
  tz: string,
): { year: number; month: number; day: number; weekday: number } {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
  });
  const parts = fmt.formatToParts(d).reduce<Record<string, string>>((acc, p) => {
    acc[p.type] = p.value;
    return acc;
  }, {});
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday: weekdayMap[parts.weekday!] ?? 0,
  };
}

export function computeNextSendAt(
  prefs: Pick<
    UserDigestPreference,
    'enabled' | 'sendHour' | 'sendMinute' | 'timezone' | 'daysOfWeek'
  >,
  now: Date,
): Date | null {
  if (!prefs.enabled) return null;
  if (prefs.daysOfWeek.length === 0) return null;

  for (let offset = 0; offset < 8; offset++) {
    const probe = new Date(now.getTime() + offset * 24 * 60 * 60 * 1000);
    const cal = tzCalendar(probe, prefs.timezone);
    if (!prefs.daysOfWeek.includes(cal.weekday)) continue;
    const candidate = zonedTimeToUtc(
      cal.year,
      cal.month,
      cal.day,
      prefs.sendHour,
      prefs.sendMinute,
      prefs.timezone,
    );
    if (candidate.getTime() > now.getTime()) return candidate;
  }
  return null;
}

/**
 * The most recent scheduled slot at or before `now`, or null if there isn't one
 * in the last week.
 *
 * The mirror of `computeNextSendAt`, and the thing that decides whether a
 * digest is owed. Walking backwards rather than forwards matters: a worker that
 * was down over a send window should still deliver when it comes back, and a
 * user whose digest fires at 08:00 must not get a second one at 08:05 because
 * the cron ticked again — comparing this slot against `lastSentAt` gives both.
 *
 * Deliberately does not look back further than 8 days: a digest that is a week
 * stale is not worth sending, and catching up on several would spam.
 */
export function mostRecentSendAt(
  prefs: Pick<
    UserDigestPreference,
    'enabled' | 'sendHour' | 'sendMinute' | 'timezone' | 'daysOfWeek'
  >,
  now: Date,
): Date | null {
  if (!prefs.enabled) return null;
  if (prefs.daysOfWeek.length === 0) return null;

  for (let offset = 0; offset < 8; offset++) {
    const probe = new Date(now.getTime() - offset * 24 * 60 * 60 * 1000);
    const cal = tzCalendar(probe, prefs.timezone);
    if (!prefs.daysOfWeek.includes(cal.weekday)) continue;
    const candidate = zonedTimeToUtc(
      cal.year,
      cal.month,
      cal.day,
      prefs.sendHour,
      prefs.sendMinute,
      prefs.timezone,
    );
    if (candidate.getTime() <= now.getTime()) return candidate;
  }
  return null;
}

/**
 * The weekly saved-issues schedule, in the shape the helpers above take.
 *
 * It lives here rather than in `saved-digest-service.ts` because that module
 * imports these helpers, and putting it there would make the two files import
 * each other. Keeping it beside the scheduler also makes the point it exists to
 * make: the weekly email is not a second scheduler, it is this one with a
 * single-day weekday set and its own on/off switch.
 */
export function savedWeeklySchedule(prefs: {
  savedWeeklyEnabled: boolean;
  savedWeeklyDay: number;
  sendHour: number;
  sendMinute: number;
  timezone: string;
}): Pick<UserDigestPreference, 'enabled' | 'sendHour' | 'sendMinute' | 'timezone' | 'daysOfWeek'> {
  return {
    enabled: prefs.savedWeeklyEnabled,
    sendHour: prefs.sendHour,
    sendMinute: prefs.sendMinute,
    timezone: prefs.timezone,
    daysOfWeek: [prefs.savedWeeklyDay],
  };
}

/** Why a digest became due. Carried for the log line, and for the tests. */
export type DigestTrigger = 'scheduled' | 'deadline' | 'arrived';

export interface DueDigest {
  userId: string;
  email: string;
  timezone: string;
  dueAt: Date;
  trigger: DigestTrigger;
  /**
   * Stable identity for this digest, for the worker's deterministic `jobId`.
   *
   * It is **not** `dueAt`. On the `arrived` path `dueAt` is the moment the mail
   * completed, which moves every five-minute tick — so if the enqueue succeeded
   * and the `lastSentAt` advance after it did not, the next sweep would build a
   * different job id and send a second copy. That is the exact crash window the
   * `jobId` comment in `digest-worker.ts` exists to close.
   *
   * Keyed on the reader's local day for `arrived` (one early digest per day) and
   * on the slot instant for the clock-driven paths, which are already stable.
   */
  dedupeKey: number;
}

/**
 * Everyone owed a digest right now.
 *
 * Filtering happens in JS rather than SQL because "due" depends on each user's
 * own timezone and chosen weekdays — there is no index-friendly predicate for
 * "08:00 on Tuesdays in Asia/Tokyo". The candidate set is only users with the
 * digest enabled, which is small, and the query is a single indexed read.
 */
export async function findDueDigests(prisma: PrismaClient, now: Date): Promise<DueDigest[]> {
  const candidates = await prisma.userDigestPreference.findMany({
    where: { enabled: true },
    include: { user: { select: { id: true, email: true, timezone: true } } },
  });

  const due: DueDigest[] = [];
  for (const prefs of candidates) {
    // The clock slot. For FIXED that is the reader's chosen time; for
    // WHEN_READY it is the deadline, which is a backstop rather than a
    // preference and therefore always fires.
    const slot = mostRecentSendAt(scheduleFor(prefs), now);

    if (slot && !alreadySentFor(prefs, slot)) {
      due.push({
        userId: prefs.userId,
        email: prefs.user.email,
        timezone: prefs.timezone,
        dueAt: slot,
        trigger: prefs.dailyMode === 'WHEN_READY' ? 'deadline' : 'scheduled',
        dedupeKey: slot.getTime(),
      });
      continue;
    }

    if (prefs.dailyMode !== 'WHEN_READY') continue;

    // The early path. Note what it does *not* do: it never calls
    // `ensurePreference`. This loop only reads rows that already exist, so no
    // arrangement of it can bring a preference row into being and arm a send —
    // which is exactly how #459 shipped a digest to a reader eighteen minutes
    // after signup, from a row created on *read*.
    const early = await arrivalsReady(prisma, prefs, now);
    if (!early) continue;

    due.push({
      userId: prefs.userId,
      email: prefs.user.email,
      timezone: prefs.timezone,
      dueAt: now,
      trigger: 'arrived',
      dedupeKey: startOfLocalDay(now, prefs.timezone).getTime(),
    });
  }
  return due;
}

/**
 * The schedule a reader's daily digest runs on.
 *
 * `WHEN_READY` swaps the reader's chosen hour for the deadline hour and leaves
 * everything else — including `timezone` and `daysOfWeek` — alone. It returns
 * the same `Pick<>` shape `savedWeeklySchedule` does, and neither function can
 * see the other's fields, which is what keeps the weekly email out of this.
 */
function scheduleFor(
  prefs: Pick<
    UserDigestPreference,
    | 'enabled'
    | 'sendHour'
    | 'sendMinute'
    | 'timezone'
    | 'daysOfWeek'
    | 'dailyMode'
    | 'dailyDeadlineHour'
    | 'dailyDeadlineMinute'
  >,
): Pick<UserDigestPreference, 'enabled' | 'sendHour' | 'sendMinute' | 'timezone' | 'daysOfWeek'> {
  if (prefs.dailyMode !== 'WHEN_READY') {
    return {
      enabled: prefs.enabled,
      sendHour: prefs.sendHour,
      sendMinute: prefs.sendMinute,
      timezone: prefs.timezone,
      daysOfWeek: prefs.daysOfWeek,
    };
  }
  return {
    enabled: prefs.enabled,
    sendHour: prefs.dailyDeadlineHour,
    sendMinute: prefs.dailyDeadlineMinute,
    timezone: prefs.timezone,
    daysOfWeek: prefs.daysOfWeek,
  };
}

/**
 * Has this reader already had the digest that `slot` represents?
 *
 * `FIXED` compares against the slot instant, exactly as it always has — one
 * digest per scheduled slot.
 *
 * `WHEN_READY` compares against the **start of the local day the slot falls in**,
 * because on that mode a digest can be sent at any moment of the day. Comparing
 * against the slot instant sends twice: a reader whose mail arrived at 09:00 gets
 * the early digest, and then the 22:30 deadline is still later than the
 * watermark, so the sweep sends it again. The unit of "already had one" is the
 * reader's day, not the clock time.
 *
 * The 8-day lookback in `mostRecentSendAt` still applies, so a worker that was
 * down overnight resumes on the older slot and compares against *that* day.
 */
function alreadySentFor(
  prefs: Pick<UserDigestPreference, 'lastSentAt' | 'timezone' | 'dailyMode'>,
  slot: Date,
): boolean {
  if (!prefs.lastSentAt) return false;
  const boundary = prefs.dailyMode === 'WHEN_READY' ? startOfLocalDay(slot, prefs.timezone) : slot;
  return prefs.lastSentAt.getTime() >= boundary.getTime();
}

/** Midnight at the start of the reader's current local day, as a UTC instant. */
export function startOfLocalDay(now: Date, timezone: string): Date {
  const cal = tzCalendar(now, timezone);
  return zonedTimeToUtc(cal.year, cal.month, cal.day, 0, 0, timezone);
}

/**
 * Have today's expected editions arrived for this reader?
 *
 * Only ever consulted for `WHEN_READY`, and only ever able to make a digest
 * arrive *earlier* than the deadline the branch above already guarantees.
 */
async function arrivalsReady(
  prisma: PrismaClient,
  prefs: Pick<UserDigestPreference, 'userId' | 'timezone' | 'daysOfWeek' | 'lastSentAt'>,
  now: Date,
): Promise<boolean> {
  const cal = tzCalendar(now, prefs.timezone);
  if (!prefs.daysOfWeek.includes(cal.weekday)) return false;

  // One digest per local day on the early path. `lastSentAt` is stamped at row
  // creation (#459), so a reader who signed up this morning is already past
  // today's boundary and cannot be caught by this.
  const dayStart = startOfLocalDay(now, prefs.timezone);
  if (prefs.lastSentAt && prefs.lastSentAt.getTime() >= dayStart.getTime()) return false;

  const subs = await prisma.subscription.findMany({
    where: { userId: prefs.userId, status: 'ACTIVE' },
    select: { senderId: true },
  });
  if (subs.length === 0) return false;
  const senderIds = subs.map((s) => s.senderId);

  const since = new Date(now.getTime() - DEFAULT_CADENCE.historyDays * 24 * 60 * 60 * 1000);
  const arrivals = await prisma.newsletterIssue.findMany({
    where: {
      senderId: { in: senderIds },
      receivedAt: { gte: since, lte: now },
      ...readableEditionWhere(prefs.userId),
    },
    select: { senderId: true, receivedAt: true },
  });

  const bySender = new Map<string, Date[]>();
  for (const a of arrivals) {
    const list = bySender.get(a.senderId) ?? [];
    list.push(a.receivedAt);
    bySender.set(a.senderId, list);
  }

  const cadences = senderIds.map((id) => senderCadence(id, bySender.get(id) ?? [], now));
  const arrivedToday = arrivals.filter((a) => a.receivedAt.getTime() >= dayStart.getTime()).length;

  return expectedEditionsHaveArrived({ cadences, arrivedToday }, now).ready;
}

function toResponse(prefs: UserDigestPreference, now: Date): DigestPreferenceResponse {
  // `nextSendAt` follows the mode, so the settings form's "Next send" line tells
  // a WHEN_READY reader about the deadline rather than a slot that no longer
  // governs them. It is still only a bound — the digest may arrive earlier.
  const nextSendAt = computeNextSendAt(scheduleFor(prefs), now);
  const savedWeeklyNextSendAt = computeNextSendAt(savedWeeklySchedule(prefs), now);
  return {
    enabled: prefs.enabled,
    sendHour: prefs.sendHour,
    sendMinute: prefs.sendMinute,
    timezone: prefs.timezone,
    daysOfWeek: prefs.daysOfWeek,
    topFiveOnly: prefs.topFiveOnly,
    includeReadingTime: prefs.includeReadingTime,
    includeRecommendations: prefs.includeRecommendations,
    nextSendAt: nextSendAt ? nextSendAt.toISOString() : null,
    savedWeeklyEnabled: prefs.savedWeeklyEnabled,
    savedWeeklyDay: prefs.savedWeeklyDay,
    savedWeeklyNextSendAt: savedWeeklyNextSendAt ? savedWeeklyNextSendAt.toISOString() : null,
    dailyMode: prefs.dailyMode,
    dailyDeadlineHour: prefs.dailyDeadlineHour,
    dailyDeadlineMinute: prefs.dailyDeadlineMinute,
  };
}

async function ensurePreference(
  deps: DigestDependencies,
  user: Pick<User, 'id' | 'timezone'>,
): Promise<UserDigestPreference> {
  const { prisma } = deps;
  const existing = await prisma.userDigestPreference.findUnique({ where: { userId: user.id } });
  if (existing) return existing;
  // Creating the row stamps the watermark to now, so the first daily digest
  // goes out at the next scheduled slot rather than immediately.
  //
  // This is the same failure the saved-weekly branch in `updateDigestPreference`
  // guards against, and the daily digest never got the same treatment: a null
  // `lastSentAt` means "never sent", so `mostRecentSendAt` finds today's
  // already-passed 08:00 slot owed and the next five-minute sweep fires. The row
  // is created on *read*, so merely opening Settings was enough — a real account
  // received a digest 18 minutes after signing up, on a schedule it never chose.
  //
  // Stamping on create, not on signup: the row is lazy, so there is no other
  // moment that reliably exists. Nothing is swallowed by this — a brand-new
  // reader is not owed a digest for a window in which they had no account.
  return prisma.userDigestPreference.create({
    data: {
      userId: user.id,
      timezone: user.timezone || 'UTC',
      lastSentAt: (deps.now ?? (() => new Date()))(),
    },
  });
}

export async function getDigestPreference(
  deps: DigestDependencies,
  user: Pick<User, 'id' | 'timezone'>,
): Promise<DigestPreferenceResponse> {
  const prefs = await ensurePreference(deps, user);
  const now = (deps.now ?? (() => new Date()))();
  return toResponse(prefs, now);
}

export async function updateDigestPreference(
  deps: DigestDependencies,
  user: Pick<User, 'id' | 'timezone'>,
  patch: UpdateDigestPreferenceBody,
): Promise<DigestPreferenceResponse> {
  if (patch.timezone && !isValidTimezone(patch.timezone)) {
    throw new InvalidTimezoneError(patch.timezone);
  }

  const existing = await ensurePreference(deps, user);
  const now = (deps.now ?? (() => new Date()))();
  const data: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v !== undefined) data[k] = v;
  }

  // Switching the weekly saved-issues email on stamps its watermark to now, so
  // the first one goes out on the next scheduled day.
  //
  // Without this the reader gets one within five minutes: `mostRecentSendAt`
  // looks back up to eight days and a null watermark means "never sent", so
  // enabling it on a Monday makes the *previous* Sunday's slot immediately due.
  // The settings page has just told them "Next send: Sunday", so that email is
  // the app contradicting itself — and it arrives before they have saved
  // anything with this feature in mind. Only on the false → true edge, so
  // changing the weekday later doesn't silently swallow a send that is owed.
  if (patch.savedWeeklyEnabled === true && !existing.savedWeeklyEnabled) {
    data.savedWeeklyLastSentAt = now;
  }

  const updated = await deps.prisma.userDigestPreference.update({
    where: { userId: user.id },
    data,
  });
  return toResponse(updated, now);
}

interface PreviewIssue {
  id: string;
  subject: string;
  /**
   * The edition's opening text. Null is a real state — a feed item can arrive
   * with nothing but a title — but it was *hard-coded* null into every daily
   * digest for as long as the email existed, so every row went out as a bare
   * subject line while the weekly saved-issues email carried the same column.
   */
  snippet: string | null;
  readTimeSeconds: number | null;
  senderName: string;
  /** Sending domain, for the publisher's logo in the email. */
  domain: string;
}

async function gatherUnreadIssues(
  prisma: PrismaClient,
  userId: string,
  limit: number,
): Promise<{ issues: PreviewIssue[]; unreadCount: number }> {
  const subs = await prisma.subscription.findMany({
    where: { userId, status: SubscriptionStatus.ACTIVE },
    select: { senderId: true, sender: { select: { fromName: true, domain: true } } },
  });
  if (subs.length === 0) return { issues: [], unreadCount: 0 };
  const senderMap = new Map(subs.map((s) => [s.senderId, s.sender]));
  const senderIds = subs.map((s) => s.senderId);

  const events = await prisma.userIssueEvent.findMany({
    where: { userId },
    select: { issueId: true, eventType: true },
  });
  const hiddenIssueIds = new Set<string>();
  for (const e of events) {
    if (
      e.eventType === UserIssueEventType.READ ||
      e.eventType === UserIssueEventType.ARCHIVED ||
      e.eventType === UserIssueEventType.SNOOZED ||
      e.eventType === UserIssueEventType.UNSUBSCRIBED ||
      e.eventType === UserIssueEventType.OPENED
    ) {
      hiddenIssueIds.add(e.issueId);
    }
  }

  // `readableEditionWhere` is not optional here. Without it this digest — which
  // leaves the system as an email — carries the subject lines of editions
  // delivered to *other* readers' aliases, and inflates `unreadCount` with them.
  // Authorization is otherwise "do you hold a subscription to this sender", and
  // anyone may subscribe to any sender by id. F-1 in SECURITY-REVIEW.md.
  // `notMutedWhere` rides along on the same object so the list and the count can
  // never disagree — `unreadCount` below reuses it, and a digest that says "3
  // unread" over two items is worse than either number alone.
  const issuesWhere: Prisma.NewsletterIssueWhereInput =
    hiddenIssueIds.size > 0
      ? {
          senderId: { in: senderIds },
          id: { notIn: [...hiddenIssueIds] },
          ...readableEditionWhere(userId),
          ...notMutedWhere(),
        }
      : { senderId: { in: senderIds }, ...readableEditionWhere(userId), ...notMutedWhere() };

  const issues = await prisma.newsletterIssue.findMany({
    where: issuesWhere,
    orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
    take: limit,
    select: {
      id: true,
      subject: true,
      snippet: true,
      readTimeSeconds: true,
      senderId: true,
    },
  });

  const unreadCount = await prisma.newsletterIssue.count({ where: issuesWhere });

  return {
    issues: issues.map((i) => ({
      id: i.id,
      subject: i.subject,
      snippet: i.snippet,
      readTimeSeconds: i.readTimeSeconds,
      senderName: senderMap.get(i.senderId)?.fromName ?? '',
      domain: senderMap.get(i.senderId)?.domain ?? '',
    })),
    unreadCount,
  };
}

/**
 * The three newsletters in the digest footer.
 *
 * **This used to be a private popularity query right here, and that was the
 * defect.** It ranked `newsletterSender.findMany({ take: limit * 4 })` with no
 * `orderBy` at all — an arbitrary twelve rows, so the platform's most popular
 * newsletter was typically never even a candidate — scored them by subscriber
 * count, and had no time component, so a reader got the same three names every
 * day forever. It also missed four things the real recommender already does:
 *
 * - **no `%.flimsi.local` filter**, so it could recommend a reader their own
 *   web-clips sender or the synthetic "Nevarro Team" welcome sender;
 * - no DOWN-vote exclusion;
 * - `where: { userId }` with no status filter, so a newsletter the reader
 *   deliberately unsubscribed from counted as "already subscribed" and could
 *   never be recommended again;
 * - no CF, no editorial picks, no trend signal, no engagement affinity.
 *
 * So it asks the ranker that powers Discover and onboarding for a deep pool and
 * deals a different hand out of it each day. No dedupe on the way out:
 * `buildRecommendations` cannot emit a sender twice (its algorithmic loop skips
 * editorial ids, and the popularity backfill excludes everything already in the
 * list), so a defensive pass here would guard a condition that cannot occur.
 *
 * Dismissals are deliberately **not** excluded. `RecommendationDismissal` has
 * no producer anywhere in the repo, so filtering on it would be dead code that
 * reads like a feature.
 */
async function gatherRecommendations(
  deps: DigestDependencies,
  userId: string,
  webOrigin: string,
  now: Date,
  timezone: string,
): Promise<DigestEmailProps['recommendations']> {
  const pool = await buildRecommendations(
    { prisma: deps.prisma, ...(deps.trends ? { trends: deps.trends } : {}) },
    userId,
    { limit: ROTATION_POOL },
  );

  return rotatingHand(pool, {
    seed: stableSeed(userId),
    dayNumber: localDayNumber(now, timezone),
  }).map((rec) => ({
    senderId: rec.senderId,
    senderName: rec.sender.fromName,
    reason: recommendationReason(rec),
    // Discover, not the publisher's own site: the reader's next step is
    // deciding whether to subscribe, and that decision lives in the app.
    //
    // The same URL for all three, because there is no per-sender surface to
    // deep-link to. `/newsletter/:slug` is catalog-backed and a recommended
    // sender need not be in the static catalog; `/creator/:id` is a person in
    // the search entity graph, not a `NewsletterSender`; and `HomeShell` reads
    // only `space` from the query string, so `&q=<name>` would land nowhere.
    // Giving Discover a query param is the follow-up that would fix this.
    url: `${webOrigin}/home?space=discover`,
  }));
}

function formatDigestDate(now: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(now);
}

export async function buildDigestProps(
  deps: DigestDependencies,
  user: Pick<User, 'id' | 'email' | 'timezone'>,
): Promise<DigestEmailProps> {
  const prefs = await ensurePreference(deps, user);
  const now = (deps.now ?? (() => new Date()))();
  const webOrigin = deps.webOrigin;

  const issueLimit = prefs.topFiveOnly ? 5 : 50;
  const [{ issues, unreadCount }, recs] = await Promise.all([
    gatherUnreadIssues(deps.prisma, user.id, issueLimit),
    prefs.includeRecommendations
      ? gatherRecommendations(deps, user.id, webOrigin, now, prefs.timezone)
      : Promise.resolve([]),
  ]);

  return {
    recipientEmail: user.email,
    digestDate: formatDigestDate(now, prefs.timezone),
    issues: issues.map((i) => ({
      id: i.id,
      subject: i.subject,
      senderName: i.senderName,
      domain: i.domain,
      // Passed through unmodified, exactly as `saved-digest-service.ts` does.
      // It is already capped where it is written (200 chars for inbound mail,
      // 280 for clips and hydrated articles); clamping it only here would make
      // the daily and weekly emails render the same edition differently.
      snippet: i.snippet,
      readTimeSeconds: i.readTimeSeconds,
      // The reader, not the inbox — matching `saved-digest-service.ts`, the
      // service worker and every in-app open. `/inbox?issueId=` was never read
      // by anything on the web side.
      url: `${webOrigin}/issue/${i.id}`,
    })),
    unreadCount,
    topFiveOnly: prefs.topFiveOnly,
    includeReadingTime: prefs.includeReadingTime,
    includeRecommendations: prefs.includeRecommendations,
    recommendations: recs,
    apiOrigin: deps.apiOrigin,
    inboxUrl: `${webOrigin}/home`,
    unsubscribeUrl: `${webOrigin}/settings/digest`,
  };
}

export async function buildDigestPreview(
  deps: DigestDependencies,
  user: Pick<User, 'id' | 'email' | 'timezone'>,
): Promise<DigestPreviewResponse> {
  const props = await buildDigestProps(deps, user);
  const { html, text } = await renderDigestEmail(props);
  return {
    html,
    text,
    props: {
      digestDate: props.digestDate,
      unreadCount: props.unreadCount,
      issueCount: props.issues.length,
      recommendationCount: props.recommendations.length,
    },
  };
}
