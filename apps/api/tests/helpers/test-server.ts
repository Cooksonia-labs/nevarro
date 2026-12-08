import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance, FastifyBaseLogger } from 'fastify';
import { buildServer } from '../../src/server.js';
import type { Config } from '../../src/config.js';
import type { SignedUrlSigner } from '../../src/services/r2.js';
import type { DnsLookup } from '../../src/services/url-guard.js';
import type { UnsubscribeCascadeDeps } from '../../src/routes/subscriptions.js';
import type { EmailMessage, EmailTransport } from '../../src/services/email-transport.js';
import type { TxtResolver } from '../../src/services/publisher-claim/verify.js';

export const testConfig: Config = {
  NODE_ENV: 'test',
  PORT: 0,
  DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'x'.repeat(32),
  JWT_EXPIRES_IN: '7d',
  COOKIE_DOMAIN: '',
  COOKIE_SECURE: false,
  WEB_ORIGIN: 'http://localhost:5173',
  POSTMARK_INBOUND_SECRET: 'test-secret',
  POSTMARK_MESSAGE_STREAM: 'outbound',
  EMAIL_FROM_ADDRESS: 'Nevarro <test@nevarroapp.com>',
  POSTMARK_WEBHOOK_SECRET: 'test-events-secret',
  EMAIL_UNSUBSCRIBE_SECRET: 'x'.repeat(32),
  // On here, off in production's default, and that asymmetry is deliberate.
  //
  // This gates `POST /subscriptions/:id/unsubscribe/finish` — the one consented
  // door to the headless-browser tier. The suite needs it open to cover the
  // endpoint at all; a deploy needs it shut until someone decides otherwise.
  //
  // It has to be listed HERE and not just rely on the zod default, because this
  // file is a hand-written `Config` literal and `apps/api/tsconfig.json`
  // includes only `src/**` — so it is never typechecked, and a key missing from
  // it arrives as `undefined` rather than as a compile error. A falsy read
  // would 503 the endpoint in every test and the coverage would look like it
  // passed. Same hazard the `AI_ENABLED` / `AI_PROVIDER` comments describe.
  UNSUB_BROWSER_ENABLED: true,
  R2_ACCOUNT_ID: 'test-account',
  R2_ACCESS_KEY_ID: 'test-key-id',
  R2_SECRET_ACCESS_KEY: 'test-secret-key',
  R2_BUCKET: 'test-bucket',
  ISSUE_HTML_URL_TTL_SECONDS: 300,
  API_PUBLIC_URL: 'http://localhost:3000',
  ANTHROPIC_ASK_MODEL: 'claude-sonnet-5',
  ASK_DAILY_MESSAGE_LIMIT: 50,
  // Mirror the production defaults so tests exercise the real code paths.
  // `SEARCH_SERVICE_URL` stays unset: the publisher-signup bridge must be a
  // no-op unless a test explicitly opts in, so no test can reach the network.
  INGEST_ALIAS_MODE: 'plus',
  INBOUND_DOMAIN: 'in.nevarroapp.com',
  SUBSCRIBE_DAILY_LIMIT: 100,
  // This literal is NOT typechecked (apps/api/tsconfig.json includes only
  // `src/**`), so a new Config key added in src arrives here as `undefined` and
  // the failure surfaces as behaviour, not a type error. Left undefined, the
  // burst limiter compares against `undefined` and rejects every subscribe with
  // a 429 that looks like a rate-limit bug.
  SUBSCRIBE_BURST_PER_MINUTE: 30,
  // Mirrors the production default. Tests that want gating assert both states
  // explicitly via `createTestServer({ config: { PLAN_ENFORCEMENT: true } })`.
  PLAN_ENFORCEMENT: false,
  // High on purpose: the suite legitimately registers and logs in many
  // accounts from one address. Tests that care about limiting set them low.
  AUTH_LOGIN_PER_MINUTE: 10_000,
  AUTH_REGISTER_PER_HOUR: 10_000,
  AUTH_FORGOT_PASSWORD_PER_HOUR: 10_000,
  AUTH_RESET_PASSWORD_PER_HOUR: 10_000,
  AUTH_WAITLIST_PER_HOUR: 10_000,
  // Same reasoning as the AUTH_* ceilings above: the suite hammers every route
  // from one address. Set explicitly rather than left to fall through — these
  // tests are not typechecked, so a missing key would arrive as `undefined`,
  // making every `count >= limit` comparison false and silently disabling the
  // limiter under test. `rate-limits.test.ts` sets its own low ceilings.
  RATE_LIMIT_GLOBAL_PER_MINUTE: 1_000_000,
  RATE_LIMIT_PUBLIC_PER_MINUTE: 1_000_000,
  RATE_LIMIT_ASSET_PER_MINUTE: 1_000_000,
  // Every remaining `Config` field that carries a schema default. These were
  // absent, so each resolved to `undefined` in tests while the type promised a
  // value — silently exercising a different code path than production.
  //
  // The costly one was INGEST_MODE: `undefined` is not 'master', so tests drove
  // the forwarding path while master is what ships (the symptom is what commit
  // b30fc7b patched in the worker). INBOUND_RATE_PER_MINUTE made every limiter
  // built from this config inert, because `count >= undefined` is always false.
  //
  // Nothing caught it because test files were outside both tsconfig `include`
  // globs; `tsconfig.test.json` now covers them.
  INGEST_MODE: 'master',
  INBOUND_RATE_PER_MINUTE: 600,
  // Same trap as INBOUND_RATE_PER_MINUTE above, twice over. An absent
  // INBOUND_REJECT_RECORD_PER_MINUTE makes the rejection-record limiter inert
  // (`count >= undefined` is false), so its cap would never be exercised; an
  // absent INBOUND_PROVIDERS is worse than inert — `inboundProviderStatus`
  // builds a Set from it and would throw on every admin request.
  INBOUND_PROVIDERS: ['postmark'],
  INBOUND_REJECT_RECORD_PER_MINUTE: 1_000_000,
  GOOGLE_REDIRECT_URI: 'http://localhost:3000/auth/google/callback',
  GMAIL_REDIRECT_URI: 'http://localhost:3000/auth/gmail/callback',
  ANTHROPIC_MODEL: 'claude-haiku-4-5-20251001',
  INSIGHTS_ENABLED: false,
  INSIGHTS_DAILY_LIMIT: 2000,
  INSIGHTS_MIN_BODY_CHARS: 400,
  TTS_BASE_URL: 'https://api.openai.com/v1',
  TTS_MODEL: 'tts-1',
  TTS_VOICE: 'alloy',
  VAPID_SUBJECT: 'mailto:hello@nevarroapp.com',
  TYPESENSE_PORT: 8108,
  TYPESENSE_PROTOCOL: 'http',
  // This literal is now typechecked against `Config` (`typecheck:tests`, run in
  // CI), so a key added to the schema fails the build here instead of arriving
  // as `undefined`. The values below are the schema defaults, except where the
  // suite always ran with the key absent and absent meant something different:
  JWT_ACCEPT_HS256: true,
  MEMORY_REPORT_INTERVAL_MS: 0,
  // Equal to the src fallbacks (`AI_ENABLED !== false`, `AI_PROVIDER ??
  // 'anthropic'`), which stay in place for configs built any other way.
  AI_ENABLED: true,
  AI_PROVIDER: 'anthropic',
  ANTHROPIC_PROVIDER: 'anthropic',
  AI_MAX_OUTPUT_TOKENS: 2048,
  AI_TEMPERATURE: 0.2,
  AI_REQUEST_TIMEOUT_MS: 60_000,
  ASK_NEWS_ENABLED: false,
  ASK_NEWS_TIMEOUT_MS: 4000,
  ASK_NEWS_MAX_FEEDS: 4,
  ASK_NEWS_MAX_ITEMS: 4,
  // Off, not the schema's `true`: absent, it read as off, and every digest test
  // was written against the deterministic subject. `digest-subject-ai.test.ts`
  // turns it on where it is the subject of the test.
  DIGEST_SUBJECT_AI_ENABLED: false,
  DIGEST_SUBJECT_TIMEOUT_MS: 12_000,
  DIGEST_SUBJECT_SWEEP_BUDGET_MS: 90_000,
};

