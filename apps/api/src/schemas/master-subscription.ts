import { z } from 'zod';

/**
 * Admin/internal: register a NewsletterSender that Nevarro now carries via the
 * master ingest address, and record which sentinel name the master account
 * subscribed with. Sentinel fields fall back to the configured global sentinel
 * when omitted (resolved in the route, which has config).
 */
export const RegisterMasterSenderBody = z.object({
  fromEmail: z.string().email(),
  fromName: z.string().trim().min(1),
  domain: z.string().trim().min(1).optional(),
  sentinelFirstName: z.string().trim().min(1).optional(),
  sentinelLastName: z.string().trim().min(1).optional(),
});
export type RegisterMasterSenderBody = z.infer<typeof RegisterMasterSenderBody>;

/** One row in the admin list of master-subscribed senders. */
export interface MasterSenderItem {
  senderId: string;
  fromEmail: string;
  fromName: string;
  sentinelFirstName: string;
  sentinelLastName: string | null;
  status: string;
  subscribedAt: string;
}
