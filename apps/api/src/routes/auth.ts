import { Prisma, type PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import type { CookieSerializeOptions } from '@fastify/cookie';
import type { Config } from '../config.js';
import { createFixedWindowLimiter } from '../utils/fixed-window.js';
import {
  AvatarBody,
  DeleteAccountBody,
  ForgotPasswordBody,
  InterestsBody,
  LoginBody,
  RESERVED_USERNAMES,
  ResetPasswordBody,
  SignupBody,
  TimezoneBody,
  UsernameBody,
  WaitlistBody,
  toUserResponse,
} from '../schemas/auth.js';
import { isValidTimezone } from '../utils/timezone.js';
import { OnboardingStepBody } from '../schemas/onboarding.js';
import { nanoid } from 'nanoid';
import { isAppleConfigured } from '../config.js';
import {
  AuthError,
  findOrCreateAppleUser,
  findOrCreateGoogleUser,
  loginUser,
  registerUser,
  setUsername,
} from '../services/auth-service.js';
import {
  PasswordResetError,
  requestPasswordReset,
  resetPassword,
  type PasswordResetDeps,
} from '../services/password-reset-service.js';
import { selectEmailTransport } from '../services/email-transport.js';
import { applyReferral, countReferrals } from '../services/referral-service.js';
import {
  buildGoogleAuthUrl,
  exchangeCodeForTokens,
  GoogleOAuthError,
  verifyGoogleIdToken,
} from '../services/google-oauth.js';
import {
  AppleOAuthError,
  buildAppleAuthUrl,
  exchangeAppleCode,
  generateAppleClientSecret,
  parseAppleUserName,
  verifyAppleIdToken,
} from '../services/apple-oauth.js';
import { setOnboardingStep } from '../services/onboarding-service.js';
import { verifyPassword } from '../utils/password.js';
import type { SignedUrlSigner } from '../services/r2.js';
import { sendWelcomeEmail } from '../services/welcome-email.js';
import type { EmailTransport } from '../services/email-transport.js';
import { signSession } from '../utils/tokens.js';

const EXTENSION_TOKEN_EXPIRES_IN = '90d';

export const SESSION_COOKIE_NAME = 'flimsi_session';
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
// "Remember me" — a long-lived persistent cookie. `null` maxAge means a
// session cookie that the browser drops on close (the not-remembered case).
const REMEMBER_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

const OAUTH_STATE_COOKIE_NAME = 'flimsi_oauth_state';
const APPLE_STATE_COOKIE_NAME = 'flimsi_apple_state';
const OAUTH_STATE_MAX_AGE_SECONDS = 10 * 60;

function isMobileClient(request: FastifyRequest): boolean {
  return request.headers['x-client-type'] === 'mobile';
}

export interface AuthRoutesOptions {
  prisma: PrismaClient;
  config: Config;
  /**
   * Outbound transport used to send the welcome email on signup. Best-effort —
   * when omitted (or sending fails) registration still succeeds.
   */
  emailTransport?: EmailTransport;
  /**
   * Storage signer used to upload the welcome issue's HTML body when
   * onboarding completes. Best-effort — when omitted no welcome issue is
   * seeded, but the step bump still succeeds.
   */
  signer?: SignedUrlSigner;
}

function buildCookieOptions(
  config: Config,
  maxAgeSeconds: number | null = SESSION_MAX_AGE_SECONDS,
): CookieSerializeOptions {
  const base: CookieSerializeOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.COOKIE_SECURE,
    path: '/',
  };
  // Omit maxAge entirely for a session cookie (cleared on browser close).
  if (maxAgeSeconds !== null) {
    base.maxAge = maxAgeSeconds;
  }
  if (config.COOKIE_DOMAIN) {
    base.domain = config.COOKIE_DOMAIN;
  }
  return base;
}

function setSession(
  reply: FastifyReply,
  config: Config,
  token: string,
  maxAgeSeconds: number | null = SESSION_MAX_AGE_SECONDS,
): void {
  reply.setCookie(SESSION_COOKIE_NAME, token, buildCookieOptions(config, maxAgeSeconds));
}

function oauthStateCookieOptions(config: Config): CookieSerializeOptions {
  // sameSite 'lax' so the cookie survives Google's top-level redirect back.
  const base: CookieSerializeOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.COOKIE_SECURE,
    path: '/',
  };
  if (config.COOKIE_DOMAIN) {
    base.domain = config.COOKIE_DOMAIN;
  }
  return base;
}

