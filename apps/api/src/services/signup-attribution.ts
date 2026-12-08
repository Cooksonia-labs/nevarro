import type { Prisma, PrismaClient } from '@prisma/client';
import { redactCapabilityTokens, redactLandingPath } from '../utils/redact.js';

/**
 * Where a signup came from, recorded on the server at registration.
 *
 * This exists because nothing recorded it. The client has captured UTM params
 * since the waitlist work and `Signup.tsx` has been putting them in `metadata` on
 * every signup — and `SignupBody` had no `metadata` key, so Zod stripped it and
 * the whole chain ended in `parse()`. Zero rows, zero columns, for every signup
 * ever made. Landing page and referrer were not even captured client-side.
 *
 * The brief for this work asked for attribution "stored on the user record or an
 * adjacent table. Not a cookie that dies." It is an adjacent table: `users` is
 * read on every authenticated request and a growing marketing blob has no
 * business on that row, columns can be added here without migrating `users`, and
 * it gives the `userId` FK that `WaitlistEntry` lacks — which is the reason
 * waitlist attribution cannot be joined to a conversion today.
 */

/** UTM keys the client stores. Mirrors `UTM_KEYS` in `apps/web/src/lib/utm.ts`. */
const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] as const;

/** Per-value ceiling for a UTM field. Matches the `SignupBody.metadata` cap. */
const MAX_UTM = 1024;

/** RFC 1035 ceiling for a hostname, and the column's cap. */
const MAX_HOST = 253;

export interface SignupAttributionInput {
  landingPath?: string | undefined;
  referrerHost?: string | undefined;
  metadata?: Record<string, string> | undefined;
}

/** The columns, after every client-supplied value has been re-checked. */
export interface NormalizedAttribution {
  landingPath: string;
  referrerHost?: string | undefined;
  utmSource?: string | undefined;
  utmMedium?: string | undefined;
  utmCampaign?: string | undefined;
  utmContent?: string | undefined;
}

/**
 * A hostname, or `undefined`.
 *
 * Deliberately strict: a host has no slash, no `?`, no `@`, no whitespace, and no
 * port. The client sends `URL.hostname`, which satisfies all of that, so anything
 * else reaching here came from somewhere else and is not worth salvaging — a full
 * referrer URL stored in a column named `referrer_host` would read as a host to
 * every query written against it afterwards.
 */
function normalizeHost(value: string): string | undefined {
  const host = value.trim().toLowerCase();
  if (!host || host.length > MAX_HOST) return undefined;
  if (!/^[a-z0-9.-]+$/.test(host)) return undefined;
  // A bare TLD-less token ("localhost" aside) is not a referrer worth recording,
  // and a leading/trailing dot is malformed.
  if (host.startsWith('.') || host.endsWith('.')) return undefined;
  return host;
}

/** A UTM value: redacted, trimmed, clamped, or dropped if empty. */
function normalizeUtm(value: string | undefined): string | undefined {
  if (!value) return undefined;
  // UTM values should never contain a capability token — but they are a query
  // string the visitor's referrer controls, and this is one cheap call.
  return redactCapabilityTokens(value.trim()).slice(0, MAX_UTM) || undefined;
}

/**
 * Turn a signup body's attribution fields into columns, or `null` for "nothing
 * to record".
 *
 * **Returning `null` rather than a row of nulls is the point.** An all-null row
 * would be indistinguishable from a genuine direct visit, and those are different
 * facts: a row with a `landingPath` and a null `referrerHost` means *we looked and
 * there was no referrer* — a direct visit, the answer to a real question. No row
 * at all means nobody ever told us, which is what an older client, the mobile
 * app, or an OAuth signup produces. Merge the two and every "direct signups"
 * figure silently counts the ones that were never measured.
 *
 * So `landingPath` is the gate: the client writes it on every visit where the
 * module ran, and without it there is no evidence of anything.
 */
export function normalizeSignupAttribution(
  input: SignupAttributionInput,
): NormalizedAttribution | null {
  const landingPath = input.landingPath ? redactLandingPath(input.landingPath) : undefined;
  if (!landingPath) return null;

  const meta = input.metadata ?? {};
  const [source, medium, campaign, content] = UTM_KEYS.map((k) => normalizeUtm(meta[k]));

  return {
    landingPath,
    referrerHost: input.referrerHost ? normalizeHost(input.referrerHost) : undefined,
    utmSource: source,
    utmMedium: medium,
    utmCampaign: campaign,
    utmContent: content,
  };
}

/**
 * Write the attribution row for a freshly created user.
 *
 * **Best-effort by contract: this never throws.** Attribution is a marketing
 * measurement and a signup is a person trying to use the product; a failed insert
 * here must not turn a created account into a 500, because the user would retry
 * and we would collect duplicates of the thing that already worked. Same rule the
 * welcome email and the referral credit already follow on this path.
 *
 * Returns what it wrote (or `null`), so a caller — and the test — can assert on
 * the decision without reading the row back.
 */
export async function recordSignupAttribution(
  prisma: PrismaClient,
  userId: string,
  input: SignupAttributionInput,
  onError?: (err: unknown) => void,
): Promise<NormalizedAttribution | null> {
  const normalized = normalizeSignupAttribution(input);
  if (!normalized) return null;

  // Absent keys, not explicit `undefined`s: `exactOptionalPropertyTypes` is on,
  // and Prisma's generated input types accept `string | null` rather than
  // `string | undefined`. Spreading the normalized object wholesale does not
  // typecheck, and widening the columns to nullable-in-TS would lose the
  // distinction the normalizer exists to preserve.
  const { landingPath, referrerHost, utmSource, utmMedium, utmCampaign, utmContent } = normalized;
  const data: Prisma.SignupAttributionUncheckedCreateInput = {
    userId,
    landingPath,
    ...(referrerHost ? { referrerHost } : {}),
    ...(utmSource ? { utmSource } : {}),
    ...(utmMedium ? { utmMedium } : {}),
    ...(utmCampaign ? { utmCampaign } : {}),
    ...(utmContent ? { utmContent } : {}),
  };

  try {
    await prisma.signupAttribution.create({ data });
    return normalized;
  } catch (err) {
    onError?.(err);
    return null;
  }
}
