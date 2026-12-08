/**
 * The weekly "what you saved" email.
 *
 * Saving an edition is the one reading action with no follow-up anywhere in the
 * product: it drops the issue into Library and nothing ever brings it back up.
 * This is that nudge — once a week, the editions you set aside in the last seven
 * days, so a save means "later" rather than "never".
 *
 * Deliberately a **different email from the daily digest**, not a mode of it.
 * The daily digest answers "what arrived"; this answers "what did you promise
 * yourself you'd read". Folding them together would mean one send whose contents
 * change meaning depending on a checkbox, and a reader who wants only one of the
 * two could not have it.
 *
 * The schedule reuses the daily digest's clock (`sendHour`/`sendMinute`/
 * `timezone` on the same preference row) and its scheduling helpers — see
 * `digest-service.ts`. `mostRecentSendAt` takes the weekday set structurally, so
 * a weekly send is just that helper with a single-day array; there is no second
 * timezone implementation here and there must never be one.
 */

import { type PrismaClient, type User } from '@prisma/client';
import { renderSavedDigestEmail, type SavedDigestEmailProps } from '@nevarro/email';
import type { SavedDigestPreviewResponse } from '../schemas/digest.js';
import { readableEditionWhere } from './issues-service.js';
import { listSavedIssueRefs } from './saved-issues.js';
import {
  mostRecentSendAt,
  savedWeeklySchedule,
  type DigestDependencies,
} from './digest-service.js';

/** How far back one weekly email looks. */
export const SAVED_WINDOW_DAYS = 7;

/** A reader owed a saved-issues email, with the slot that made it due. */
export interface DueSavedDigest {
  userId: string;
  email: string;
  timezone: string;
  dueAt: Date;
}

/**
 * Everyone owed a saved-issues email right now.
 *
 * Mirrors `findDueDigests`: candidates come out of one indexed read and "due" is
 * decided in JS, because whether 08:00 on Sunday has passed depends on each
 * reader's own timezone and there is no index-friendly predicate for that.
 */
export async function findDueSavedDigests(
  prisma: PrismaClient,
  now: Date,
): Promise<DueSavedDigest[]> {
  const candidates = await prisma.userDigestPreference.findMany({
    where: { savedWeeklyEnabled: true },
    include: { user: { select: { id: true, email: true, timezone: true } } },
  });

  const due: DueSavedDigest[] = [];
  for (const prefs of candidates) {
    const slot = mostRecentSendAt(savedWeeklySchedule(prefs), now);
    if (!slot) continue;
    // Never sent, or last sent before this slot opened.
    if (prefs.savedWeeklyLastSentAt && prefs.savedWeeklyLastSentAt.getTime() >= slot.getTime()) {
      continue;
    }
    due.push({
      userId: prefs.userId,
      email: prefs.user.email,
      timezone: prefs.timezone,
      dueAt: slot,
    });
  }
  return due;
}

interface SavedIssueRow {
  id: string;
  subject: string;
  senderName: string;
  /** Sending domain, for the publisher's logo in the email. */
  domain: string;
  snippet: string | null;
  readTimeSeconds: number | null;
}

/**
 * The editions this reader saved inside the window, newest save first.
 *
 * The ordering, the dedupe and the archive-cancellation rule now live in
 * `saved-issues.ts`, because the Recently saved rail on Home needs exactly the
 * same answer and two copies of "a later archive cancels the save" would drift.
 * This function is now just the email's field selection over those refs.
 */
