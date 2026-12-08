import { z } from 'zod';
import type { User } from '@prisma/client';
import { effectivePlan } from '../core/effective-plan.js';

export const SignupBody = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(128),
  // IANA timezone detected from the browser at signup. Validated server-side
  // and ignored if unrecognized, in which case the column default (UTC) stands.
  timezone: z.string().min(1).max(64).optional(),
  // Marketing-site language at signup. Validated server-side against the
  // supported set and ignored if unknown (default "en") — never blocks signup.
  locale: z.string().min(2).max(8).optional(),
  // Referral code from a `/signup?ref=<code>` link. Looked up after the account
  // is created; an unknown code is silently ignored (never blocks signup).
  ref: z.string().trim().min(1).max(64).optional(),
  // UTM attribution captured off the landing URL. This key was MISSING until
  // now, and its absence was the whole bug: the client has sent `metadata` on
  // every signup since the waitlist work, and Zod strips unknown keys by
  // default, so every one of them was silently discarded before it reached the
  // service. Same shape and cap as `WaitlistBody.metadata` below.
  metadata: z.record(z.string(), z.string().max(1024)).optional(),
  // Path of the first page of the visit. Already redacted and query-stripped
  // client-side (`apps/web/src/lib/attribution.ts`), and re-checked server-side
  // in `registerUser` — a client value is a claim, not a guarantee.
  landingPath: z.string().max(512).optional(),
  // Host only, never a full referrer URL. A path on someone else's site is
  // theirs, and the host is the entire acquisition signal.
  referrerHost: z.string().max(253).optional(),
});
export type SignupBody = z.infer<typeof SignupBody>;

export const TimezoneBody = z.object({
  timezone: z.string().min(1).max(64),
});
export type TimezoneBody = z.infer<typeof TimezoneBody>;

/**
 * Handles we never hand out — system/role names and route-colliding words.
 * Compared against the lowercased username, so list lowercase entries only.
 */
export const RESERVED_USERNAMES = new Set([
  'admin',
  'administrator',
  'root',
  'support',
  'help',
  'flimsi',
  'nevarro',
  'team',
  'staff',
  'moderator',
  'mod',
  'system',
  'security',
  'billing',
  'api',
  'www',
  'mail',
  'noreply',
  'no-reply',
  'about',
  'settings',
  'account',
  'login',
  'logout',
  'signup',
  'register',
  'me',
  'user',
  'null',
  'undefined',
]);

/**
 * Username rules: 3-20 chars, letters/numbers/underscore. Accepts any case
 * and the route lowercases before storing; the column is Citext so uniqueness
 * is case-insensitive regardless. The reserved-word check runs in the handler
 * against the normalized value.
 */
export const UsernameBody = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(20, 'Username must be at most 20 characters')
    .regex(/^[a-zA-Z0-9_]+$/, 'Use only letters, numbers, and underscores'),
});
export type UsernameBody = z.infer<typeof UsernameBody>;

export const LoginBody = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(128),
  // When true, issue a long-lived persistent session ("Remember me"); when
  // false/omitted, the session cookie is cleared when the browser closes.
  rememberMe: z.boolean().optional().default(false),
});
export type LoginBody = z.infer<typeof LoginBody>;

export const ForgotPasswordBody = z.object({
  email: z.string().email().max(254),
});
export type ForgotPasswordBody = z.infer<typeof ForgotPasswordBody>;

// Confirming an irreversible account deletion. Password accounts re-enter their
// password; OAuth-only accounts (no password) type their email to confirm.
export const DeleteAccountBody = z.object({
  password: z.string().min(1).max(128).optional(),
  confirmEmail: z.string().email().max(254).optional(),
});
export type DeleteAccountBody = z.infer<typeof DeleteAccountBody>;

export const ResetPasswordBody = z.object({
  token: z.string().min(1).max(512),
  // Mirror the signup minimum so a reset can't set a weaker password.
  password: z.string().min(8).max(128),
});
export type ResetPasswordBody = z.infer<typeof ResetPasswordBody>;

