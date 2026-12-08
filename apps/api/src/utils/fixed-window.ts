/**
 * Per-key fixed-window rate limiting — a direct port of the Python service's
 * `app/ratelimit.py`, so the two runtimes behave the same way.
 *
 * In-memory on purpose. `@fastify/rate-limit` isn't a dependency here and adding
 * it would be a poor trade: with its default in-memory store it buys nothing
 * over this, and with a Redis store it introduces a connection `server.ts`
 * deliberately never opens under `NODE_ENV=test` — which would force a store
 * stub into `createTestServer` for every existing route test.
 *
 * This is a **burst** control, and it is not the whole story. It resets on
 * deploy and doesn't span replicas, so anything that needs a durable ceiling
 * (cost, abuse over hours) pairs it with a per-user daily count in Postgres —
 * the pattern `ASK_DAILY_MESSAGE_LIMIT` already uses. The two defend different
 * things: the window stops hammering, the count stops slow-drip abuse.
 */

/**
 * Hard ceiling on tracked keys, per limiter.
 *
 * Expiry alone does not bound this map. A spray of *distinct* keys inside one
 * window has nothing old enough to collect, and `request.ip` is as varied as
 * the caller's address range — an IPv6 allocation supplies more distinct keys
 * than we could ever hold. So there is a cap, and going over it evicts.
 */
export const MAX_TRACKED_KEYS = 10_000;

/**
 * Hard ceiling on remembered *over-limit* keys, per limiter (F-29).
 *
 * Eviction from the main map resets a key's window, and the key most worth
 * forgetting from an attacker's point of view is the one being refused — the
 * `email:` key standing between a credential list and one named account. So a
 * key that reaches its limit is also recorded here, and eviction from the main
 * map cannot hand its budget back.
 *
 * This map is bounded separately and is far harder to flush: a key only enters
 * it after `limit` counted calls, so displacing one entry costs an attacker a
 * full budget rather than a single request, and entries leave as soon as their
 * window ends.
 */
export const MAX_SATURATED_KEYS = 10_000;

/**
 * Floor on how often the expiry sweep may run. The sweep is O(tracked keys);
 * running it on every call past a size threshold (what this used to do) turned
 * a key spray into a CPU amplifier — measured at ~1.75ms of blocking work per
 * request at 20k keys, climbing linearly from there, on the hook that runs
 * ahead of every route. Amortising it over a second makes it free.
 */
const SWEEP_INTERVAL_MS = 1_000;

export interface FixedWindowLimiter {
  /** True when the call is allowed (and counted); false when over the limit. */
  allow(key: string, now?: number): boolean;
  /** Forget all windows (tests). */
  reset(): void;
  /** Keys currently tracked. Never exceeds `MAX_TRACKED_KEYS`. */
  size(): number;
  /** Over-limit keys remembered past eviction. Never exceeds `MAX_SATURATED_KEYS`. */
  saturatedSize(): number;
}

/**
 * Allow at most `limit` calls per `windowSeconds` for each key.
 *
 * `now` is injectable in milliseconds so tests can advance time without waiting;
 * it defaults to a monotonic clock, which — unlike `Date.now()` — can't be
 * dragged backwards by an NTP correction into handing out a free window.
 */
export function createFixedWindowLimiter(limit: number, windowSeconds: number): FixedWindowLimiter {
  const windowMs = windowSeconds * 1000;
  const windows = new Map<string, { start: number; count: number }>();
  // key -> start of the window in which it reached `limit`. Insertion order is
  // saturation order, so the front is the entry closest to expiring anyway.
  const saturated = new Map<string, number>();
  let lastSweep = 0;

  /**
   * Keep `windows` bounded. Two mechanisms, because one is not enough:
   * expiry reclaims the honest case (a stable client set whose windows roll
   * over), eviction reclaims the hostile one (fresh keys, nothing to expire).
   *
   * Map iteration order is insertion order, and `allow` re-inserts on every
   * touch, so the front of the map is the least recently used key — evicting
   * there spares the callers we are actually counting.
   */
  const prune = (t: number): void => {
    const overdue = t - lastSweep >= SWEEP_INTERVAL_MS;
    if (windows.size <= MAX_TRACKED_KEYS && !overdue) return;

    if (overdue) {
      lastSweep = t;
      // Deleting in place, rather than building a replacement map: the old
      // sweep allocated a full second copy on every call it ran on, which is
      // most of what made it expensive.
      for (const [k, v] of windows) {
        if (t - v.start >= windowMs) windows.delete(k);
      }
      for (const [k, start] of saturated) {
        if (t - start >= windowMs) saturated.delete(k);
      }
    }

    while (windows.size > MAX_TRACKED_KEYS) {
      const lru = windows.keys().next().value;
      if (lru === undefined) break;
      windows.delete(lru);
    }

    while (saturated.size > MAX_SATURATED_KEYS) {
      const oldest = saturated.keys().next().value;
      if (oldest === undefined) break;
      saturated.delete(oldest);
    }
  };

  return {
    allow(key: string, now?: number): boolean {
      const t = now ?? performance.now();
      const existing = windows.get(key);
      // Evicted from the main map while over the limit: the refusal stands
      // until its own window ends (F-29).
      const saturatedStart = existing ? undefined : saturated.get(key);
      let start = existing?.start ?? saturatedStart ?? t;
      let count = existing?.count ?? (saturatedStart !== undefined ? limit : 0);

      if (t - start >= windowMs) {
        start = t;
        count = 0;
        saturated.delete(key);
      }

      const allowed = count < limit;
      // Over the limit the count stops climbing but the window start is kept,
      // so hammering the door doesn't push the reset further out.
      if (allowed) count += 1;
      if (count >= limit && !saturated.has(key)) saturated.set(key, start);

      // Delete-then-set moves the key to the tail, making map order LRU.
      if (existing) windows.delete(key);
      windows.set(key, { start, count });

      prune(t);
      return allowed;
    },

    reset(): void {
      windows.clear();
      saturated.clear();
      lastSweep = 0;
    },

    size(): number {
      return windows.size;
    },

    saturatedSize(): number {
      return saturated.size;
    },
  };
}

/** Midnight UTC today — the boundary the durable daily counters use. */
export function startOfUtcDay(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
