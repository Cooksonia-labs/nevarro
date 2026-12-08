import type { PrismaClient } from '@prisma/client';
import type {
  FeedbackCategory,
  FeedbackItem,
  FeedbackStatus,
  SubmitFeedbackBody,
  UpdateFeedbackBody,
} from '../schemas/feedback.js';

export interface FeedbackDependencies {
  prisma: PrismaClient;
}

export class FeedbackNotFoundError extends Error {
  constructor() {
    super('Feedback not found');
    this.name = 'FeedbackNotFoundError';
  }
}

/**
 * Store a user's product-feedback submission.
 *
 * Returns `createdAt` alongside the id so the caller can forward the
 * submission to the private feedback inbox without a second read.
 */
export async function submitFeedback(
  deps: FeedbackDependencies,
  userId: string,
  input: SubmitFeedbackBody,
): Promise<{ id: string; createdAt: string }> {
  const row = await deps.prisma.productFeedback.create({
    data: { userId, category: input.category, message: input.message },
    select: { id: true, createdAt: true },
  });
  return { id: row.id, createdAt: row.createdAt.toISOString() };
}

/** Admin: all submissions, unhandled first, then newest-first. */
export async function listFeedback(deps: FeedbackDependencies): Promise<FeedbackItem[]> {
  const rows = await deps.prisma.productFeedback.findMany({
    orderBy: [{ handled: 'asc' }, { createdAt: 'desc' }],
    select: {
      id: true,
      category: true,
      message: true,
      handled: true,
      status: true,
      reply: true,
      repliedAt: true,
      createdAt: true,
      user: { select: { id: true, email: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    category: r.category as FeedbackCategory,
    message: r.message,
    handled: r.handled,
    status: r.status as FeedbackStatus,
    reply: r.reply,
    repliedAt: r.repliedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
    user: { id: r.user.id, email: r.user.email },
  }));
}

/**
 * Admin: update triage flag, user-visible status, and/or the reply. Only the
 * keys present in `input` are written, so the admin list can touch one without
 * clobbering the others. Setting a non-empty reply stamps `repliedAt`; clearing
 * it (`null` or empty) retracts the reply and the stamp together.
 */
export async function updateFeedback(
  deps: FeedbackDependencies,
  id: string,
  input: UpdateFeedbackBody,
): Promise<void> {
  const data: {
    handled?: boolean;
    status?: FeedbackStatus;
    reply?: string | null;
    repliedAt?: Date | null;
  } = {};
  if (input.handled !== undefined) data.handled = input.handled;
  if (input.status !== undefined) data.status = input.status;
  if (input.reply !== undefined) {
    const reply = input.reply?.trim() ? input.reply : null;
    data.reply = reply;
    data.repliedAt = reply ? new Date() : null;
  }

  try {
    await deps.prisma.productFeedback.update({ where: { id }, data });
  } catch {
    throw new FeedbackNotFoundError();
  }
}
