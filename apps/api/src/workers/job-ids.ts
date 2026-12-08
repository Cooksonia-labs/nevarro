/**
 * Job id helpers. **No imports** — deliberately.
 *
 * `queues.ts` imports bullmq; the API process has no business loading a queue
 * library (and transitively ioredis) at boot in order to format a string.
 * `queues.ts` re-exports from here so there is still one definition.
 */

/**
 * The subscribe queue's idempotency key — a reader subscribing to a publication
 * twice is one intent.
 *
 * **Hyphens, not colons.** BullMQ rejects a custom job id containing ':' unless
 * it splits into exactly three parts (that shape is reserved for repeatable
 * jobs). `insight:<issueId>` threw on every enqueue once already and made a
 * whole feature silently do nothing.
 */
export function subscribeJobId(userId: string, sourceId: string): string {
  return `sub-${userId}-${sourceId}`;
}

/**
 * Idempotency key for article hydration — one edition is one fetch, however
 * many times it gets enqueued (subscribe-time seed, feed refresh, backfill).
 *
 * Hyphens, for the reason above.
 */
export function issueHydrateJobId(issueId: string): string {
  return `hydrate-${issueId}`;
}