function setOauthStateCookie(reply: FastifyReply, config: Config, state: string): void {
  reply.setCookie(OAUTH_STATE_COOKIE_NAME, state, {
    ...oauthStateCookieOptions(config),
    maxAge: OAUTH_STATE_MAX_AGE_SECONDS,
  });
}

function clearOauthStateCookie(reply: FastifyReply, config: Config): void {
  reply.clearCookie(OAUTH_STATE_COOKIE_NAME, oauthStateCookieOptions(config));
}

function appleStateCookieOptions(): CookieSerializeOptions {
  // Apple's form_post callback is a cross-site POST, so the state cookie must be
  // SameSite=None (Lax would be dropped). None requires Secure — fine, since
  // Apple only allows HTTPS Return URLs. Host-only (no domain) so it round-trips
  // on whichever public host serves the callback.
  return {
    httpOnly: true,
    sameSite: 'none',
    secure: true,
    path: '/',
  };
}

/**
 * Burst limits on the unauthenticated auth surface, which had none at all.
 *
 * `/auth/login` was unlimited password guessing — and because verification is
 * argon2id at 19 MiB per attempt, it doubled as a cheap memory/CPU exhaustion
 * vector. `/auth/forgot-password` was an unmetered mail bomb at any address,
 * billed to us.
 *
 * In-memory and per-instance, like every other limiter here: this is a burst
 * control, not a durable ceiling (see `utils/fixed-window.ts`). It resets on
 * deploy, which is an acceptable trade for not introducing a Redis dependency
 * on the login path.
 */
