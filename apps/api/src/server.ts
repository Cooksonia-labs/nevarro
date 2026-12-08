import Fastify, { type FastifyInstance } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyCors from '@fastify/cors';
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { Config } from './config.js';
import { isPostmarkConfigured } from './config.js';
import { createPrismaClient } from './db.js';
import { createLoggerOptions } from './logger.js';
import { initObservability } from './observability.js';
import { registerErrorHandler } from './plugins/error-handler.js';
import { registerAuthPlugin } from './plugins/auth.js';
import { registerRateLimit } from './plugins/rate-limit.js';
import { registerSecurityHeaders } from './security-headers.js';
import { trustOneProxyHop } from './trust-proxy.js';
import { healthRoutes } from './routes/health.js';
import { geoRoutes } from './routes/geo.js';
import { authRoutes, SESSION_COOKIE_NAME } from './routes/auth.js';
import { digestRoutes } from './routes/digest.js';
import { issuesRoutes } from './routes/issues.js';
import { gmailRoutes } from './routes/gmail.js';
import { inboxRoutes } from './routes/inbox.js';
import { newsletterAboutRoutes } from './routes/newsletter-about.js';
import { notificationsRoutes } from './routes/notifications.js';
import { recommendationsRoutes } from './routes/recommendations.js';
import { statsRoutes } from './routes/stats.js';
import { intelligenceRoutes } from './routes/intelligence.js';
import { sourcesRoutes } from './routes/sources.js';
import { subscriptionsRoutes } from './routes/subscriptions.js';
import { stacksRoutes } from './routes/stacks.js';
import { stackReviewRoutes } from './routes/stack-reviews.js';
import { statsHeatmapRoutes } from './routes/stats-heatmap.js';
import { alternativesRoutes } from './routes/alternatives.js';
import { askRoutes } from './routes/ask.js';
import { askMemoryRoutes } from './routes/ask-memory.js';
import { clipsRoutes } from './routes/clips.js';
import {
  createSubscribeQueue,
  createIssueHydrateQueue,
  issueHydrateJobId,
} from './workers/queues.js';
import { extensionRoutes } from './routes/extension.js';
import { notifyUserOfNewIssue } from './services/web-push-service.js';
import { ingestionJobIdFor } from './services/email/inbound-sweeper.js';
import { createIssueIndexHook } from './services/typesense/index.js';
import { adminDeliveryMetricsRoutes } from './routes/admin/delivery-metrics.js';
import { adminMailDeliveryRoutes } from './routes/admin/mail-delivery.js';
import { adminEditorialRoutes } from './routes/admin/editorial.js';
import { adminFeedbackRoutes } from './routes/admin/feedback.js';
import { adminInboundRoutes } from './routes/admin/inbound.js';
import { adminSendersRoutes } from './routes/admin/senders.js';
import { inboundProviderStatus } from './services/email/inbound-adapters.js';
import { createRejectionCounters } from './services/email/inbound-rejection.js';
import { feedbackRoutes } from './routes/feedback.js';
import { publisherRequestRoutes } from './routes/publisher-request.js';
import { publisherClaimRoutes } from './routes/publisher-claim.js';
import type { TxtResolver } from './services/publisher-claim/verify.js';
import { newsletterRequestRoutes } from './routes/newsletter-request.js';
import { adminNewsletterRequestRoutes } from './routes/admin/newsletter-requests.js';
import { shareRoutes } from './routes/share.js';
import { inboundEmailRoutes } from './routes/webhooks/inbound-email.js';
import { postmarkInboundRoutes } from './routes/webhooks/postmark-inbound.js';
import { importEmlRoutes } from './routes/import-eml.js';
import { postmarkEventsRoutes } from './routes/webhooks/postmark-events.js';
import { unsubscribeRoutes } from './routes/unsubscribe.js';
import { createR2Signer, ensureBucket, type SignedUrlSigner } from './services/r2.js';
import { selectEmailTransport, type EmailTransport } from './services/email-transport.js';
import { proxyImageRoutes } from './routes/proxy-image.js';
import { cspReportRoutes } from './routes/csp-report.js';
import { logoRoutes } from './routes/logo.js';
import {
  createEmailIngestionQueue,
  createEmailSendQueue,
  createUnsubCheckQueue,
  createUnsubPlaywrightQueue,
} from './workers/queues.js';
import { redisConnectionOptions } from './workers/redis-connection.js';
import type { UnsubscribeCascadeDeps } from './routes/subscriptions.js';
import type { DnsLookup } from './services/url-guard.js';

