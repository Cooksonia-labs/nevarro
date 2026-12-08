import { z } from 'zod';

/**
 * Query for `GET /admin/inbound`.
 *
 * `outcome` names the states an operator actually asks about:
 *   - `rejected`     — arrived, could not be parsed, permanently lost
 *   - `spoof`        — arrived, failed sender authentication, stored not ingested
 *   - `pending`      — stored but not yet processed (a stuck queue looks like this)
 *   - `processed`    — made it through ingestion
 *   - `unclassified` — scored 30–49: kept, but no edition was ever created
 *   - `discard`      — scored below 30: kept for the retention window only
 *
 * The last two were reachable only by paging through `processed` and reading
 * `classification` on each row, which is the same as not being reachable. They
 * are the pipeline's *quietest* loss: `processedAt` is set and the classifier
 * logged a decision, so from every other angle the message was handled — but no
 * `NewsletterIssue` row exists, which also means `orphanedEditions` cannot see
 * it. It scans issues, and there is no issue.
 */
export const InboundQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  provider: z.enum(['postmark', 'mailgun', 'ses', 'cloudflare']).optional(),
  outcome: z
    .enum(['rejected', 'spoof', 'pending', 'processed', 'unclassified', 'discard'])
    .optional(),
});

export type InboundQueryInput = z.infer<typeof InboundQuery>;