async function gatherSavedIssues(
  prisma: PrismaClient,
  userId: string,
  windowStart: Date,
  now: Date,
): Promise<SavedIssueRow[]> {
  const refs = await listSavedIssueRefs(prisma, userId, { since: windowStart, until: now });
  if (refs.length === 0) return [];

  const issues = await prisma.newsletterIssue.findMany({
    where: { id: { in: refs.map((r) => r.issueId) }, ...readableEditionWhere(userId) },
    select: {
      id: true,
      subject: true,
      snippet: true,
      readTimeSeconds: true,
      senderId: true,
      sender: { select: { fromName: true, domain: true } },
    },
  });

  /**
   * Only senders the reader still subscribes to.
   *
   * Saving does not pin access: `getIssueBody` requires a **live** subscription
   * and throws `IssueNotFoundError` otherwise, so an edition saved and then
   * unsubscribed from is a 404. Without this the weekly email cheerfully lists
   * it and links to a dead page — the reader's own mail, but not reachable, and
   * a broken link in a scheduled send is worse than an omission.
   *
   * `readableEditionWhere` above is belt-and-braces rather than a fix: every
   * write of `deliveredToUserId` is at row creation and none updates it, so an
   * edition readable when it was saved stays readable. It carries the predicate
   * because the rule is that every query returning an edition does, not because
   * this one was leaking.
   */
  const subscribedSenderIds = new Set(
    (
      await prisma.subscription.findMany({
        where: { userId, senderId: { in: [...new Set(issues.map((i) => i.senderId))] } },
        select: { senderId: true },
      })
    ).map((s) => s.senderId),
  );

  const byId = new Map(
    issues.filter((i) => subscribedSenderIds.has(i.senderId)).map((i) => [i.id, i]),
  );

  // Driven off `refs`, not off the issue rows, so the email keeps newest-save
  // ordering rather than falling back to whatever order Prisma returns.
  const rows: SavedIssueRow[] = [];
  for (const ref of refs) {
    const issue = byId.get(ref.issueId);
    if (!issue) continue;
    rows.push({
      id: issue.id,
      subject: issue.subject,
      senderName: issue.sender.fromName,
      domain: issue.sender.domain,
      snippet: issue.snippet,
      readTimeSeconds: issue.readTimeSeconds,
    });
  }
  return rows;
}

function formatWindow(start: Date, end: Date, tz: string): string {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, month: 'short', day: 'numeric' });
  return `${fmt.format(start)} – ${fmt.format(end)}`;
}

export async function buildSavedDigestProps(
  deps: DigestDependencies,
  user: Pick<User, 'id' | 'email' | 'timezone'>,
): Promise<SavedDigestEmailProps> {
  const now = (deps.now ?? (() => new Date()))();
  const windowStart = new Date(now.getTime() - SAVED_WINDOW_DAYS * 24 * 60 * 60 * 1000);
  const prefs = await deps.prisma.userDigestPreference.findUnique({ where: { userId: user.id } });
  const timezone = prefs?.timezone || user.timezone || 'UTC';

  const saved = await gatherSavedIssues(deps.prisma, user.id, windowStart, now);
  const totalReadSeconds = saved.reduce((sum, i) => sum + (i.readTimeSeconds ?? 0), 0);

  return {
    recipientEmail: user.email,
    windowLabel: formatWindow(windowStart, now, timezone),
    issues: saved.map((i) => ({
      id: i.id,
      subject: i.subject,
      senderName: i.senderName,
      domain: i.domain,
      snippet: i.snippet,
      readTimeSeconds: i.readTimeSeconds,
      url: `${deps.webOrigin}/issue/${i.id}`,
    })),
    totalReadSeconds,
    apiOrigin: deps.apiOrigin,
    libraryUrl: `${deps.webOrigin}/home?space=library`,
    unsubscribeUrl: `${deps.webOrigin}/settings/digest`,
  };
}

export async function buildSavedDigestPreview(
  deps: DigestDependencies,
  user: Pick<User, 'id' | 'email' | 'timezone'>,
): Promise<SavedDigestPreviewResponse> {
  const props = await buildSavedDigestProps(deps, user);
  const { html, text } = await renderSavedDigestEmail(props);
  return {
    html,
    text,
    props: {
      windowLabel: props.windowLabel,
      issueCount: props.issues.length,
      totalReadSeconds: props.totalReadSeconds,
    },
  };
}
