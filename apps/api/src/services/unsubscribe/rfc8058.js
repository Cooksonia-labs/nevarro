import { fetchPublicUrl, NetGuardError } from '../../utils/net-guard.js';

const POST_TIMEOUT_MS = 10_000;

/**
 * @typedef {object} UnsubResult
 * @property {boolean} success
 * @property {1 | 2 | 3} tier
 * @property {number} [statusCode]
 * @property {string} [error]
 */

/**
 * Tier 1 — RFC 8058 one-click unsubscribe. POSTs `List-Unsubscribe=One-Click`
 * to the sender's List-Unsubscribe URL. Any 2xx counts as success (senders
 * return all sorts of bodies). The URL is sender-controlled, so the request
 * goes through the net-guard (public hosts only, redirect hops re-checked).
 *
 * @param {object} deps
 * @param {import('@prisma/client').PrismaClient} deps.prisma
 * @param {{ info: Function, warn: Function }} deps.logger
 * @param {typeof fetch} [deps.fetchImpl]
 * @param {import('node:dns/promises').lookup} [deps.lookup]
 * @param {string} subscriptionId
 * @returns {Promise<UnsubResult>}
 */
export async function unsubscribeRfc8058(deps, subscriptionId) {
  const { prisma, logger } = deps;

  const subscription = await prisma.subscription.findUnique({
    where: { id: subscriptionId },
    select: { id: true, listUnsubscribeHttp: true, listUnsubscribePost: true },
  });
  if (!subscription) return { success: false, tier: 1, error: 'not_found' };
  if (!subscription.listUnsubscribePost || !subscription.listUnsubscribeHttp) {
    return { success: false, tier: 1, error: 'not_supported' };
  }

  /** @type {Response | null} */
  let response = null;
  /** @type {string} */
  let error = '';
  try {
    response = await fetchPublicUrl(subscription.listUnsubscribeHttp, {
      ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}),
      ...(deps.lookup ? { lookup: deps.lookup } : {}),
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'List-Unsubscribe=One-Click',
        signal: AbortSignal.timeout(POST_TIMEOUT_MS),
      },
    });
  } catch (err) {
    error = err instanceof NetGuardError ? `guard:${err.message}` : 'request_failed';
  }

  if (response && response.ok) {
    await prisma.subscription.update({
      where: { id: subscriptionId },
      data: { unsubState: 'UNSUBSCRIBED', status: 'UNSUBSCRIBED', unsubUpdatedAt: new Date() },
    });
    logger.info(
      { subscriptionId, statusCode: response.status, tier: 1 },
      'unsubscribed via RFC 8058',
    );
    return { success: true, tier: 1, statusCode: response.status };
  }

  await prisma.subscription.update({
    where: { id: subscriptionId },
    data: { unsubState: 'PENDING', unsubUpdatedAt: new Date() },
  });
  const failure = error || `http_${response?.status ?? 'unknown'}`;
  logger.warn({ subscriptionId, tier: 1, error: failure }, 'RFC 8058 unsubscribe failed');
  return {
    success: false,
    tier: 1,
    ...(response ? { statusCode: response.status } : {}),
    error: failure,
  };
}