export interface BuildServerOptions {
  config: Config;
  prisma?: PrismaClient;
  signer?: SignedUrlSigner;
  /** Override the inbound-ingestion enqueue hop (tests, custom wiring). */
  enqueueIngestion?: (rawInboundEmailId: string) => Promise<void>;
  /** Inject unsubscribe-cascade queues (tests). */
  unsubscribe?: UnsubscribeCascadeDeps;
  /** Override the newsletter feed fetch used by /subscriptions/materialize (tests). */
  seedFetch?: typeof fetch;
  /** Override the page fetch behind `POST /clips/by-url` (tests). */
  clipFetch?: typeof fetch;
  /** Override the SSRF-guard DNS resolver for /subscriptions/materialize (tests). */
  seedDnsLookup?: DnsLookup;
  /**
   * Publisher domain-claim verification. `resolveTxt` is the DNS seam: real
   * `dns.resolveTxt` in production, a fixed zone in tests, so no test depends on
   * the internet and the production path is genuinely DNS.
   */
  publisherClaim?: { resolveTxt?: TxtResolver } | undefined;
  /** Override the search-service publisher-signup bridge call (tests). */
  signupFetch?: typeof fetch;
  /** Override the Anthropic call behind stack reviews (tests). */
  stackReviewFetch?: typeof fetch;
  /**
   * Override the outbound email transport (tests). Production selects it from
   * config; tests inject one that reports `delivers: true` so they can exercise
   * flows that now refuse to run against the logging stub.
   */
  emailTransport?: EmailTransport;
}

