/**
 * Sender + subscription linking for inbound issues. Senders are keyed by
 * fromEmail (the schema's unique key — a domain can host many distinct
 * newsletters, e.g. *@substack.com); domain is kept as a grouping column.
 */

const FREQUENCY_SAMPLE = 5;

/**
 * Classify a sender's cadence from its recent issue dates.
 * Exported for unit tests.
 *
 * @param {Date[]} receivedDates  newest first, length >= 0
 * @returns {string | null}  'daily' | 'weekly' | 'monthly' | 'irregular' | null
 */
export function classifyFrequency(receivedDates) {
  if (receivedDates.length < 3) return null;
  const sorted = [...receivedDates].sort((a, b) => b.getTime() - a.getTime());
  const gapsDays = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    gapsDays.push((sorted[i].getTime() - sorted[i + 1].getTime()) / 86_400_000);
  }
  const mean = gapsDays.reduce((sum, gap) => sum + gap, 0) / gapsDays.length;
  if (mean <= 1.5) return 'daily';
  if (mean <= 9) return 'weekly';
  if (mean <= 45) return 'monthly';
  return 'irregular';
}

/**
 * @param {string} email
 * @returns {string}
 */
function domainOf(email) {
  const at = email.lastIndexOf('@');
  return at === -1 ? email : email.slice(at + 1);
}

/**
 * Upsert the NewsletterSender for one inbound issue and refresh its cadence.
 * First issue creates the sender; repeat issues bump issueCount + lastSeenAt.
 * Sender-only — no per-user subscription is touched. This is the routing path
 * for master-address ingestion (INGEST_MODE=master), where there is no single
 * recipient to subscribe.
 *
 * @param {object} deps
 * @param {import('@prisma/client').PrismaClient} deps.prisma
 * @param {import('./mime-parser.js').ParsedEmail} parsed
 * @returns {Promise<{ id: string }>}
 */
export async function upsertSender({ prisma }, parsed) {
  const sender = await prisma.newsletterSender.upsert({
    where: { fromEmail: parsed.fromEmail },
    update: {
      lastSeenAt: parsed.date,
      issueCount: { increment: 1 },
    },
    create: {
      fromEmail: parsed.fromEmail,
      fromName: parsed.fromName,
      domain: domainOf(parsed.fromEmail),
      lastSeenAt: parsed.date,
      issueCount: 1,
    },
    select: { id: true },
  });

  const recentIssues = await prisma.newsletterIssue.findMany({
    where: { senderId: sender.id },
    orderBy: { receivedAt: 'desc' },
    take: FREQUENCY_SAMPLE,
    select: { receivedAt: true },
  });
  const frequency = classifyFrequency([
    parsed.date,
    ...recentIssues.map((issue) => issue.receivedAt),
  ]);
  if (frequency) {
    await prisma.newsletterSender.update({
      where: { id: sender.id },
      data: { frequency },
    });
  }

  return sender;
}

/**
 * Upsert the NewsletterSender and the user's Subscription for one inbound
 * issue. First issue from a sender activates a subscription; repeat issues
 * only refresh lastIssueAt and the stored List-Unsubscribe values (senders
 * rotate their unsubscribe tokens, so newest wins). This is the routing path
 * for per-user forwarding ingestion (INGEST_MODE=forwarding).
 *
 * @param {object} deps
 * @param {import('@prisma/client').PrismaClient} deps.prisma
 * @param {string} userId
 * @param {import('./mime-parser.js').ParsedEmail} parsed
 * @returns {Promise<{ sender: { id: string }, subscription: { id: string, status: string } }>}
 */
export async function upsertSenderAndSubscription({ prisma }, userId, parsed) {
  const sender = await upsertSender({ prisma }, parsed);

  const unsubFields = {
    listUnsubscribeHttp: parsed.listUnsubscribeHttp,
    listUnsubscribeMailto: parsed.listUnsubscribeMailto,
    listUnsubscribePost: parsed.listUnsubscribePost,
  };

  const subscription = await prisma.subscription.upsert({
    where: { userId_senderId: { userId, senderId: sender.id } },
    update: { lastIssueAt: parsed.date, ...unsubFields },
    create: {
      userId,
      senderId: sender.id,
      status: 'ACTIVE',
      lastIssueAt: parsed.date,
      ...unsubFields,
    },
    select: { id: true, status: true },
  });

  return { sender, subscription };
}
