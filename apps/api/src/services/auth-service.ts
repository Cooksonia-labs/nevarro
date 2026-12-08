import { Prisma, type PrismaClient, type User } from '@prisma/client';
import type { Config } from '../config.js';
import { burnPasswordVerification, hashPassword, verifyPassword } from '../utils/password.js';
import { signSession } from '../utils/tokens.js';
import { isValidTimezone } from '../utils/timezone.js';
import { buildAccountCreate, mintInboundAddress } from './accounts/account-service.js';
import { recordSignupAttribution } from './signup-attribution.js';

export class AuthError extends Error {
  constructor(
    public readonly code: 'EMAIL_TAKEN' | 'INVALID_CREDENTIALS' | 'USERNAME_TAKEN' | 'INTERNAL',
    message: string,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

export interface AuthDependencies {
  prisma: PrismaClient;
  config: Config;
}

export interface AuthResult {
  user: User;
  token: string;
}

// Languages the product ships copy for (the marketing site's EN/FR toggle).
const SUPPORTED_LOCALES = new Set(['en', 'fr']);

export async function registerUser(
  deps: AuthDependencies,
  input: {
    email: string;
    password: string;
    timezone?: string | undefined;
    locale?: string | undefined;
    // Where this visit started. Written to `signup_attribution` after the user
    // exists. See `services/signup-attribution.ts` for why it is a table rather
    // than columns on `users`, and why every value is re-checked here.
    landingPath?: string | undefined;
    referrerHost?: string | undefined;
    metadata?: Record<string, string> | undefined;
  },
): Promise<AuthResult> {
  const { prisma, config } = deps;
  const email = input.email.trim();
  const passwordHash = await hashPassword(input.password);
  const inboundAddress = await mintInboundAddress(prisma, config.INBOUND_DOMAIN);
  // Persist the browser-detected zone when valid; otherwise let the column
  // default (UTC) stand rather than storing a junk value.
  const timezone = input.timezone && isValidTimezone(input.timezone) ? input.timezone : undefined;
  // Same rule for the marketing-site language: unknown values fall back to
  // the column default ("en") instead of failing the signup.
  const locale = input.locale && SUPPORTED_LOCALES.has(input.locale) ? input.locale : undefined;

  let user: User;
  try {
    user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        account: buildAccountCreate(inboundAddress),
        ...(timezone ? { timezone } : {}),
        ...(locale ? { locale } : {}),
      },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AuthError('EMAIL_TAKEN', 'An account with that email exists');
    }
    throw err;
  }

  // Attribution, after the user exists so the FK has something to point at.
  // Never throws — see `recordSignupAttribution`.
  await recordSignupAttribution(prisma, user.id, input);

  const token = await signSession(user.id, config, config.JWT_EXPIRES_IN);
  return { user, token };
}

/**
 * Claim or change a user's unique handle. The caller validates format and
 * reserved words; this normalizes to lowercase and persists, translating the
 * unique-constraint violation into a typed USERNAME_TAKEN error for the route.
 */
export async function setUsername(
  deps: AuthDependencies,
  userId: string,
  username: string,
): Promise<User> {
  const { prisma } = deps;
  try {
    return await prisma.user.update({
      where: { id: userId },
      data: { username: username.trim().toLowerCase() },
    });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new AuthError('USERNAME_TAKEN', 'That username is taken');
    }
    throw err;
  }
}

// "Remember me" issues a long-lived token; otherwise the token follows the
// configured default and the cookie is dropped when the browser closes.
const REMEMBER_ME_EXPIRES_IN = '30d';

export async function loginUser(
  deps: AuthDependencies,
  input: { email: string; password: string; rememberMe?: boolean },
): Promise<AuthResult> {
  const { prisma, config } = deps;
  const user = await prisma.user.findUnique({
    where: { email: input.email.trim() },
  });
  // Both early-outs below pay the same argon2 cost as a real verification.
  // Without it the 401 was uniform but the *timing* was not, which enumerates
  // accounts and — via the second branch — identifies which ones are OAuth-only.
  if (!user) {
    await burnPasswordVerification(input.password);
    throw new AuthError('INVALID_CREDENTIALS', 'Invalid email or password');
  }
  if (!user.passwordHash) {
    // Google-only account (no password set) — password login is not possible.
    await burnPasswordVerification(input.password);
    throw new AuthError('INVALID_CREDENTIALS', 'Invalid email or password');
  }
  const ok = await verifyPassword(input.password, user.passwordHash);
  if (!ok) {
    throw new AuthError('INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const expiresIn = input.rememberMe ? REMEMBER_ME_EXPIRES_IN : config.JWT_EXPIRES_IN;
  const token = await signSession(user.id, config, expiresIn);
  return { user, token };
}

export async function findOrCreateGoogleUser(
  deps: AuthDependencies,
  input: { googleId: string; email: string; emailVerified: boolean },
): Promise<AuthResult> {
  const { prisma, config } = deps;
  const email = input.email.trim();

  let user = await prisma.user.findUnique({ where: { googleId: input.googleId } });

  if (!user) {
    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      // Link Google to an existing account only when Google vouches for the
      // address. Google-verified emails are safe to auto-link; unverified are not.
      if (!input.emailVerified) {
        throw new AuthError(
          'INVALID_CREDENTIALS',
          'An account with that email exists. Log in with your password first.',
        );
      }
      user = await prisma.user.update({
        where: { id: existing.id },
        data: { googleId: input.googleId },
      });
    } else {
      const inboundAddress = await mintInboundAddress(prisma, config.INBOUND_DOMAIN);
      user = await prisma.user.create({
        data: {
          email,
          googleId: input.googleId,
          account: buildAccountCreate(inboundAddress),
        },
      });
    }
  }

  const token = await signSession(user.id, config, config.JWT_EXPIRES_IN);
  return { user, token };
}

export async function findOrCreateAppleUser(
  deps: AuthDependencies,
  input: { appleId: string; email: string; emailVerified: boolean; name?: string },
): Promise<AuthResult> {
  const { prisma, config } = deps;
  const email = input.email.trim();
  const displayName = input.name?.trim() || undefined;

  let user = await prisma.user.findUnique({ where: { appleId: input.appleId } });

  if (user) {
    // Apple only returns the name on the FIRST sign-in, so backfill it once.
    if (displayName && !user.displayName) {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { displayName },
      });
    }
  } else {
    const existing = email ? await prisma.user.findUnique({ where: { email } }) : null;
    if (existing) {
      // Link Apple to an existing account only when Apple vouches for the email.
      if (!input.emailVerified) {
        throw new AuthError(
          'INVALID_CREDENTIALS',
          'An account with that email exists. Log in with your password first.',
        );
      }
      user = await prisma.user.update({
        where: { id: existing.id },
        data: {
          appleId: input.appleId,
          ...(displayName && !existing.displayName ? { displayName } : {}),
        },
      });
    } else {
      if (!email) {
        throw new AuthError('INVALID_CREDENTIALS', 'Apple did not provide an email');
      }
      const inboundAddress = await mintInboundAddress(prisma, config.INBOUND_DOMAIN);
      user = await prisma.user.create({
        data: {
          email,
          appleId: input.appleId,
          account: buildAccountCreate(inboundAddress),
          ...(displayName ? { displayName } : {}),
        },
      });
    }
  }

  const token = await signSession(user.id, config, config.JWT_EXPIRES_IN);
  return { user, token };
}
