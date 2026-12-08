import { z } from 'zod';

/** Create a Stack. Only a title is required; a fresh stack starts empty and
 *  private. Visibility is not writable in this phase — stacks are private
 *  until the sharing phase ships. */
export const CreateStackBody = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullish(),
  coverEmoji: z.string().trim().max(8).nullish(),
});
export type CreateStackBody = z.infer<typeof CreateStackBody>;

/** Patch a stack's editable fields. Every field is optional; an empty body is
 *  a no-op that returns the current stack. `visibility` flips a stack between
 *  private and shareable-by-link (the public browse phase adds PUBLIC). */
export const UpdateStackBody = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).nullish(),
  coverEmoji: z.string().trim().max(8).nullish(),
  visibility: z.enum(['PRIVATE', 'UNLISTED', 'PUBLIC']).optional(),
});
export type UpdateStackBody = z.infer<typeof UpdateStackBody>;

/** Add one newsletter to a stack. Keyed by `domain` (the bridge key); the
 *  display fields are denormalized so a card/public viewer never needs catalog
 *  access. `senderId` is passed when the caller already knows a real
 *  `NewsletterSender` (e.g. a subscribed sender or a recommendation), letting
 *  "Subscribe to all" one-click it instead of materializing. */
export const AddStackItemBody = z.object({
  domain: z.string().trim().min(1).max(256),
  name: z.string().trim().min(1).max(256),
  description: z.string().trim().max(500).nullish(),
  signupUrl: z.string().url().max(2048).nullish(),
  platform: z.string().trim().max(64).nullish(),
  category: z.string().trim().max(128).nullish(),
  senderId: z.string().min(1).max(64).nullish(),
  note: z.string().trim().max(500).nullish(),
  /**
   * Pin one edition rather than the publication.
   *
   * Only the id is accepted — the subject and URL are read off the issue by the
   * service, never taken from the request, so a client cannot write arbitrary
   * text onto a row that claims to be a specific edition. The id is also
   * authorized there (subscription to the sender, and the edition is shared or
   * delivered to you), so this being present is a *request*, not a grant.
   */
  issueId: z.string().min(1).max(64).nullish(),
});
export type AddStackItemBody = z.infer<typeof AddStackItemBody>;

/** Reorder a stack's items. `itemIds` is the full set of the stack's item ids
 *  in the desired order; any id not belonging to the stack is ignored. */
export const ReorderStackItemsBody = z.object({
  itemIds: z.array(z.string().min(1).max(64)).max(500),
});
export type ReorderStackItemsBody = z.infer<typeof ReorderStackItemsBody>;

/** Query for the community Explore grid: optional category filter + page size. */
export const ExploreStacksQuery = z.object({
  category: z.string().trim().max(128).optional(),
  limit: z.coerce.number().int().min(1).max(60).optional(),
});
export type ExploreStacksQuery = z.infer<typeof ExploreStacksQuery>;

/** Pin a stack to the top of Home, or `null` to clear the pin. One body for
 *  both so the client has a single endpoint rather than a POST/DELETE pair
 *  whose DELETE has nothing to name. */
export const SetPinnedStackBody = z.object({
  stackId: z.string().min(1).max(64).nullable(),
});
export type SetPinnedStackBody = z.infer<typeof SetPinnedStackBody>;