export function authRoutes(opts: AuthRoutesOptions): FastifyPluginAsync {
  const loginLimiter = createFixedWindowLimiter(opts.config.AUTH_LOGIN_PER_MINUTE, 60);
  const registerLimiter = createFixedWindowLimiter(opts.config.AUTH_REGISTER_PER_HOUR, 3600);
  const forgotLimiter = createFixedWindowLimiter(opts.config.AUTH_FORGOT_PASSWORD_PER_HOUR, 3600);
  const resetLimiter = createFixedWindowLimiter(opts.config.AUTH_RESET_PASSWORD_PER_HOUR, 3600);
  const waitlistLimiter = createFixedWindowLimiter(opts.config.AUTH_WAITLIST_PER_HOUR, 3600);

  return async (app) => {
    // Apple posts its callback as application/x-www-form-urlencoded. Parse it
    // with native URLSearchParams (no extra dependency); scoped to these routes.
    app.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string' },
      (_req, body, done) => {
        try {
          done(null, Object.fromEntries(new URLSearchParams(body as string)));
        } catch (err) {
          done(err as Error, undefined);
        }
      },
    );

    app.post('/auth/register', async (request, reply) => {
      const body = SignupBody.parse(request.body);
      // Each signup fires a welcome email, so this is a spend control as well.
      if (!registerLimiter.allow(`ip:${request.ip}`)) {
        return reply.code(429).send({ error: 'too_many_attempts' });
      }
      try {
        const { user, token } = await registerUser(opts, body);

        // Credit the referral, if any. Best-effort: a bad/unknown code must
        // never fail signup, so errors are logged, not surfaced.
        if (body.ref) {
          await applyReferral(opts.prisma, user, body.ref).catch((err) =>
            request.log.error({ err }, 'referral credit failed'),
          );
        }

        // Welcome email — fire-and-forget so signup never waits on (or fails
        // because of) outbound mail. Errors are logged, not surfaced.
        if (opts.emailTransport) {
          void sendWelcomeEmail(
            {
              transport: opts.emailTransport,
              fromAddress: opts.config.EMAIL_FROM_ADDRESS,
              appUrl: opts.config.WEB_ORIGIN,
            },
            { email: user.email },
          ).catch((err) => request.log.error({ err }, 'welcome email send failed'));
        }

        const mobile = isMobileClient(request);
        if (!mobile) setSession(reply, opts.config, token);
        return reply.status(201).send({
          user: toUserResponse(user),
          ...(mobile ? { token } : {}),
        });
      } catch (err) {
        if (err instanceof AuthError && err.code === 'EMAIL_TAKEN') {
          return reply.status(409).send({
            error: 'Conflict',
            message: err.message,
          });
        }
        throw err;
      }
    });

    app.post('/auth/login', async (request, reply) => {
      const body = LoginBody.parse(request.body);
      // Keyed on IP *and* the target email, both independently. Email-only
      // would let anyone lock a real user out of their own account by
      // exhausting the window; IP-only lets one host spray many accounts.
      const emailKey = body.email.trim().toLowerCase();
      if (!loginLimiter.allow(`ip:${request.ip}`) || !loginLimiter.allow(`email:${emailKey}`)) {
        return reply.code(429).send({ error: 'too_many_attempts' });
      }
      try {
        const { user, token } = await loginUser(opts, body);
        const mobile = isMobileClient(request);
        if (!mobile) {
          setSession(reply, opts.config, token, body.rememberMe ? REMEMBER_MAX_AGE_SECONDS : null);
        }
        return reply.send({
          user: toUserResponse(user),
          ...(mobile ? { token } : {}),
        });
      } catch (err) {
        if (err instanceof AuthError && err.code === 'INVALID_CREDENTIALS') {
          return reply.status(401).send({
            error: 'Unauthorized',
            message: err.message,
          });
        }
        throw err;
      }
    });

    app.post('/auth/logout', async (_request, reply) => {
      const clearOptions: CookieSerializeOptions = {
        ...buildCookieOptions(opts.config),
        maxAge: 0,
      };
      reply.clearCookie(SESSION_COOKIE_NAME, clearOptions);
      return reply.status(204).send();
    });

    // "Sign out everywhere" (F-30b). `/auth/logout` only drops this browser's
    // cookie — the JWT itself stays valid until it expires, and a copied token
    // (or the 90-day extension bearer) outlives it. Moving the account's
    // watermark forward revokes every token issued so far, on every device and
    // every extension install, using the same check a password reset uses.
    app.post('/auth/logout-everywhere', async (request, reply) => {
      const user = request.requireUser();
      await opts.prisma.user.update({
        where: { id: user.id },
        data: { tokensValidAfter: new Date() },
      });
      reply.clearCookie(SESSION_COOKIE_NAME, {
        ...buildCookieOptions(opts.config),
        maxAge: 0,
      });
      return reply.status(204).send();
    });

    // Password reset deps, built once.
    //
    // The transport MUST be the same object the route's guard below checks.
    // This used to call `selectEmailTransport` independently, so the guard and
    // the sender could disagree — the guard would see a delivering transport
    // and the send would go to the logging stub, which is exactly the silent
    // failure this branch exists to remove.
    const resetTransport = opts.emailTransport ?? selectEmailTransport(opts.config, app.log);
    const passwordResetDeps: PasswordResetDeps = {
      prisma: opts.prisma,
      transport: resetTransport,
      webOrigin: opts.config.WEB_ORIGIN,
      fromAddress: opts.config.EMAIL_FROM_ADDRESS,
      logger: app.log,
    };

    app.post('/auth/forgot-password', async (request, reply) => {
      const body = ForgotPasswordBody.parse(request.body);
      // Both keys, for the same reason as login — plus this one sends mail we
      // pay for, to an address the caller chooses.
      const target = body.email.trim().toLowerCase();
      if (!forgotLimiter.allow(`ip:${request.ip}`) || !forgotLimiter.allow(`email:${target}`)) {
        // 429 rather than the uniform 202 below: a rate limit reveals nothing
        // about whether the address has an account.
        return reply.code(429).send({ error: 'too_many_attempts' });
      }
      // Refuse rather than lie. With no POSTMARK_SERVER_TOKEN the transport is
      // the logging stub: it resolves having sent nothing, and
      // `requestPasswordReset` additionally swallows send errors to keep the
      // response uniform. The result was a 202 saying "a reset link is on its
      // way" to someone who would never receive one and had nothing to report.
      //
      // This is the one place the uniform-response rule has to yield: it
      // protects against *account enumeration*, and a 503 reveals nothing about
      // any particular address — it is a property of the server, not the user.
      if (!resetTransport.delivers) {
        request.log.error('password reset requested but no outbound email transport is configured');
        return reply.status(503).send({
          error: 'email_not_configured',
          message: 'Password reset is temporarily unavailable. Please contact support.',
        });
      }

      // Always succeed with the same response, whether or not the address has
      // an account — never reveal which emails are registered.
      await requestPasswordReset(passwordResetDeps, body.email);
      return reply.status(202).send({
        message: 'If an account exists for that email, a reset link is on its way.',
      });
    });

    app.post('/auth/reset-password', async (request, reply) => {
      const body = ResetPasswordBody.parse(request.body);
      // The sibling that *issues* the token was metered; the one that spends it
      // was not. A reset token is a bearer secret guessed by submitting
      // candidates here, and nothing bounded how many candidates an IP could
      // submit. Keyed on IP alone — unlike forgot-password there is no
      // caller-supplied identity to key on, and keying on the token itself
      // would meter the one thing an attacker varies every attempt.
      if (!resetLimiter.allow(`ip:${request.ip}`)) {
        return reply.code(429).send({ error: 'too_many_attempts' });
      }
      try {
        await resetPassword(passwordResetDeps, body.token, body.password);
        return reply.send({ message: 'Your password has been reset. You can now log in.' });
      } catch (err) {
        if (err instanceof PasswordResetError) {
          return reply.status(400).send({
            error: 'Bad Request',
            message: err.message,
          });
        }
        throw err;
      }
    });

    // Pre-launch marketing waitlist. Public — no session required. Idempotent:
    // a repeat email isn't an error, we just report it wasn't newly added so
    // the page can show "you're already on the list".
    app.post('/auth/waitlist', async (request, reply) => {
      const body = WaitlistBody.parse(request.body);
      if (!waitlistLimiter.allow(`ip:${request.ip}`)) {
        return reply.code(429).send({ error: 'too_many_attempts' });
      }
      const email = body.email.trim().toLowerCase();
      try {
        await opts.prisma.waitlistEntry.create({
          data: {
            email,
            source: body.source ?? null,
            ...(body.metadata ? { metadata: body.metadata as Prisma.InputJsonValue } : {}),
          },
        });
        return reply.send({ created: true });
      } catch (err) {
        // Unique-constraint violation = already on the list. Report, don't fail.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          return reply.send({ created: false });
        }
        throw err;
      }
    });

    app.get('/auth/me', async (request) => {
      const user = request.requireUser();
      return toUserResponse(user);
    });

    // Permanently delete the account. Irreversible: cascades away every row the
    // user owns via the schema's `onDelete: Cascade` FKs (subscriptions, issue
    // events, shares, digest prefs, …); issues they shared with friends survive
    // with the `sharedBy` link nulled. Re-verifies control first — the current
    // password for password accounts, the exact email for OAuth-only accounts —
    // then clears the session so the now-orphaned cookie can't be replayed.
    app.delete('/auth/me', async (request, reply) => {
      const user = request.requireUser();
      const body = DeleteAccountBody.parse(request.body ?? {});

      if (user.passwordHash) {
        const ok = body.password ? await verifyPassword(body.password, user.passwordHash) : false;
        if (!ok) {
          return reply.status(403).send({ error: 'Forbidden', message: 'Password is incorrect' });
        }
      } else {
        const typed = (body.confirmEmail ?? '').trim().toLowerCase();
        if (typed !== user.email.toLowerCase()) {
          return reply
            .status(403)
            .send({ error: 'Forbidden', message: 'Email confirmation does not match' });
        }
      }

      await opts.prisma.user.delete({ where: { id: user.id } });

      const clearOptions: CookieSerializeOptions = {
        ...buildCookieOptions(opts.config),
        maxAge: 0,
      };
      reply.clearCookie(SESSION_COOKIE_NAME, clearOptions);
      return reply.status(204).send();
    });

    // How many accounts signed up with this user's referral code — powers the
    // "Referrals so far" row in Settings.
    app.get('/auth/referrals', async (request) => {
      const user = request.requireUser();
      const count = await countReferrals(opts.prisma, user.id);
      return { count };
    });

    app.patch('/auth/onboarding', async (request) => {
      const user = request.requireUser();
      const body = OnboardingStepBody.parse(request.body);
      const updated = await setOnboardingStep(opts, user.id, body.step);
      return { onboardingStep: updated.onboardingStep };
    });

    app.put('/auth/interests', async (request) => {
      const user = request.requireUser();
      const body = InterestsBody.parse(request.body);
      const updated = await opts.prisma.user.update({
        where: { id: user.id },
        data: { interests: body.interests },
      });
      return toUserResponse(updated);
    });

    app.put('/auth/avatar', async (request) => {
      const user = request.requireUser();
      const body = AvatarBody.parse(request.body);
      const updated = await opts.prisma.user.update({
        where: { id: user.id },
        data: { avatarUrl: body.dataUrl },
      });
      return toUserResponse(updated);
    });

    app.delete('/auth/avatar', async (request) => {
      const user = request.requireUser();
      const updated = await opts.prisma.user.update({
        where: { id: user.id },
        data: { avatarUrl: null },
      });
      return toUserResponse(updated);
    });

    // Keep the account's timezone in step with the user's computer. The web
    // client calls this on login when the detected browser zone differs from
    // the stored one, so existing accounts self-correct off their default.
    app.put('/auth/timezone', async (request, reply) => {
      const user = request.requireUser();
      const body = TimezoneBody.parse(request.body);
      if (!isValidTimezone(body.timezone)) {
        return reply.status(400).send({ error: 'Bad Request', message: 'Unknown timezone' });
      }
      const updated = await opts.prisma.user.update({
        where: { id: user.id },
        data: { timezone: body.timezone },
      });
      return toUserResponse(updated);
    });

    // Claim or change the account's unique handle. Email stays the login;
    // this is a separate, editable display identity.
    app.put('/auth/username', async (request, reply) => {
      const user = request.requireUser();
      const body = UsernameBody.parse(request.body);
      const username = body.username.toLowerCase();
      if (RESERVED_USERNAMES.has(username)) {
        return reply
          .status(400)
          .send({ error: 'Bad Request', message: 'That username is reserved' });
      }
      try {
        const updated = await setUsername(opts, user.id, username);
        return toUserResponse(updated);
      } catch (err) {
        if (err instanceof AuthError && err.code === 'USERNAME_TAKEN') {
          return reply.status(409).send({ error: 'Conflict', message: err.message });
        }
        throw err;
      }
    });

    app.post('/auth/extension', async (request, reply) => {
      const user = request.requireUser();
      // An extension token may not mint its successor. Otherwise a copied
      // bearer renews itself every 89 days and never expires; minting starts
      // from a real sign-in (F-30b).
      if (request.authKind === 'extension') {
        return reply.status(403).send({
          error: 'Forbidden',
          message: 'Sign in again to connect the extension',
        });
      }
      const token = await signSession(user.id, opts.config, EXTENSION_TOKEN_EXPIRES_IN, {
        kind: 'extension',
      });
      const expiresAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
      return {
        token,
        expiresAt: expiresAt.toISOString(),
        user: toUserResponse(user),
      };
    });

    // Disconnect every browser-extension install (F-30b). Extension tokens
    // last 90 days and had no revocation path short of a password reset; this
    // revokes only them, so the reader's web and mobile sessions carry on.
    app.post('/auth/extension/revoke', async (request, reply) => {
      const user = request.requireUser();
      await opts.prisma.user.update({
        where: { id: user.id },
        data: { extensionTokensValidAfter: new Date() },
      });
      return reply.status(204).send();
    });

    app.get('/auth/google', async (_request, reply) => {
      const clientId = opts.config.GOOGLE_CLIENT_ID;
      if (!clientId) {
        return reply.status(503).send({
          error: 'Service Unavailable',
          message: 'Google sign-in is not configured',
        });
      }
      const state = nanoid();
      setOauthStateCookie(reply, opts.config, state);
      const url = buildGoogleAuthUrl({
        clientId,
        redirectUri: opts.config.GOOGLE_REDIRECT_URI,
        state,
      });
      return reply.redirect(url);
    });

    app.get('/auth/google/callback', async (request, reply) => {
      const webOrigin = opts.config.WEB_ORIGIN;
      const failureRedirect = `${webOrigin}/login?error=google`;
      const clientId = opts.config.GOOGLE_CLIENT_ID;
      const clientSecret = opts.config.GOOGLE_CLIENT_SECRET;

      const query = request.query as { code?: string; state?: string };
      const stateCookie = request.cookies[OAUTH_STATE_COOKIE_NAME];
      // One-time use: clear the state cookie regardless of outcome.
      clearOauthStateCookie(reply, opts.config);

      if (!clientId || !clientSecret) {
        return reply.redirect(failureRedirect);
      }
      // CSRF: the callback state must match the cookie set before the redirect.
      if (!query.state || !stateCookie || query.state !== stateCookie) {
        return reply.redirect(failureRedirect);
      }
      if (!query.code) {
        return reply.redirect(failureRedirect);
      }

      try {
        const tokens = await exchangeCodeForTokens({
          code: query.code,
          clientId,
          clientSecret,
          redirectUri: opts.config.GOOGLE_REDIRECT_URI,
        });
        if (!tokens.id_token) {
          throw new GoogleOAuthError('Token response missing id_token');
        }
        const profile = await verifyGoogleIdToken(tokens.id_token, clientId);
        const { token } = await findOrCreateGoogleUser(opts, {
          googleId: profile.sub,
          email: profile.email,
          emailVerified: profile.emailVerified,
        });
        setSession(reply, opts.config, token);
        // Fixed internal destination — never derived from the request.
        return reply.redirect(`${webOrigin}/`);
      } catch {
        return reply.redirect(failureRedirect);
      }
    });

    app.get('/auth/apple', async (_request, reply) => {
      const servicesId = opts.config.APPLE_SERVICES_ID;
      const redirectUri = opts.config.APPLE_REDIRECT_URI;
      if (!isAppleConfigured(opts.config) || !servicesId || !redirectUri) {
        return reply.status(503).send({
          error: 'Service Unavailable',
          message: 'Sign in with Apple is not configured',
        });
      }
      const state = nanoid();
      reply.setCookie(APPLE_STATE_COOKIE_NAME, state, {
        ...appleStateCookieOptions(),
        maxAge: OAUTH_STATE_MAX_AGE_SECONDS,
      });
      const url = buildAppleAuthUrl({ servicesId, redirectUri, state });
      return reply.redirect(url);
    });

    app.post('/auth/apple/callback', async (request, reply) => {
      const cfg = opts.config;
      const webOrigin = cfg.WEB_ORIGIN;
      const failureRedirect = `${webOrigin}/login?error=apple`;

      const body = (request.body ?? {}) as { code?: string; state?: string; user?: string };
      const stateCookie = request.cookies[APPLE_STATE_COOKIE_NAME];
      // One-time use: clear the state cookie regardless of outcome.
      reply.clearCookie(APPLE_STATE_COOKIE_NAME, appleStateCookieOptions());

      const servicesId = cfg.APPLE_SERVICES_ID;
      const teamId = cfg.APPLE_TEAM_ID;
      const keyId = cfg.APPLE_KEY_ID;
      const redirectUri = cfg.APPLE_REDIRECT_URI;
      if (!servicesId || !teamId || !keyId || !redirectUri) {
        return reply.redirect(failureRedirect);
      }
      // CSRF: the callback state must match the cookie set before the redirect.
      if (!body.state || !stateCookie || body.state !== stateCookie) {
        return reply.redirect(failureRedirect);
      }
      if (!body.code) {
        return reply.redirect(failureRedirect);
      }

      try {
        const clientSecret = await generateAppleClientSecret({
          teamId,
          keyId,
          servicesId,
          privateKeyInline: cfg.APPLE_PRIVATE_KEY,
          privateKeyPath: cfg.APPLE_PRIVATE_KEY_PATH,
        });
        const tokens = await exchangeAppleCode({
          code: body.code,
          clientSecret,
          servicesId,
          redirectUri,
        });
        if (!tokens.id_token) {
          throw new AppleOAuthError('Token response missing id_token');
        }
        const profile = await verifyAppleIdToken(tokens.id_token, servicesId);
        // Apple sends the name only on first authorization — persist it then.
        const appleName = parseAppleUserName(body.user);
        const fullName = appleName
          ? [appleName.firstName, appleName.lastName].filter(Boolean).join(' ').trim() || undefined
          : undefined;
        const { token } = await findOrCreateAppleUser(opts, {
          appleId: profile.sub,
          email: profile.email,
          emailVerified: profile.emailVerified,
          ...(fullName ? { name: fullName } : {}),
        });
        setSession(reply, cfg, token);
        // Fixed internal destination — never derived from the request.
        return reply.redirect(`${webOrigin}/`);
      } catch {
        return reply.redirect(failureRedirect);
      }
    });
  };
}
