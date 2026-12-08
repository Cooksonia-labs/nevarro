/**
 * A per-domain gate on outbound signup traffic.
 *
 * ## Why not BullMQ's own limiter
 *
 * `Worker({ limiter })` throttles the *worker*, not a domain. With one shared
 * bucket, ten readers subscribing to ten different publications queue behind
 * each other for no reason, while ten readers subscribing to the same one still
 * hit it in a burst — exactly backwards. The unit that must be rate-limited is
 * the publisher being contacted.
 *
 * ## Why Redis rather than an in-process map
 *
 * The API and the worker are separate processes and the worker scales
 * horizontally. An in-memory counter would let N replicas each believe they
 * were the only caller, so the real rate would be N times the configured one —
 * a limit that silently loosens as the deployment grows is worse than none,
 * because it looks like a limit.
 *
 * The Redis client is BullMQ's own (`queue.client`), so this adds no
 * dependency and no second connection pool.
 */

/** Anything that can hold a key for a while. Injected so tests need no Redis. */
export interface DomainRateLimiter {
  /**
   * Claim the next slot for `domain`.
   *
   * Returns 0 when the caller may proceed now, or the number of milliseconds to
   * wait before asking again. Never blocks — the caller decides whether to
   * delay the job or drop it, and a worker thread parked in a sleep is a worker
   * thread not doing the other nine domains' work.
   */
  reserve(domain: string): Promise<number>;
}

/**
 * The minimum gap between two requests to the same domain.
 *
 * Ten seconds, chosen against what the ladder actually costs rather than as a
 * round number: rung 3 is ~11s of Chromium, so for the heavy path this is not
 * even the binding constraint. It binds on rung 2, where a burst of cheap POSTs
 * is what a publisher's WAF would notice. It is also well under the interval
 * that would make a real backlog visible to a reader, because the backlog that
 * matters is per-domain and readers do not pile onto one publication at once.
 */
export const DEFAULT_DOMAIN_INTERVAL_MS = 10_000;

/** The narrow slice of ioredis this needs. Keeps the type honest and testable. */
export interface RedisLike {
  set(key: string, value: string, mode: 'PX', ttl: number, nx: 'NX'): Promise<'OK' | null>;
  pttl(key: string): Promise<number>;
}

/**
 * Article hydration gets its **own** namespace, not the signup one.
 *
 * A shared bucket would make the two starve each other for no reason: seeding a
 * subscription can enqueue eight hydration jobs against one publisher, and
 * under one key those would push that publisher's signup attempt — the thing
 * the reader is actually waiting on — behind eighty seconds of article fetches.
 * They are different kinds of traffic to the same host and want different
 * budgets.
 */
export const HYDRATE_RATELIMIT_PREFIX = 'hydrate:ratelimit:';
export const SIGNUP_RATELIMIT_PREFIX = 'signup:ratelimit:';

export function createRedisDomainRateLimiter(
  client: RedisLike | Promise<RedisLike>,
  intervalMs: number = DEFAULT_DOMAIN_INTERVAL_MS,
  keyPrefix: string = SIGNUP_RATELIMIT_PREFIX,
): DomainRateLimiter {
  return {
    async reserve(domain: string): Promise<number> {
      const redis = await client;
      const key = `${keyPrefix}${domain.toLowerCase()}`;

      // SET NX PX is the whole limiter: whoever creates the key owns the next
      // `intervalMs`, and it expires itself. No cleanup, no clock skew between
      // replicas, and a crashed worker releases its slot on the TTL rather than
      // holding the domain hostage — which a stored "lastAttemptAt" row would.
      const claimed = await redis.set(key, '1', 'PX', intervalMs, 'NX');
      if (claimed === 'OK') return 0;

      const ttl = await redis.pttl(key);
      // -2 = the key expired between the SET and the PTTL; -1 = no TTL, which
      // this code never sets. Either way the slot is free, so say so rather
      // than returning a negative delay a caller would pass to setTimeout.
      return ttl > 0 ? ttl : 0;
    },
  };
}

/** Always-open limiter. For tests and for the API process, which never submits. */
export const unlimitedDomainRateLimiter: DomainRateLimiter = {
  reserve: () => Promise.resolve(0),
};