export interface FakeSignerCall {
  key: string;
  body: string;
  contentType: string;
}

export function createFakeSigner(): SignedUrlSigner & { calls: FakeSignerCall[] } {
  const calls: FakeSignerCall[] = [];
  return {
    calls,
    async signGet(key, ttlSeconds) {
      return {
        url: `https://r2.test/${key}?ttl=${ttlSeconds}`,
        expiresAt: new Date(Date.now() + ttlSeconds * 1000),
      };
    },
    async putObject(key, body, contentType) {
      calls.push({
        key,
        body: typeof body === 'string' ? body : body.toString('utf8'),
        contentType,
      });
    },
    async getObject(key) {
      // Return the most recently stored body for the key, mirroring R2.
      for (let i = calls.length - 1; i >= 0; i--) {
        if (calls[i]!.key === key) return calls[i]!.body;
      }
      throw new Error(`fake signer: no object stored for key ${key}`);
    },
  };
}

export interface CreateTestServerOptions {
  prisma: PrismaClient;
  config?: Partial<Config>;
  signer?: SignedUrlSigner;
  unsubscribe?: UnsubscribeCascadeDeps;
  seedFetch?: typeof fetch;
  clipFetch?: typeof fetch;
  seedDnsLookup?: DnsLookup;
  signupFetch?: typeof fetch;
  stackReviewFetch?: typeof fetch;
  /** Register extra routes/decorators before the server is readied (Fastify forbids adding routes afterwards). */
  registerRoutes?: (app: FastifyInstance) => void | Promise<void>;
  /**
   * Outbound email transport. Without one the server falls back to the logging
   * stub, whose `delivers: false` now makes /auth/forgot-password 503 — so any
   * test exercising a mail flow must inject a delivering transport.
   */
  emailTransport?: EmailTransport;
  /** DNS seam for publisher domain-claim verification. */
  publisherClaim?: { resolveTxt?: TxtResolver } | undefined;
}

