import { z } from 'zod';

/**
 * Body for POST /subscriptions/materialize — turns a discovery follow into a
 * real inbox subscription and seeds recent issues. The discovery surface holds
 * the catalog metadata, so the client passes it through; the API owns the
 * Prisma sender/subscription writes and the feed fetch.
 */
export const MaterializeSubscriptionBody = z.object({
  newsletterId: z.string().min(1).max(256),
  name: z.string().min(1).max(256),
  domain: z.string().min(1).max(256),
  signupUrl: z.string().url().max(2048).optional(),
  category: z.string().max(128).nullish(),
  costCents: z.number().int().min(0).max(1_000_000).optional(),
  feedUrl: z.string().url().max(2048).optional(),
});
export type MaterializeSubscriptionBody = z.infer<typeof MaterializeSubscriptionBody>;

/**
 * Body for POST /subscriptions/subscribe — the single provisioned subscribe.
 *
 * A union because the five client surfaces know the publication two different
 * ways. Discover, onboarding and the signup hand-off hold catalog metadata
 * (domain + name); the recommendations grid holds only a `senderId` for a sender
 * that already exists. Rather than leave the latter on an unprovisioned path —
 * which is how four of five surfaces ended up never recording `provisionState`,
 * `deliverySource` or an ingest alias — the route resolves the sender to its
 * domain and both shapes converge on `subscribeUserToSource`.
 *
 * `period` rides along with `costCents`: Node has no column for it, but the
 * search service's cost tracker does, and sending one without the other records
 * half a plan.
 */
export const SubscribeBody = z.union([
  z.object({
    senderId: z.string().min(1).max(256),
    costCents: z.number().int().min(0).max(1_000_000).optional(),
    period: z.string().min(1).max(32).optional(),
    // The publication charges money. Sent by the client because only the search
    // catalog knows it, and a first-ever subscribe happens before any
    // `NewsletterSource` row exists to have been backfilled.
    paid: z.boolean().optional(),
  }),
  z.object({
    newsletterId: z.string().min(1).max(256),
    name: z.string().min(1).max(256),
    domain: z.string().min(1).max(256),
    signupUrl: z.string().url().max(2048).optional(),
    category: z.string().max(128).nullish(),
    costCents: z.number().int().min(0).max(1_000_000).optional(),
    period: z.string().min(1).max(32).optional(),
    // The publication charges money. Sent by the client because only the search
    // catalog knows it, and a first-ever subscribe happens before any
    // `NewsletterSource` row exists to have been backfilled.
    paid: z.boolean().optional(),
    feedUrl: z.string().url().max(2048).optional(),
  }),
]);
export type SubscribeBody = z.infer<typeof SubscribeBody>;

export interface MaterializeSubscriptionResponse {
  senderId: string;
  subscriptionId: string;
  issuesSeeded: number;
  /** The feed URL that actually parsed, or null when none of the candidates did. */
  feedUrl: string | null;
}
