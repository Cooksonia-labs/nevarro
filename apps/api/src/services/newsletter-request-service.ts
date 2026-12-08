import type { PrismaClient } from '@prisma/client';
import type {
  NewsletterRequestItem,
  SubmitNewsletterRequestBody,
} from '../schemas/newsletter-request.js';

export interface NewsletterRequestDependencies {
  prisma: PrismaClient;
}

export class NewsletterRequestNotFoundError extends Error {
  constructor() {
    super('Newsletter request not found');
    this.name = 'NewsletterRequestNotFoundError';
  }
}

/** Store a user's request for an uncarried newsletter. Returns its id. */
export async function submitNewsletterRequest(
  deps: NewsletterRequestDependencies,
  userId: string,
  input: SubmitNewsletterRequestBody,
): Promise<{ id: string }> {
  const row = await deps.prisma.newsletterRequest.create({
    data: { userId, query: input.query, ...(input.note ? { note: input.note } : {}) },
    select: { id: true },
  });
  return { id: row.id };
}

/** Admin: the onboarding queue — unhandled first, then newest-first. */
export async function listNewsletterRequests(
  deps: NewsletterRequestDependencies,
): Promise<NewsletterRequestItem[]> {
  const rows = await deps.prisma.newsletterRequest.findMany({
    orderBy: [{ handled: 'asc' }, { createdAt: 'desc' }],
    select: {
      id: true,
      query: true,
      note: true,
      handled: true,
      createdAt: true,
      user: { select: { id: true, email: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    query: r.query,
    note: r.note,
    handled: r.handled,
    createdAt: r.createdAt.toISOString(),
    user: { id: r.user.id, email: r.user.email },
  }));
}

/** Admin: flip a request's triage flag. */
export async function setNewsletterRequestHandled(
  deps: NewsletterRequestDependencies,
  id: string,
  handled: boolean,
): Promise<void> {
  try {
    await deps.prisma.newsletterRequest.update({ where: { id }, data: { handled } });
  } catch {
    throw new NewsletterRequestNotFoundError();
  }
}