export async function buildServer(opts: BuildServerOptions): Promise<FastifyInstance> {
  const { config } = opts;
  initObservability(config);
  const r2Config = {
    accountId: config.R2_ACCOUNT_ID,
    accessKeyId: config.R2_ACCESS_KEY_ID,
    secretAccessKey: config.R2_SECRET_ACCESS_KEY,
    bucket: config.R2_BUCKET,
    endpoint: config.R2_ENDPOINT,
  };
  const signer = opts.signer ?? createR2Signer(r2Config);

  const app = Fastify({
    logger: createLoggerOptions(config),
    genReqId: () => randomUUID(),
    // Railway terminates TLS at its edge, so without this `request.ip` is the
    // proxy's address for every single request — which silently collapses every
    // IP-keyed rate limiter into one global bucket and makes request logs
    // useless for tracing a source.
    //
    // The hop count is the whole point: `true` means "trust every hop", which
    // walks the entire X-Forwarded-For chain and hands back the *leftmost*
    // entry — a value the caller writes. That turns `request.ip` into
    // attacker-controlled input, and every limiter keyed on it (auth login,
    // register, forgot-password, waitlist, inbound webhook) into a no-op: rotate
    // the header, get a fresh bucket. `trustOneProxyHop` trusts exactly the one
    // Railway edge in front of us and yields the address that edge observed.
    //
    // It must stay the function form — the bare number `1` is silently ignored
    // by Fastify 5.12's resolver. See `trust-proxy.ts` for the measurement.
    trustProxy: config.NODE_ENV === 'production' ? trustOneProxyHop : false,
    // Reclaim sockets held open without finishing a request. Node's default
    // `headersTimeout` (60s) already bounds the slow-*header* attack, but the
    // body phase was unbounded: declare `Content-Length: 1000000`, dribble a
    // byte a minute, and the socket plus its handler are yours indefinitely.
    // Generous enough for a slow mobile .eml upload; `/ask` streams its SSE
    // response with a heartbeat so an idle model doesn't trip connectionTimeout.
    requestTimeout: 30_000,
    connectionTimeout: 60_000,
    keepAliveTimeout: 30_000,
  });

  // Created *after* the app so it can be given the app's logger. Without one,
  // `db.ts` still emits query/info/warn/error as events with nothing listening,
  // so every Prisma warning and error was silently discarded in production.
  const prisma = opts.prisma ?? createPrismaClient({ logger: app.log as never });

  // Dev/MinIO: ensure the issues bucket exists (best-effort, non-blocking) so
  // web-clip uploads don't 404 on a fresh local store. No-op against R2.
  if (config.R2_ENDPOINT && !opts.signer) {
    void ensureBucket(r2Config, { logger: app.log });
  }

  await app.register(fastifyCookie, {
    secret: config.JWT_SECRET,
  });

  await app.register(fastifyCors, {
    origin: config.WEB_ORIGIN,
    credentials: true,
    // @fastify/cors defaults omit PUT/PATCH/DELETE from preflight responses;
    // the web app uses all of them (avatar, onboarding, admin editorial).
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  // Baseline security headers on every response (HSTS, nosniff, frame-deny, …).
  registerSecurityHeaders(app);

  // Burst ceilings, before anything expensive. Registered ahead of the auth
  // plugin on purpose: that plugin's preHandler hits Postgres for every request
  // carrying a token, so a flood must be turned away before it gets there.
  registerRateLimit(app, { config, assertRoutesExist: true });

  registerErrorHandler(app, { isProd: config.NODE_ENV === 'production' });

  await registerAuthPlugin(app, {
    prisma,
    sessionKeys: config,
    cookieName: SESSION_COOKIE_NAME,
  });

  await app.register(healthRoutes({ prisma }));
  await app.register(geoRoutes);
  // CSP violation collector. Unauthenticated by necessity — the browser sends
  // these, not the app — so it carries its own body cap and fixed-window
  // limiter, and redacts share tokens out of the URIs before logging.
  await app.register(cspReportRoutes);
  await app.register(logoRoutes({ prisma }));
  const emailTransport = opts.emailTransport ?? selectEmailTransport(config, app.log);
  await app.register(authRoutes({ prisma, config, emailTransport, signer }));
  await app.register(digestRoutes({ prisma, config }));
  await app.register(
    issuesRoutes({
      prisma,
      signer,
      htmlUrlTtlSeconds: config.ISSUE_HTML_URL_TTL_SECONDS,
      webOrigin: config.WEB_ORIGIN,
      config,
    }),
  );
  await app.register(newsletterAboutRoutes());
  await app.register(gmailRoutes({ prisma, config }));
  // Unsubscribe cascade queues: real Redis-backed queues outside tests,
  // unless injected. Without them the cascade endpoint returns 503.
  let unsubscribe = opts.unsubscribe;
  const ownedQueues: { close(): Promise<void> }[] = [];
  if (!unsubscribe && config.NODE_ENV !== 'test') {
    const connection = redisConnectionOptions(config.REDIS_URL);
    const emailSendQueue = createEmailSendQueue(connection);
    const unsubCheckQueue = createUnsubCheckQueue(connection);
    const playwrightQueue = createUnsubPlaywrightQueue(connection);
    ownedQueues.push(emailSendQueue, unsubCheckQueue, playwrightQueue);
    unsubscribe = { emailSendQueue, unsubCheckQueue, playwrightQueue };
  }

  /**
   * Producer side of `subscribe.provision`. This is what makes a tap reach a
   * publisher.
   *
   * Without it `subscribeUserToSource` minted an alias, wrote a subscription
   * row, and stopped — the reader saw a subscription and no publisher had ever
   * heard of them. Verified in production on bitsaboutmoney.com: the tap left
   * the row at REQUESTED with no events and no mail, and the signup only
   * happened when a browser was driven at it by hand.
   *
   * Skipped under NODE_ENV=test, where the manager records state without
   * enqueueing, so the suite needs no Redis.
   */
  let subscribeQueue: ReturnType<typeof createSubscribeQueue> | undefined;
  let hydrateQueue: ReturnType<typeof createIssueHydrateQueue> | undefined;
  if (config.NODE_ENV !== 'test') {
    subscribeQueue = createSubscribeQueue(redisConnectionOptions(config.REDIS_URL));
    ownedQueues.push(subscribeQueue);
    // Subscribing seeds up to 8 feed items inline, and any of them may be an
    // excerpt. The fetch itself belongs to the worker — this side only says
    // "this one needs the real article".
    hydrateQueue = createIssueHydrateQueue(redisConnectionOptions(config.REDIS_URL));
    ownedQueues.push(hydrateQueue);
  }

  /**
   * Hand a seeded excerpt to the hydration queue.
   *
   * Undefined outside production (and in tests) is a correct configuration, not
   * a broken one: the row is stored `PENDING`, which advertises no read time
   * and renders as a link, and `scripts/hydrate-thin-issues.ts` sweeps it up
   * later. The degraded mode is "hydrated late", never "mislabelled".
   */
  // Bound to a const: narrowing a `let` does not survive into a closure, so
  // `hydrateQueue.add` inside the callback would be a possibly-undefined access.
  const boundHydrateQueue = hydrateQueue;
  const onThinIssueStored = boundHydrateQueue
    ? (issueId: string): void => {
        void boundHydrateQueue
          .add('hydrate', { issueId }, { jobId: issueHydrateJobId(issueId) })
          .catch((err: unknown) => {
            app.log.warn({ err, issueId }, 'could not enqueue article hydration');
          });
      }
    : undefined;

  await app.register(notificationsRoutes({ prisma, config }));
  await app.register(inboxRoutes({ prisma }));
  await app.register(recommendationsRoutes({ prisma, config }));
  await app.register(statsRoutes({ prisma }));
  await app.register(intelligenceRoutes({ prisma, config }));
  await app.register(
    sourcesRoutes({
      prisma,
      config,
      signer,
      proxyBase: config.API_PUBLIC_URL,
      ...(unsubscribe ? { unsubscribe } : {}),
      ...(opts.seedFetch ? { seedFetch: opts.seedFetch } : {}),
      ...(opts.seedDnsLookup ? { seedDnsLookup: opts.seedDnsLookup } : {}),
      ...(opts.signupFetch ? { signupFetch: opts.signupFetch } : {}),
      ...(subscribeQueue ? { subscribeQueue } : {}),
      ...(onThinIssueStored ? { onThinIssueStored } : {}),
    }),
  );
  await app.register(
    subscriptionsRoutes({
      prisma,
      config,
      signer,
      proxyBase: config.API_PUBLIC_URL,
      ...(unsubscribe ? { unsubscribe } : {}),
      ...(opts.seedFetch ? { seedFetch: opts.seedFetch } : {}),
      ...(opts.seedDnsLookup ? { seedDnsLookup: opts.seedDnsLookup } : {}),
      ...(opts.signupFetch ? { signupFetch: opts.signupFetch } : {}),
      ...(subscribeQueue ? { subscribeQueue } : {}),
      ...(onThinIssueStored ? { onThinIssueStored } : {}),
    }),
  );
  await app.register(
    stacksRoutes({
      prisma,
      config,
      signer,
      proxyBase: config.API_PUBLIC_URL,
      webOrigin: config.WEB_ORIGIN,
      ...(opts.seedFetch ? { seedFetch: opts.seedFetch } : {}),
      ...(opts.seedDnsLookup ? { seedDnsLookup: opts.seedDnsLookup } : {}),
    }),
  );
  await app.register(
    stackReviewRoutes({
      prisma,
      config,
      signer,
      ...(opts.stackReviewFetch ? { fetchImpl: opts.stackReviewFetch } : {}),
    }),
  );
  await app.register(statsHeatmapRoutes({ prisma, config }));
  await app.register(alternativesRoutes({ prisma, config }));
  await app.register(askRoutes({ prisma, config, signer }));
  await app.register(askMemoryRoutes({ prisma }));

  // A new edition fires a push notification and gets indexed into Typesense.
  // The index hook is a no-op unless TYPESENSE_* is configured, so this is safe
  // for deploys without Typesense; both are best-effort and never block creation.
  const indexIssueOnCreate = createIssueIndexHook({ prisma, config, signer, logger: app.log });
  const onIssueCreated = (userId: string, issueId: string) => {
    void indexIssueOnCreate(issueId);
    return notifyUserOfNewIssue({ prisma, config }, userId);
  };

  await app.register(
    clipsRoutes({
      prisma,
      signer,
      proxyBase: config.API_PUBLIC_URL,
      onIssueCreated,
      ...(opts.clipFetch ? { fetchImpl: opts.clipFetch } : {}),
    }),
  );
  await app.register(extensionRoutes({ prisma }));
  await app.register(adminDeliveryMetricsRoutes({ prisma }));
  // The OUTBOUND half of the same question. `/admin/delivery-metrics` reports
  // what publishers delivered to readers; this reports whether the mail we send
  // arrives. The queue is passed where it exists — `null` counts mean "not
  // wired in this process", which is not the same answer as zero.
  await app.register(
    adminMailDeliveryRoutes({
      prisma,
      ...(unsubscribe?.emailSendQueue ? { emailSendQueue: unsubscribe.emailSendQueue } : {}),
      transportConfigured: isPostmarkConfigured(config),
      // The same predicate `/webhooks/postmark/events` 503s on, so the two can
      // never disagree about whether events are being recorded.
      eventWebhookConfigured: Boolean(config.POSTMARK_WEBHOOK_SECRET),
    }),
  );
  await app.register(adminEditorialRoutes({ prisma }));
  await app.register(adminSendersRoutes({ prisma, config }));
  await app.register(
    feedbackRoutes({
      prisma,
      emailTransport,
      fromAddress: config.EMAIL_FROM_ADDRESS,
      inboxAddress: config.FEEDBACK_INBOX_ADDRESS,
    }),
  );
  // The publisher opt-out. Unauthenticated by design — see the route file.
  await app.register(
    publisherRequestRoutes({
      prisma,
      emailTransport,
      fromAddress: config.EMAIL_FROM_ADDRESS,
      inboxAddress: config.FEEDBACK_INBOX_ADDRESS,
    }),
  );
  // Proving control of a domain. Unauthenticated for the same reason the opt-out
  // above is: a publisher proving they own their own domain should not need an
  // account with us first. The security is in services/publisher-claim/.
  await app.register(
    publisherClaimRoutes({
      prisma,
      ...(opts.publisherClaim?.resolveTxt ? { resolveTxt: opts.publisherClaim.resolveTxt } : {}),
    }),
  );
  await app.register(adminFeedbackRoutes({ prisma }));
  await app.register(newsletterRequestRoutes({ prisma }));
  await app.register(adminNewsletterRequestRoutes({ prisma }));
  await app.register(
    shareRoutes({
      prisma,
      signer,
      webOrigin: config.WEB_ORIGIN,
      htmlUrlTtlSeconds: config.ISSUE_HTML_URL_TTL_SECONDS,
      emailTransport: selectEmailTransport(config, app.log),
      emailFromAddress: 'shares@nevarroapp.com',
      onIssueCreated,
    }),
  );
  // Inbound ingestion queue: real Redis-backed queue outside tests, unless
  // the caller injects its own enqueue hook. Tests never touch Redis.
  let ingestionQueue: ReturnType<typeof createEmailIngestionQueue> | undefined;
  let enqueueIngestion = opts.enqueueIngestion;
  if (!enqueueIngestion && config.NODE_ENV !== 'test') {
    ingestionQueue = createEmailIngestionQueue(redisConnectionOptions(config.REDIS_URL));
    const queue = ingestionQueue;
    enqueueIngestion = async (rawInboundEmailId: string) => {
      // Same trick as the insights queue: a stable job id makes a duplicate
      // enqueue a no-op while the job is live or retained. It is the cheapest
      // and outermost of four layers — jobId, then the `message_key` unique,
      // then the worker's `processedAt` guard, then `contentHash` on the issue
      // — and deliberately not the load-bearing one, because `email.ingest`
      // keeps only the last 1000 completed jobs, after which the id is free
      // again.
      // Built by `ingestionJobIdFor` rather than inlined: the sweeper computes
      // the same id to decide whether a row is already queued, and this used to
      // be a second copy of that template. Both copies used a ':' separator,
      // which BullMQ rejects unless the id splits into exactly three parts, so
      // every enqueue threw and inbound mail was stored but never processed.
      // One definition now; pinned by tests/queue-job-ids.test.ts.
      await queue.add(
        'process-inbound-email',
        { rawInboundEmailId },
        { jobId: ingestionJobIdFor(rawInboundEmailId) },
      );
    };
  }

  // One counter set across both inbound URLs, so `GET /admin/inbound` reports
  // one set of numbers regardless of which one the mail came in on.
  const rejectionCounters = createRejectionCounters();

  // Which inbound providers are open, said once at boot. An unset credential
  // closes a provider silently — the adapter just 401s — so the state that
  // costs a whole newsletter is otherwise invisible until someone asks.
  app.log.info(
    { providers: inboundProviderStatus(config), declared: config.INBOUND_PROVIDERS },
    'inbound providers',
  );

  await app.register(
    postmarkInboundRoutes({
      prisma,
      config,
      rejectionCounters,
      ...(enqueueIngestion ? { enqueueIngestion } : {}),
    }),
  );
  // Provider-agnostic inbound (Postmark / Mailgun / SES / Cloudflare). Shares the intake
  // above; the Postmark URL stays live so production needs no cutover.
  await app.register(
    inboundEmailRoutes({
      prisma,
      config,
      rejectionCounters,
      ...(enqueueIngestion ? { enqueueIngestion } : {}),
    }),
  );
  await app.register(adminInboundRoutes({ prisma, config, counters: rejectionCounters }));
  await app.register(
    importEmlRoutes({ prisma, ...(enqueueIngestion ? { enqueueIngestion } : {}) }),
  );
  await app.register(postmarkEventsRoutes({ prisma, config }));
  await app.register(unsubscribeRoutes({ prisma, config }));
  await app.register(proxyImageRoutes());

  app.addHook('onClose', async () => {
    await ingestionQueue?.close();
    await Promise.all(ownedQueues.map((queue) => queue.close()));
    if (!opts.prisma) {
      await prisma.$disconnect();
    }
  });

  return app;
}
