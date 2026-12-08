const CONFIRMATION_DELAY_MS = 48 * 60 * 60 * 1000;

/**
 * Parse a mailto: URI into address + subject. Tolerates encoded characters
 * in both. Returns null when the URI is unusable.
 *
 * @param {string} uri
 * @returns {{ to: string, subject: string } | null}
 */
export function parseMailtoUri(uri) {
  /** @type {URL} */
  let url;
  try {
    url = new URL(uri);
  } catch {
    return null;
  }
  if (url.protocol !== 'mailto:') return null;
  const to = decodeURIComponent(url.pathname).trim();
  if (!to.includes('@')) return null;
  return { to, subject: url.searchParams.get('subject') ?? 'Unsubscribe' };
}

/**
 * Tier 2 — mailto: fallback. Sends a blank unsubscribe email through the
 * existing outbound queue (suppression-checked by the send worker) and
 * schedules a delayed confirmation check: if the sender keeps mailing
 * after 48h, the check escalates to tier 3.
 *
 * Success here means "email sent", never "unsubscribed" — the state is
 * EMAIL_SENT until silence (or an escalation) settles it.
 *
 * @param {object} deps
 * @param {import('@prisma/client').PrismaClient} deps.prisma
 * @param {{ add: Function }} deps.emailSendQueue   BullMQ email.send queue
 * @param {{ add: Function }} deps.unsubCheckQueue  BullMQ unsubscribe.check queue
 * @param {{ info: Function, warn: Function }} deps.logger
 * @param {string} [deps.fromAddress]
 * @param {string} subscriptionId
 * @returns {Promise<import('./rfc8058.js').UnsubResult>}
 */
export async function unsubscribeMailto(deps, subscriptionId) {
  const { prisma, emailSendQueue, unsubCheckQueue, logger } = deps;

  const subscription = await prisma.subscription.findUnique({
    where: { id: subscriptionId },
    select: { id: true, listUnsubscribeMailto: true },
  });
  if (!subscription) return { success: false, tier: 2, error: 'not_found' };
  if (!subscription.listUnsubscribeMailto) {
    return { success: false, tier: 2, error: 'no_mailto' };
  }

  const target = parseMailtoUri(subscription.listUnsubscribeMailto);
  if (!target) return { success: false, tier: 2, error: 'invalid_mailto' };

  const sentAt = new Date();
  await emailSendQueue.add('unsubscribe-email', {
    to: target.to,
    from: deps.fromAddress ?? 'Nevarro <unsub@nevarroapp.com>',
    subject: target.subject,
    html: '<p>Please unsubscribe this address from your mailing list.</p>',
    text: 'Please unsubscribe this address from your mailing list.',
  });

  await prisma.subscription.update({
    where: { id: subscriptionId },
    data: { unsubState: 'EMAIL_SENT', unsubUpdatedAt: sentAt },
  });

  await unsubCheckQueue.add(
    'check-unsub-confirmation',
    { subscriptionId, emailSentAt: sentAt.toISOString() },
    { delay: CONFIRMATION_DELAY_MS },
  );

  logger.info({ subscriptionId, to: target.to, tier: 2 }, 'unsubscribe email sent');
  return { success: true, tier: 2 };
}

/**
 * Delayed confirmation: did issues keep arriving after the tier-2 email?
 * Quiet senders are marked UNSUBSCRIBED; noisy ones need the reader.
 *
 * This ran 48 hours after the unsubscribe email, and it used to escalate a
 * still-noisy sender straight to tier 3 — launching a headless browser against
 * the publisher's site. That was the worse of the two silent escalations,
 * because there is **no request and no reader here**: it fires from a BullMQ
 * sweep two days later, so there was nothing to attach a consent decision to
 * and nobody watching it happen.
 *
 * It cannot be made opt-in, so it no longer escalates. A noisy sender lands at
 * `MANUAL_REQUIRED` and waits to be seen, which is why `unsubState` is now
 * returned by `GET /subscriptions` — otherwise this outcome is invisible and
 * the reader never learns the unsubscribe did not take.
 *
 * @param {object} deps
 * @param {import('@prisma/client').PrismaClient} deps.prisma
 * @param {{ info: Function }} deps.logger
 * @param {{ subscriptionId: string, emailSentAt: string }} data
 */
export async function checkUnsubConfirmation(deps, data) {
  const { prisma, logger } = deps;

  const subscription = await prisma.subscription.findUnique({
    where: { id: data.subscriptionId },
    select: { id: true, unsubState: true, lastIssueAt: true, listUnsubscribeHttp: true },
  });
  if (!subscription || subscription.unsubState !== 'EMAIL_SENT') {
    return { escalated: false, reason: 'state-changed' };
  }

  const sentAt = new Date(data.emailSentAt);
  const stillArriving = subscription.lastIssueAt && subscription.lastIssueAt > sentAt;

  if (!stillArriving) {
    await prisma.subscription.update({
      where: { id: subscription.id },
      data: { unsubState: 'UNSUBSCRIBED', status: 'UNSUBSCRIBED', unsubUpdatedAt: new Date() },
    });
    logger.info({ subscriptionId: subscription.id }, 'tier-2 unsubscribe confirmed by silence');
    return { escalated: false, reason: 'confirmed' };
  }

  await prisma.subscription.update({
    where: { id: subscription.id },
    data: { unsubState: 'MANUAL_REQUIRED', unsubUpdatedAt: new Date() },
  });
  logger.info(
    { subscriptionId: subscription.id, hasHttpLink: Boolean(subscription.listUnsubscribeHttp) },
    'tier-2 unsubscribe not confirmed — needs the reader',
  );
  return { escalated: false, reason: 'manual-required' };
}