export async function createTestServer(opts: CreateTestServerOptions): Promise<FastifyInstance> {
  const config = { ...testConfig, ...opts.config };
  const app = await buildServer({
    config,
    prisma: opts.prisma,
    ...(opts.signer ? { signer: opts.signer } : {}),
    ...(opts.unsubscribe ? { unsubscribe: opts.unsubscribe } : {}),
    ...(opts.seedFetch ? { seedFetch: opts.seedFetch } : {}),
    ...(opts.clipFetch ? { clipFetch: opts.clipFetch } : {}),
    ...(opts.seedDnsLookup ? { seedDnsLookup: opts.seedDnsLookup } : {}),
    ...(opts.signupFetch ? { signupFetch: opts.signupFetch } : {}),
    ...(opts.stackReviewFetch ? { stackReviewFetch: opts.stackReviewFetch } : {}),
    ...(opts.emailTransport ? { emailTransport: opts.emailTransport } : {}),
    ...(opts.publisherClaim ? { publisherClaim: opts.publisherClaim } : {}),
  });
  if (opts.registerRoutes) {
    await opts.registerRoutes(app);
  }
  await app.ready();
  return app;
}

/**
 * A transport that reports it delivers and records what it "sent".
 *
 * The logging stub reports `delivers: false`, which flows like password reset
 * now refuse to run against — they used to 202 having sent nothing.
 */
export function createCapturingEmailTransport(): EmailTransport & { sent: EmailMessage[] } {
  const sent: EmailMessage[] = [];
  return {
    sent,
    delivers: true,
    async send(message) {
      sent.push(message);
    },
  };
}

/**
 * A `SignedUrlSigner` where only the methods a test actually drives are real.
 *
 * Partial object literals used to satisfy this interface only because tests were
 * never typechecked. The unstubbed methods throw rather than returning
 * `undefined`, so a test that quietly starts depending on one fails loudly
 * instead of asserting against nothing.
 */
export function stubSigner(overrides: Partial<SignedUrlSigner>): SignedUrlSigner {
  const missing = (name: string) => async (): Promise<never> => {
    throw new Error(`stubSigner: ${name} was called but not stubbed by this test`);
  };
  return {
    signGet: missing('signGet') as SignedUrlSigner['signGet'],
    putObject: missing('putObject') as SignedUrlSigner['putObject'],
    getObject: missing('getObject') as SignedUrlSigner['getObject'],
    ...overrides,
  };
}

/** A silent logger with the full `FastifyBaseLogger` surface. */
export function stubLogger(): FastifyBaseLogger {
  const noop = (): void => {};
  const logger = {
    level: 'silent',
    fatal: noop,
    error: noop,
    warn: noop,
    info: noop,
    debug: noop,
    trace: noop,
    silent: noop,
    child: () => logger,
  };
  return logger as unknown as FastifyBaseLogger;
}
