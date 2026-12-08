# Forgot / reset password — follow-ups

**Status: Open** — feature code-complete and working end-to-end against local
Postgres (api auth suite 24/24 green, full typecheck green). Email delivery in
production still depends on the same Postmark/DNS wiring as the rest of the
outbound email stack. Built 2026-06-22.

## What shipped

A full email-based password reset, single-use + expiring, no account-existence
leak. Works today in dev (the reset email renders and is logged by the
fallback transport; the token is redeemable).

**Backend (`apps/api`)**

- `PasswordResetToken` model + migration `20260622120000_add_password_reset_token`.
  Stores only the **SHA-256 hash** of the raw token (raw lives only in the
  emailed link), an `expires_at`, a nullable `used_at`, and a `user_id` FK
  (`ON DELETE CASCADE`). Unique index on `token_hash`.
- `src/services/password-reset-service.ts`:
  - `requestPasswordReset(deps, email)` — finds the user, deletes any prior
    tokens (one active token per user), issues a fresh 32-byte base64url token,
    stores its hash with a 60-minute expiry, and emails the link. Swallows +
    logs send failures so the HTTP response is uniform.
  - `resetPassword(deps, raw, newPassword)` — validates the token is known,
    unused, and unexpired; then atomically sets the new argon2 hash, marks the
    token used, and clears the user's other tokens. Throws
    `PasswordResetError('INVALID_OR_EXPIRED')` otherwise. Works for OAuth-only
    accounts too (lets a Google/Apple user add a password via an email-verified
    flow).
- Routes in `src/routes/auth.ts`:
  - `POST /auth/forgot-password` → always **202** with the same body whether or
    not the email is registered (no enumeration).
  - `POST /auth/reset-password` → **200** on success, **400** on
    invalid/expired/used token or a too-weak password (zod, min 8).
- Schemas `ForgotPasswordBody` / `ResetPasswordBody` in `src/schemas/auth.ts`.
- 7 new tests in `tests/auth.test.ts` (uniform 202, one-active-token, no token
  for unknown email, redeem happy path with login flip, invalid/expired/used,
  weak password).

**Email (`packages/email`)**

- `templates/PasswordResetEmail.ts` (`renderPasswordResetEmail`,
  `passwordResetEmailSubject`) — modeled on `ShareIssueEmail`, escaped, with the
  CTA + raw-link fallback and a 60-min expiry line. Exported from the package
  index.

**Client / hooks / web**

- `api-client`: `forgotPassword(email)` / `resetPassword(token, password)` +
  `MessageResponse` type.
- `hooks`: `useForgotPassword` / `useResetPassword` (`use-password-reset.ts`).
- `apps/web/src/pages/ForgotPassword.tsx` (`/forgot-password`) — email form →
  uniform "check your email" confirmation.
- `apps/web/src/pages/ResetPassword.tsx` (`/reset-password?token=…`) — new
  password + confirm, handles missing/invalid token, success → log-in CTA.
- Routes registered in `router.tsx`; "Forgot password?" link added to the Login
  page next to "Keep me logged in".

## What's NOT done / needs the owner

1. **Real email delivery.** Until `POSTMARK_SERVER_TOKEN` is set the app uses
   the logging-stub transport — the reset email is only logged, never sent. This
   is the _same_ gate as the rest of outbound email; see
   [`project_flimsi_4_18_email_outbound`] and the deploy followups. Production
   needs: the Postmark server token, a verified `EMAIL_FROM_ADDRESS` sender
   signature, and DNS (DKIM/SPF/return-path) for `flimsi.app`.
2. **Migration on other environments.** Applied to the local dev DB surgically
   (`db execute` + `migrate resolve --applied`) because the dev DB carries
   pre-existing drift that makes `migrate dev` want a reset (blocked for AI
   agents — see `project_flimsi_dev_db_dbpush_drift`). On a clean DB
   `prisma migrate deploy` applies it normally (verified — the test suite
   recreates its DB via `migrate deploy` and passes). Production/staging just
   need `migrate deploy` (the api Dockerfile already runs it on boot).
3. **Rate limiting.** `POST /auth/forgot-password` is unthrottled — anyone can
   trigger reset emails to arbitrary addresses. The one-active-token rule caps
   DB growth per user, but add per-IP / per-email rate limiting (e.g.
   `@fastify/rate-limit`) before this is public. Not wired anywhere in the API
   yet, so it's a cross-cutting add.
4. **Session invalidation on reset.** Sessions are stateless JWTs, so an
   existing valid session is **not** revoked when the password changes. If
   forced logout-everywhere is desired, add a per-user token version/`passwordChangedAt`
   claim check. Out of scope here.
5. **No web/e2e UI tests** for the two new pages (the API contract is covered).
   A Playwright happy-path (`/forgot-password` → stub → `/reset-password` →
   login) would close the loop once a test seam for the emailed token exists.
6. **Mobile.** `apps/mobile` has no reset screens — only web. Add if mobile
   password login needs recovery.

## Safe resume

Everything is in the working tree (not committed). To finish for production:
set the Postmark env + DNS, run `migrate deploy` on the target DB, and
(recommended) add rate limiting before exposing publicly.