export const WaitlistBody = z.object({
  email: z.string().email().max(254),
  // utm_source captured from the marketing page query string — optional
  // attribution, not required to join.
  source: z.string().max(255).optional(),
  // Full UTM attribution object (utm_source/medium/campaign/content). Values
  // are capped so a hostile client can't stuff the column; unknown keys are fine.
  metadata: z.record(z.string(), z.string().max(1024)).optional(),
});
export type WaitlistBody = z.infer<typeof WaitlistBody>;

export const UserResponse = z.object({
  id: z.string(),
  email: z.string().email(),
  username: z.string().nullable(),
  // No `flimsiAddress` — see `toUserResponse` below.
  onboardingStep: z.number().int(),
  timezone: z.string(),
  interests: z.array(z.string()),
  locale: z.string(),
  isAdmin: z.boolean(),
  avatarUrl: z.string().nullable(),
  referralCode: z.string(),
  /** Whether the account has a password set (false for OAuth-only accounts). */
  hasPassword: z.boolean(),
  /**
   * The *effective* plan tier — see `toUserResponse` below for why this is not
   * the raw `user.plan` column.
   */
  plan: z.enum(['FREE', 'PAID', 'GROUP']),
  /** End of an open referral-credit window, ISO. */
  paidUntil: z.string().nullable(),
});
export type UserResponse = z.infer<typeof UserResponse>;

/**
 * Onboarding topic interests. Shape-validated only (bounded, lowercase slugs) —
 * the canonical taxonomy lives in the web/client (`@nevarro/api-client`
 * `INTEREST_TOPICS`); an unknown slug is harmless because it simply never
 * matches a sender category. We normalise (trim/lowercase/dedupe) and cap the
 * count so a hostile client can't stuff the column.
 */
export const InterestsBody = z.object({
  interests: z
    .array(z.string().trim().toLowerCase().min(1).max(40))
    .max(50)
    .transform((list) => Array.from(new Set(list))),
});
export type InterestsBody = z.infer<typeof InterestsBody>;

/**
 * Profile picture upload. The client resizes to a small square before
 * sending, so a well-formed payload is ~10-40KB; the cap is a hard backstop.
 */
export const AvatarBody = z.object({
  dataUrl: z
    .string()
    .max(200_000, 'avatar too large')
    .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/, 'invalid avatar data URL'),
});
export type AvatarBody = z.infer<typeof AvatarBody>;

/**
 * The user as any client sees them.
 *
 * `flimsiAddress` is deliberately absent. The per-user delivery address is
 * internal plumbing for ingestion — CLAUDE.md has said it is "never shown in the
 * UI" since the onboarding rework, and the web app honours that, but the API
 * kept sending it and mobile Settings kept rendering it. It's functionally a
 * shared secret (anyone holding it can post mail into that user's inbox), so
 * every copy outside the server is avoidable exposure: the browser heap, the
 * React Query cache, devtools, any serialised error report.
 *
 * Same rule as `Subscription.ingestAddress`, which was never exposed at all.
 * Enforced by `tests/subscription-email-privacy.test.ts`.
 *
 * `plan` is the *effective* tier (`core/effective-plan.ts`), not the raw column.
 * `requirePlan` gates on the effective plan too, so returning the raw value
 * would have a referral-credit user shown "Free" and upgrade prompts while the
 * server waved them through every gate. Client and server must agree on
 * entitlement or the UI lies.
 *
 * Caveat: `effectivePlan` is time-dependent and `/auth/me` is React-Query
 * cached, so a credit expiring mid-session won't downgrade the UI until the
 * next refetch. Acceptable — the server re-evaluates on every gated call.
 */
export function toUserResponse(user: User): UserResponse {
  return {
    id: user.id,
    email: user.email,
    username: user.username,
    onboardingStep: user.onboardingStep,
    timezone: user.timezone,
    interests: user.interests,
    locale: user.locale,
    isAdmin: user.isAdmin,
    avatarUrl: user.avatarUrl,
    referralCode: user.referralCode,
    hasPassword: user.passwordHash != null,
    plan: effectivePlan(user),
    paidUntil: user.paidUntil?.toISOString() ?? null,
  };
}
