import type { UserPlan } from '@prisma/client';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../config.js';
import { effectivePlan } from './effective-plan.js';

/**
 * Fastify preHandler that gates a route behind a minimum plan tier.
 *
 * Usage:
 *   app.get('/stats/heatmap', { preHandler: [requirePlan(opts.config, 'PAID')] }, handler)
 *
 * Gates on the *effective* plan, so an open referral credit window unlocks
 * Paid routes for an otherwise-FREE account.
 *
 * Honours `PLAN_ENFORCEMENT`: while it is off the guard is a no-op and every
 * gated route stays open, so the upgrade UI can ship and be exercised before
 * Stripe is live without locking anyone out of a checkout that 503s.
 *
 * Note the ordering — `requireUser()` runs *before* the flag check, so an
 * unauthenticated request 401s identically whether enforcement is on or off.
 * Auth is not part of what this flag switches.
 */
export function requirePlan(config: Config, required: 'PAID' | 'GROUP') {
  return async function planGuard(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const user = request.requireUser();
    if (!lacksPlan(config, user, required)) return;
    return reply.code(403).send({ error: 'upgrade_required', requiredPlan: required });
  };
}

/**
 * The same test as `requirePlan`, for routes that can only decide once they have
 * parsed the body.
 *
 * `PATCH /stacks/:id` is the case that needs it: renaming your own stack is free,
 * but publishing one is Pro, and both arrive on the same route.
 */
export function lacksPlan(
  config: Config,
  user: { plan: UserPlan; paidUntil: Date | null },
  required: 'PAID' | 'GROUP',
): boolean {
  if (!config.PLAN_ENFORCEMENT) return false;
  const plan = effectivePlan(user);
  return required === 'GROUP' ? plan !== 'GROUP' : plan === 'FREE';
}
