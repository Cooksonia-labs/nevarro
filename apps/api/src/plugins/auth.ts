import type { PrismaClient, User } from '@prisma/client';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { verifySession, type SessionKeySource, type TokenKind } from '../utils/tokens.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null;
    /** What the accepted token was minted for; null when unauthenticated. */
    authKind: TokenKind | null;
    requireUser(): User;
  }
}

/**
 * True when a token issued at `issuedAt` (whole seconds) predates `watermark`.
 *
 * `iat` is whole seconds, so compare at second granularity: a token issued in
 * the same second as the watermark is treated as revoked, which is the safe
 * direction to round.
 */
export function issuedBefore(issuedAt: number, watermark: Date | null | undefined): boolean {
  return watermark != null && issuedAt * 1000 < Math.ceil(watermark.getTime() / 1000) * 1000;
}

export interface AuthPluginOptions {
  prisma: PrismaClient;
  /** A config carrying the signing keys, or (tests, legacy) a bare HS256 secret. */
  sessionKeys: SessionKeySource;
  cookieName: string;
}

export async function registerAuthPlugin(
  app: FastifyInstance,
  opts: AuthPluginOptions,
): Promise<void> {
  app.decorateRequest('user', null);
  app.decorateRequest('authKind', null);
  app.decorateRequest('requireUser', function requireUser(this: FastifyRequest): User {
    if (!this.user) {
      const err = new Error('Unauthorized') as Error & { statusCode?: number };
      err.statusCode = 401;
      throw err;
    }
    return this.user;
  });

  app.addHook('preHandler', async (request) => {
    const token = extractToken(request, opts.cookieName);
    if (!token) return;

    try {
      const { userId, issuedAt, kind } = await verifySession(token, opts.sessionKeys);
      const user = await opts.prisma.user.findUnique({
        where: { id: userId },
      });
      // Reject tokens minted before the account's revocation watermark, and
      // extension tokens before the extension-only one as well (F-30b).
      const revoked =
        issuedBefore(issuedAt, user?.tokensValidAfter) ||
        (kind === 'extension' && issuedBefore(issuedAt, user?.extensionTokensValidAfter));
      if (user && !revoked) {
        request.user = user;
        request.authKind = kind;
      }
    } catch {
      request.user = null;
      request.authKind = null;
    }
  });
}

function extractToken(request: FastifyRequest, cookieName: string): string | undefined {
  const header = request.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    return header.slice('Bearer '.length).trim() || undefined;
  }
  return request.cookies[cookieName];
}
