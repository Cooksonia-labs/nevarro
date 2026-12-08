import { z } from 'zod';
import { parseSigningKey } from './utils/tokens.js';

const ConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  // F-8: an EC P-256 private key (PEM; `\n`-escaped on one line is fine). When
  // set, sessions are signed ES256 and the search service verifies them with
  // the public half alone (`pnpm --filter @nevarro/api jwt-keygen`). Unset
  // keeps HS256 under JWT_SECRET, as before.
  JWT_SIGNING_KEY: z.string().optional(),
  // Whether HS256 tokens are still *accepted*. On during the rollout so nobody
  // is signed out; turned off once the search service has dropped JWT_SECRET
  // and the longest-lived HS256 token has expired. Union-parsed, never
  // `z.coerce.boolean()` (see INSIGHTS_ENABLED: coercion reads "false" as on).
  JWT_ACCEPT_HS256: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .default(true),
  COOKIE_DOMAIN: z.string().default('localhost'),
  COOKIE_SECURE: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .default(false),
  WEB_ORIGIN: z.string().url(),
  POSTMARK_INBOUND_SECRET: z.string().min(1),
  // Inbound routing model (default: "master").
  //  - "master": editions land at a single shared ingest address; ingestion
  //    routes by *sender* only, storing one global issue per edition and
  //    fanning the new-edition signal out to that sender's subscribers.
  //  - "forwarding": legacy — each edition is addressed to a user's personal
  //    `u-xxxx@in.nevarroapp.com` delivery address; ingestion routes by that
  //    address and auto-subscribes the recipient. Retained for migration; the
  //    per-user `flimsiAddress` column is kept so this path still works.
  INGEST_MODE: z.enum(['forwarding', 'master']).default('master'),
  // Domain that newly minted account inbound addresses are formatted against
  // (`u-xxxxxxxx@<INBOUND_DOMAIN>`). A minting input only — never a routing
  // filter. Addresses already in the wild span more than one domain (accounts
  // predating the Nevarro rename still hold `@in.flimsi.app`), and mail sent to
  // those must keep resolving, so the resolver matches on the stored address
  // and never checks the domain against this value.
  INBOUND_DOMAIN: z.string().min(1).default('in.nevarroapp.com'),
  // Mailgun inbound: the HMAC signing key from the Mailgun dashboard. Unset
  // means `POST /api/email/inbound?provider=mailgun` always 401s, so an
  // unconfigured provider can never be used as an unauthenticated write path.
  MAILGUN_SIGNING_KEY: z.string().min(1).optional(),
  // AWS SES inbound. SNS HTTP subscriptions can't send custom headers, so the
  // credential rides in the subscription URL:
  //   .../api/email/inbound?provider=ses&token=$SES_INBOUND_SECRET
  // Unset means the SES provider is closed. It deliberately is NOT the topic
  // ARN: that's a semi-public identifier, and it arrives in a body the caller
  // writes — an identifier an attacker can type is not a credential.
  SES_INBOUND_SECRET: z.string().min(16).optional(),
  // The SNS topic allowed to post to us, checked as a second factor after the
  // secret above. Optional; the secret is what actually authenticates.
  SES_INBOUND_TOPIC_ARN: z.string().min(1).optional(),
  // Cloudflare Email Workers inbound. The worker (`services/email-worker`)
  // relays the raw message on the `x-nevarro-inbound-token` header. Unlike SNS
  // a Worker can set headers, so the credential does not have to ride in the
  // URL the way SES's does. Unset means the cloudflare provider is closed.
  CLOUDFLARE_INBOUND_SECRET: z.string().min(16).optional(),
  // Burst ceiling on the inbound webhook, per provider + client IP, per minute.
  // Checked *after* the shared-secret/signature check so a flood of forged
  // requests can't lock out a legitimate provider burst.
  INBOUND_RATE_PER_MINUTE: z.coerce.number().int().positive().default(600),
  // Which providers this deploy actually expects mail through. A *declaration*,
  // not a switch: every adapter stays registered and every one stays closed
  // without its own credential. It exists so that naming a provider whose
  // credential is unset is a boot failure instead of a silent 401 on every
  // delivery — see the check in `assertProductionReady`.
  INBOUND_PROVIDERS: z
    .string()
    .default('postmark')
    .transform((raw) =>
      raw
        .split(',')
        .map((entry) => entry.trim().toLowerCase())
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(['postmark', 'mailgun', 'ses', 'cloudflare'])).min(1)),
  // Ceiling on how many *rejected* deliveries get a durable row per provider per
  // minute. Rejections are recorded so a lost edition leaves a trace; the cap is
  // what stops one stuck sender turning that audit trail into table growth.
  INBOUND_REJECT_RECORD_PER_MINUTE: z.coerce.number().int().positive().default(20),
  // Whether a subscribe mints a per-source plus-addressed ingest alias
  // (`u-xxxx+stratechery@in.nevarroapp.com`) to sign up with. Aliases make
  // inbound mail attributable to one subscription rather than just a user.
  //  - "plus" (default): mint them.
  //  - "off": don't. Set this if a publisher population rejects `+` addresses;
  //    routing simply falls back to matching on sender, as it does today.
  // Either way an alias is an optimisation, never a requirement.
  INGEST_ALIAS_MODE: z.enum(['plus', 'off']).default('plus'),
  // Burst limits on the unauthenticated auth surface, which had none. Tunable
  // without a deploy because the right ceiling depends on traffic shape — and
  // because the test suite legitimately registers many accounts from one IP.
  //
  // These are burst controls, per-instance and reset on deploy (see
  // `utils/fixed-window.ts`), deliberately not a durable ceiling: a Redis
  // dependency on the login path is a worse trade than an imperfect window.
  AUTH_LOGIN_PER_MINUTE: z.coerce.number().int().positive().default(10),
  AUTH_REGISTER_PER_HOUR: z.coerce.number().int().positive().default(20),
  AUTH_FORGOT_PASSWORD_PER_HOUR: z.coerce.number().int().positive().default(5),
  // Bounds token *guessing*. `resetPassword` checks the token before it hashes
  // anything, so a wrong guess is one indexed lookup rather than an argon2id
  // run — the cost being metered here is attempts, not CPU. A real user needs
  // two or three; anything past that is someone spraying candidate tokens.
  AUTH_RESET_PASSWORD_PER_HOUR: z.coerce.number().int().positive().default(10),
  AUTH_WAITLIST_PER_HOUR: z.coerce.number().int().positive().default(20),
  // Blanket burst ceilings, per client IP per minute, applied by
  // `plugins/rate-limit.ts` before anything else touches the request. The
  // targeted limits above defend specific abuse paths; these defend the other
  // ~120 routes, which had nothing at all — including the per-request session
  // lookup in `plugins/auth.ts`, which hits Postgres for any request carrying a
  // token, valid or not.
  //
  // GLOBAL is deliberately loose: it should be invisible to a real user (and to
  // the provider bursts on the inbound webhook, which is exempt anyway) and only
  // bite a flood. PUBLIC is the tighter ceiling for the unauthenticated routes
  // that cost us egress or CPU per call — see PUBLIC_RATE_LIMIT_PREFIXES.
  //
  // Numbers, not a boolean toggle: `z.coerce.boolean()` makes the string "false"
  // truthy, which has already inverted two flags in this file. Setting a ceiling
  // absurdly high is the off switch — that is exactly what the test config does.
  // ASSET covers /proxy/image + /logo, which fan out per page view — one edition
  // can pull dozens of images — so its ceiling is far above PUBLIC by necessity.
  // The real defence on those two is per-response (byte caps, fetch timeouts,
  // the in-process logo cache); this is a backstop, not the front line.
  RATE_LIMIT_GLOBAL_PER_MINUTE: z.coerce.number().int().positive().default(600),
  RATE_LIMIT_PUBLIC_PER_MINUTE: z.coerce.number().int().positive().default(60),
  RATE_LIMIT_ASSET_PER_MINUTE: z.coerce.number().int().positive().default(300),
  // Per-user daily ceiling on new subscriptions. Durable (counted in Postgres),
  // so it survives restarts — the companion burst limit is in-process.
  SUBSCRIBE_DAILY_LIMIT: z.coerce.number().int().positive().default(100),
  // Burst ceiling on subscribes, per user per minute. In-process (resets on
  // deploy); the durable ceiling is SUBSCRIBE_DAILY_LIMIT above. The two defend
  // different things — hammering vs. slow-drip abuse across restarts.
  //
  // Config rather than a constant because it now sits on the **first-run path**.
  // Onboarding's starter suggestions and Discover both subscribe through the
  // manager, so a number tuned for one grid is suddenly the thing standing
  // between a new user and a populated inbox. 30/min keeps the anti-scripting
  // property with room for someone working quickly through a list; a bad guess
  // here should be a variable change, not a deploy.
  SUBSCRIBE_BURST_PER_MINUTE: z.coerce.number().int().positive().default(30),
  // How often the API and worker log a `memory_snapshot` line. 0 (the default)
  // turns it off, so dev and tests are unaffected; production sets it and gets a
  // heap trend to read a slow leak against. Non-negative rather than positive
  // precisely so 0 is expressible as "off".
  MEMORY_REPORT_INTERVAL_MS: z.coerce.number().int().nonnegative().default(0),
  // Base URL of the Python search service, for the server-to-server publisher
  // signup bridge (`services/subscriptions/provider-signup.ts`). Unset means no
  // provider signup is attempted — subscribes still work via RSS + the
  // verification handoff. Note this is the *server's* view of the service;
  // `VITE_SEARCH_URL` is the browser's and may differ.
  SEARCH_SERVICE_URL: z.string().url().optional(),
  // Sentinel name used when subscribing to senders via the master ingest
  // address. Newsletters greet this name in the shared global body; when a body
  // is served we swap it for the reading user's display name (falling back to
  // "there"). Optional — unset makes personalization a no-op. Use a first name
  // deliberately unlikely to occur naturally in newsletter copy.
  SENTINEL_FIRST_NAME: z.string().min(1).optional(),
  SENTINEL_LAST_NAME: z.string().min(1).optional(),
  R2_ACCOUNT_ID: z.string().min(1),
  R2_ACCESS_KEY_ID: z.string().min(1),
  R2_SECRET_ACCESS_KEY: z.string().min(1),
  R2_BUCKET: z.string().min(1),
  // Optional S3 endpoint override. Set to a local MinIO (e.g.
  // http://localhost:9000) for dev so issue bodies are stored/served locally;
  // unset in prod to use Cloudflare R2's `<account>.r2.cloudflarestorage.com`.
  R2_ENDPOINT: z.string().url().optional(),
  ISSUE_HTML_URL_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  // Google OAuth ("Sign in with Google"). Optional so the API still boots
  // without Google configured; /auth/google returns 503 until these are set.
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  GOOGLE_REDIRECT_URI: z.string().url().default('http://localhost:3000/auth/google/callback'),
  // Read-only Gmail import ("move my subscriptions in"). Reuses the Google
  // client id/secret; only the redirect differs. /auth/gmail/* 503s until set.
  GMAIL_REDIRECT_URI: z.string().url().default('http://localhost:3000/auth/gmail/callback'),
  // Sign in with Apple. Optional; /auth/apple returns 503 until configured.
  // The client secret is a JWT signed with the .p8 key (ES256) at request time
  // — there is no static Apple secret. Apple requires a public HTTPS Return URL.
  APPLE_SERVICES_ID: z.string().min(1).optional(),
  APPLE_TEAM_ID: z.string().min(1).optional(),
  APPLE_KEY_ID: z.string().min(1).optional(),
  // Provide the .p8 key inline (APPLE_PRIVATE_KEY, newlines as \n) or by path
  // (APPLE_PRIVATE_KEY_PATH). The .p8 file must stay gitignored.
  APPLE_PRIVATE_KEY: z.string().min(1).optional(),
  APPLE_PRIVATE_KEY_PATH: z.string().min(1).optional(),
  APPLE_REDIRECT_URI: z.string().url().optional(),
  // Postmark outbound email. Optional so the API boots without it — the
  // send path falls back to the logging transport until the token is set.
  POSTMARK_SERVER_TOKEN: z.string().min(1).optional(),
  // Message stream to send on (Postmark defaults transactional sends to
  // "outbound"). Override for a broadcast stream when digests land.
  POSTMARK_MESSAGE_STREAM: z.string().min(1).default('outbound'),
  // Default From for app-sent mail. Accepts "Name <addr>" or a bare address,
  // so it is validated as a non-empty string rather than a strict email.
  EMAIL_FROM_ADDRESS: z.string().min(1).default('Nevarro <hello@nevarroapp.com>'),
  // Private inbox that product feedback is forwarded to. Optional: unset means
  // submissions are stored (and visible at /admin/feedback) but no mail is
  // attempted, so the feature ships before the address exists.
  FEEDBACK_INBOX_ADDRESS: z.string().min(1).optional(),
  // Shared secret for the Postmark *outbound* event webhook (delivery /
  // bounce / spam). Optional; the events route returns 503 until set. May
  // reuse POSTMARK_INBOUND_SECRET or be distinct.
  POSTMARK_WEBHOOK_SECRET: z.string().min(1).optional(),
  // HMAC secret for signed one-click unsubscribe links. Optional; the
  // unsubscribe route returns 503 until set. Use a long random value.
  EMAIL_UNSUBSCRIBE_SECRET: z.string().min(32).optional(),
  // Tier 3 of the unsubscribe cascade: drive a real headless Chromium through
  // the publisher's own unsubscribe page and click the buttons.
  //
  // Off by default, and the default is the point. This used to run
  // automatically — twice over, from two call sites — whenever tiers 1 and 2
  // failed, so an account could send an unattended bot clicking through a
  // third party's web forms with nobody having asked for it. That is a
  // terms-of-service problem for the publisher and an anti-bot problem for us.
  //
  // Even with this ON, nothing escalates on its own: a reader has to ask, per
  // attempt, via POST /subscriptions/:id/unsubscribe/finish. This flag is the
  // operator's kill switch over that consent, not a return to automation —
  // turning it off makes the endpoint 503 rather than re-enabling the sweep.
  UNSUB_BROWSER_ENABLED: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .default(false)
    .transform((v) => v === true || v === 'true'),
  // Public base URL of this API (no trailing slash), used when generated
  // content must reference the API absolutely — e.g. /proxy/image rewrites
  // in sanitized newsletter HTML rendered from the web origin.
  API_PUBLIC_URL: z.string().url().default('http://localhost:3000'),
  // AI voice — issue summaries (Anthropic) + text-to-speech. All optional so the
  // API boots without them; the /summary and /audio routes return 503 until set.
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  // Which Claude surface to call. `anthropic` is the first-party API;
  // `bedrock` is Amazon Bedrock (partner-operated, `anthropic.`-prefixed model
  // ids); `aws` is Claude Platform on AWS (Anthropic-operated, same-day API
  // parity, bare model ids). Both AWS surfaces put the region in the hostname
  // and neither has a default region, so AWS_REGION becomes required with them.
  ANTHROPIC_PROVIDER: z.enum(['anthropic', 'bedrock', 'aws']).default('anthropic'),
  // Bearer credential for the AWS surfaces — a short-term API key or auth
  // token. Takes precedence over ANTHROPIC_API_KEY when set, and opts the
  // request out of SigV4 entirely (two competing credentials on one request is
  // an auth error, not a fallback).
  //
  // Leave it unset to use ordinary AWS credentials instead: requests are then
  // SigV4-signed by `services/ai/sigv4.ts`, with credentials resolved through
  // the standard Node provider chain (env, shared config, SSO, container and
  // IMDS roles).
  ANTHROPIC_AUTH_TOKEN: z.string().min(1).optional(),
  AWS_REGION: z.string().min(1).optional(),
  ANTHROPIC_MODEL: z.string().min(1).default('claude-haiku-4-5-20251001'),
  // Ask assistant — grounded, cited chat over the user's newsletters. Shares
  // ANTHROPIC_API_KEY (the /ask stream returns a warming-up preview until set),
  // but reasons over long retrieved context, so it defaults to a Sonnet-class
  // model rather than the haiku used for voice summaries. Per-user daily cap
  // guards cost.
  ANTHROPIC_ASK_MODEL: z.string().min(1).default('claude-sonnet-5'),
  ASK_DAILY_MESSAGE_LIMIT: z.coerce.number().int().positive().default(50),
  // Ask's outside-the-library grounding: public news feeds blended into
  // `library` answers when the question names a time window. Off by default —
  // it makes Nevarro fetch from hosts we don't control on a user's behalf, and
  // it changes what the assistant is willing to talk about, so it should be a
  // deliberate act rather than something a deploy turns on by surprise.
  //
  // Union-parsed, not `z.coerce.boolean()`, for the reason written above
  // INSIGHTS_ENABLED: coercion runs `Boolean(v)`, so the literal string "false"
  // is truthy and `ASK_NEWS_ENABLED=false` would switch the feature ON.
  ASK_NEWS_ENABLED: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .default(false),
  // Override the committed feed registry. `Name|https://url|topic,topic` per
  // entry, `;`-separated. Empty means use `DEFAULT_NEWS_FEEDS`.
  ASK_NEWS_FEEDS: z.string().optional(),
  // Per-feed budget. Sits inside the answer stream, so it has to be short
  // enough that a dead host doesn't make the reader watch a spinner.
  ASK_NEWS_TIMEOUT_MS: z.coerce.number().int().positive().default(4000),
  // Ceiling on outbound requests per Ask turn, so pasting forty feeds into
  // ASK_NEWS_FEEDS can't turn one question into forty fetches.
  ASK_NEWS_MAX_FEEDS: z.coerce.number().int().positive().default(4),
  // How many news items may enter the blended source list. Kept below the
  // edition limit: the reader's own newsletters are meant to lead the answer.
  ASK_NEWS_MAX_ITEMS: z.coerce.number().int().positive().default(4),
  // Per-edition AI insights (the Intelligence feed). Master switch, off by
  // default: it also needs ANTHROPIC_API_KEY, and turning it on starts spending
  // money per ingested edition, so it should be a deliberate act.
  // Union-parsed rather than `z.coerce.boolean()`: coercion runs `Boolean(v)`,
  // so the literal string "false" is truthy and `INSIGHTS_ENABLED=false` in an
  // env file switched insights ON — the exact opposite of what it reads as, on
  // a flag whose whole job is to stop per-edition spend.
  INSIGHTS_ENABLED: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .default(false),
  // Global ceiling on generations per UTC day, counted in Postgres so it
  // survives restarts. Users can't trigger a generation themselves, so unlike
  // Ask this cap is global rather than per-user.
  INSIGHTS_DAILY_LIMIT: z.coerce.number().int().positive().default(2000),
  // Editions with less readable text than this are skipped rather than
  // summarised — there's nothing to say about a two-line "see you next week".
  INSIGHTS_MIN_BODY_CHARS: z.coerce.number().int().nonnegative().default(400),
  // The daily digest's subject line, written by the model from what actually
  // arrived, instead of the deterministic `New from X, Y and more`.
  //
  // **On by default**, unlike INSIGHTS_ENABLED: this is one short generation
  // per digest actually sent — about one a day — and the point of it is that
  // every reader gets it without an env change. It exists as a flag at all
  // because it writes outbound mail copy, and a bad model day should be
  // switchable off without a redeploy.
  //
  // Union-parsed rather than `z.coerce.boolean()`, for the reason written above
  // INSIGHTS_ENABLED: coercion runs `Boolean(v)`, so `=false` would read as ON.
  // That inversion matters more here, because the flag's whole job is to be the
  // off switch for something reaching real inboxes.
  DIGEST_SUBJECT_AI_ENABLED: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .default(true),
  // A much tighter deadline than AI_REQUEST_TIMEOUT_MS (60s). The digest sweep
  // loops over due readers *sequentially* at concurrency 1 on a 5-minute cron,
  // so inheriting the global budget makes the worst case `dueUsers × 60s` and
  // pushes later readers past their own send slot — which reads as "my digest
  // is late", not "the model is slow".
  //
  // **12s is measured, not guessed.** Against `gemini-3.1-flash-lite` over 14
  // calls: min 420ms, p50 4.3s, p90 9.6s, max 12.7s. The first value tried here
  // was 5000, which sits just above the median and duly sent about half of all
  // digests down the fallback path — a feature that looked finished and worked
  // every other day. Re-measure before lowering it; the honest test is the
  // share of sends that actually carry a model subject, not whether the unit
  // tests pass.
  //
  // That share moves with the provider's load, not just with this number: two
  // samples an hour apart gave 9/10 and 3/5. Treat a single good run as weak
  // evidence. It is not worth chasing upward either — the fallback is a good
  // subject, and a reader waiting 20s for a joke is a worse trade than a plain
  // line that arrives on time. `DIGEST_SUBJECT_SWEEP_BUDGET_MS` is what stops
  // a slow hour from delaying the batch.
  DIGEST_SUBJECT_TIMEOUT_MS: z.coerce.number().int().positive().default(12_000),
  // Wall-clock a single sweep may spend asking for subjects, across all readers.
  //
  // The per-call deadline bounds one reader; this bounds the batch, because the
  // loop is sequential and `dueUsers × 12s` grows without limit. Once the
  // budget is gone the remaining readers get the deterministic subject, which
  // is a good subject — nobody's digest is late because somebody else's was
  // slow. 90s leaves the 5-minute tick most of its headroom.
  DIGEST_SUBJECT_SWEEP_BUDGET_MS: z.coerce.number().int().positive().default(90_000),
  // Which vendor implements the AI provider interface. A *different axis* from
  // ANTHROPIC_PROVIDER above: this picks the vendor, that one picks which
  // Anthropic surface the Anthropic provider talks to. `fake` is the
  // deterministic in-process double for local work, and production refuses it —
  // see assertProductionReady.
  AI_PROVIDER: z.enum(['anthropic', 'gemini', 'fake']).default('anthropic'),
  // Gemini's credential. Optional like every other provider credential: the API
  // must boot with any AI_PROVIDER selected, and an uncredentialled provider
  // degrades to 503 on the AI routes rather than failing at startup.
  // `hasProviderCredential` is what turns this into a runtime gate.
  GEMINI_API_KEY: z.string().min(1).optional(),
  // Master kill switch for every AI surface. Defaults to TRUE, and the
  // predicate below reads `!== false` rather than a truthiness check, both
  // deliberately: apps/api/tsconfig.json includes only src/**, so the
  // hand-written Config literals in tests/helpers/test-server.ts are never
  // typechecked and simply don't carry this key. A truthiness check would read
  // `undefined` there and switch every AI feature off across the whole suite —
  // silently, because "not configured" is an expected state that logs nothing.
  AI_ENABLED: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((v) => v === true || v === 'true')
    .default(true),
  // Fallbacks only — each feature supplies its own model and token cap on the
  // AIRequest, and those win. A global model that outranked ANTHROPIC_MODEL
  // would quietly move the per-edition insights pipeline off Haiku and multiply
  // its cost, against the reasoning written above INSIGHTS_ENABLED. AI_MODEL is
  // read only by a provider with no per-feature model var of its own.
  AI_MODEL: z.string().min(1).optional(),
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(2048),
  AI_TEMPERATURE: z.coerce.number().min(0).max(2).default(0.2),
  // Whole-request deadline. Without one a hung model connection holds a Fastify
  // request (and, for Ask, an open SSE stream) until the socket dies.
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(60_000),
  // TTS is provider-agnostic over an OpenAI-compatible /audio/speech endpoint.
  TTS_API_KEY: z.string().min(1).optional(),
  TTS_BASE_URL: z.string().url().default('https://api.openai.com/v1'),
  TTS_MODEL: z.string().min(1).default('tts-1'),
  TTS_VOICE: z.string().min(1).default('alloy'),
  // Web Push (VAPID) — browser notifications when a new edition arrives and the
  // user is away. Optional so the API boots without them; the /push/web/* routes
  // return 503 and sends no-op until the keypair is set. P-256 keypair: the
  // public key is base64url of the uncompressed point, served at GET /push/web/key.
  VAPID_PUBLIC_KEY: z.string().min(1).optional(),
  VAPID_PRIVATE_KEY: z.string().min(1).optional(),
  VAPID_SUBJECT: z.string().min(1).default('mailto:hello@nevarroapp.com'),
  // Feature gating for paid tiers. Off by default: `requirePlan` becomes a
  // no-op, so every feature stays open to everyone. There is no payment
  // provider wired up at all during beta, so turning this on would strand
  // every user behind an upgrade that cannot happen. Union-parsed, not
  // `z.coerce.boolean`:
  // `Boolean('false')` is true, which would turn gating ON for anyone who
  // wrote PLAN_ENFORCEMENT=false.
  // Always resolves to `false`. There is no billing provider since Stripe was
  // removed, so enforcement cannot be satisfied by anyone — a `true` here can
  // only lock paid features with no way to unlock them.
  //
  // Coerced rather than rejected. This used to be a fatal boot check, which
  // meant a stale `PLAN_ENFORCEMENT=true` left over from the Stripe era took
  // the whole API down on deploy — trading a feature flag nobody wanted for a
  // total outage. The var is still accepted so an existing deployment does not
  // have to be edited before it can boot.
  PLAN_ENFORCEMENT: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform(() => false as const)
    .default(false),
  // Sentry error tracking. Optional so the API boots without it.
  SENTRY_DSN: z.string().min(1).optional(),
  // Typesense search. Optional so the API boots without it; anything that needs
  // Typesense throws a clear error until HOST + API_KEY are set (see
  // services/typesense). HOST + API_KEY have no default (their presence is what
  // "configured" means); PORT/PROTOCOL default to the Typesense norm.
  TYPESENSE_HOST: z.string().min(1).optional(),
  TYPESENSE_PORT: z.coerce.number().int().positive().default(8108),
  TYPESENSE_PROTOCOL: z.enum(['http', 'https']).default('http'),
  TYPESENSE_API_KEY: z.string().min(1).optional(),
});

export type Config = z.infer<typeof ConfigSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = ConfigSchema.safeParse(env);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  for (const problem of crossFieldProblems(result.data)) {
    throw new Error(`Invalid environment configuration:\n  ${problem}`);
  }
  return result.data;
}

/**
 * Checks zod can't express, because they span fields.
 *
 * Deliberately run in **every** environment rather than folded into
 * `assertProductionReady`: a config that cannot produce a valid URL is invalid
 * everywhere, and the alternative is a clean boot followed by a first AI
 * request that resolves `https://bedrock-mantle.undefined.api.aws` — an error
 * that points at DNS instead of at the missing variable.
 */
function crossFieldProblems(config: Config): string[] {
  const problems: string[] = [...sessionKeyProblems(config)];
  if (config.ANTHROPIC_PROVIDER !== 'anthropic' && !config.AWS_REGION) {
    problems.push(
      `AWS_REGION is required when ANTHROPIC_PROVIDER=${config.ANTHROPIC_PROVIDER} — ` +
        'both AWS surfaces put the region in the hostname and neither has a default.',
    );
  }
  // The transport sends one credential or the other, never both; the API
  // rejects a request carrying an api key *and* a bearer token.
  if (config.ANTHROPIC_API_KEY && config.ANTHROPIC_AUTH_TOKEN) {
    problems.push(
      'Set ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN, not both — a request carrying ' +
        'both credentials is rejected as an authentication error.',
    );
  }
  return problems;
}

/**
 * Production deploy guard: `loadConfig` already rejects missing/invalid env, but
 * a deploy can still boot with dev-smelling values that are individually valid
 * (localhost origins, insecure cookies). In production those are almost always a
 * misconfiguration, so fail fast at boot with a clear message rather than ship a
 * broken/insecure instance. No-op outside production.
 */
/**
 * Values shipped in `.env.example` that satisfy the schema but must never reach
 * production. Kept as exact literals so this stays in step with that file —
 * if you change a placeholder there, change it here.
 */
/** Hostnames that mean "this value was copied out of .env.example". */
const LOCAL_HOSTNAMES = ['localhost', '127.0.0.1'] as const;

/** Shipped in `.env.example`; present, valid-looking, and non-functional. */
const PLACEHOLDER_APPLE_SERVICES_ID = 'com.example.nevarro.signin';

const PLACEHOLDER_SECRETS = [
  ['JWT_SECRET', 'replace-me-with-a-32-character-dev-secret'],
  ['POSTMARK_INBOUND_SECRET', 'replace-me'],
  ['POSTMARK_WEBHOOK_SECRET', 'replace-me'],
] as const satisfies ReadonlyArray<readonly [keyof Config, string]>;

/**
 * Session-signing configuration that cannot work (F-8). Checked in every
 * environment by `loadConfig`, not only production: a malformed key would
 * otherwise surface as every login failing, with nothing in the logs.
 */
export function sessionKeyProblems(
  config: Pick<Config, 'JWT_SIGNING_KEY' | 'JWT_ACCEPT_HS256'>,
): string[] {
  const problems: string[] = [];
  const pem = config.JWT_SIGNING_KEY?.trim();
  if (pem) {
    try {
      parseSigningKey(pem);
    } catch (err) {
      problems.push(err instanceof Error ? err.message : String(err));
    }
  } else if (config.JWT_ACCEPT_HS256 === false) {
    problems.push(
      'JWT_ACCEPT_HS256=false needs JWT_SIGNING_KEY: with neither, no session could be verified.',
    );
  }
  return problems;
}

export function assertProductionReady(config: Config): void {
  if (config.NODE_ENV !== 'production') return;
  const problems: string[] = [];
  // Misconfiguration that must be SEEN but must not stop the process. Kept as a
  // separate list from `problems` so the distinction is structural rather than a
  // convention someone has to remember: anything pushed to `problems` refuses to
  // boot, anything pushed here warns and degrades. See the AI provider block.
  const aiWarnings: string[] = [];
  if (!config.COOKIE_SECURE) {
    problems.push('COOKIE_SECURE must be true in production (auth cookies require HTTPS).');
  }
  // `!== 'localhost'` alone passed on an empty string, which is exactly what
  // `.env.example` ships — and an empty COOKIE_DOMAIN means the cookie is set
  // without a domain, silently defeating the check's whole purpose.
  if (config.COOKIE_DOMAIN === 'localhost' || config.COOKIE_DOMAIN.trim() === '') {
    problems.push(
      'COOKIE_DOMAIN is unset or still "localhost" — set it to your production domain.',
    );
  }
  if (config.WEB_ORIGIN.includes('localhost')) {
    problems.push('WEB_ORIGIN points at localhost — set it to the production web origin.');
  }
  if (config.API_PUBLIC_URL.includes('localhost')) {
    problems.push('API_PUBLIC_URL points at localhost — set it to the production API URL.');
  }
  // Placeholders from `.env.example`. These are the dangerous ones, because
  // they *pass* the schema: the example JWT_SECRET is 41 characters, so
  // `min(32)` happily accepts a session-signing key that is published in the
  // repository — and it is shared with the worker and the Python search
  // service, so it forges sessions everywhere.
  for (const [key, placeholder] of PLACEHOLDER_SECRETS) {
    if (config[key] === placeholder) {
      problems.push(`${key} is still the .env.example placeholder — generate a real secret.`);
    }
  }
  // Long enough to not be guessable. POSTMARK_INBOUND_SECRET authenticates the
  // inbound mail webhook; `min(1)` let "replace-me" through, and anyone holding
  // it can post mail into any user's inbox.
  if (config.POSTMARK_INBOUND_SECRET.length < 16) {
    problems.push('POSTMARK_INBOUND_SECRET must be at least 16 characters in production.');
  }

  // The failure this exists for, observed 2026-08-20: CLOUDFLARE_INBOUND_SECRET
  // was unset on the api service, so `cloudflareAdapter.authenticate` returned
  // `secret_unset` and every relayed message got a 401 — while the API booted
  // perfectly clean. The Worker treats 401 as transient, so mail queued on the
  // sending MTA and bounced days later with nothing anywhere saying why.
  //
  // Declaring the provider is what arms this. It cannot break a deploy that
  // hasn't opted in: INBOUND_PROVIDERS defaults to "postmark", whose secret is
  // schema-required, so the loop is unfailable until an operator names another
  // provider — at which point failing fast is precisely what they asked for.
  //
  // Note there is deliberately no length check for the three optional secrets:
  // their schemas are already `.min(16)`, so a short value fails in `loadConfig`
  // before this runs. Postmark needs one only because its schema is `.min(1)`.
  const inboundCredentials: Record<(typeof config.INBOUND_PROVIDERS)[number], string | undefined> =
    {
      postmark: config.POSTMARK_INBOUND_SECRET,
      mailgun: config.MAILGUN_SIGNING_KEY,
      ses: config.SES_INBOUND_SECRET,
      cloudflare: config.CLOUDFLARE_INBOUND_SECRET,
    };
  for (const provider of config.INBOUND_PROVIDERS) {
    if (!inboundCredentials[provider]) {
      problems.push(
        `INBOUND_PROVIDERS names "${provider}" but its credential is unset — ` +
          'every delivery through it would 401 silently.',
      );
    }
  }

  // Outbound sending is the trigger, not the whole story: `POSTMARK_SERVER_TOKEN`
  // is what turns the transport from a logging stub into a real sender, and the
  // moment it does, every digest carries a List-Unsubscribe header pointing at
  // `/unsubscribe`. Without this secret that endpoint answers 503 to everyone.
  //
  // Gmail and Yahoo require bulk senders to honour one-click unsubscribe. A user
  // who wants out, clicks, and gets nothing reports the message as spam instead —
  // which costs the sending domain's reputation, and reputation is far harder to
  // get back than it is to lose. Refusing to boot is the cheaper failure.
  if (config.POSTMARK_SERVER_TOKEN && !config.EMAIL_UNSUBSCRIBE_SECRET) {
    problems.push(
      'EMAIL_UNSUBSCRIBE_SECRET is required whenever POSTMARK_SERVER_TOKEN is set — ' +
        'outbound mail must carry a working one-click unsubscribe, or /unsubscribe 503s ' +
        'and recipients report spam instead.',
    );
  }

  // OAuth redirects default to localhost and are not covered by the
  // API_PUBLIC_URL check above, so a provider configured without them fails at
  // the provider with `redirect_uri_mismatch` — after a completely clean boot.
  //
  // Only checked when the provider is actually configured: an unset client id
  // means those routes 503 regardless, and a stale default is then harmless.
  const oauthRedirects: Array<[enabled: boolean, key: keyof Config]> = [
    [Boolean(config.GOOGLE_CLIENT_ID), 'GOOGLE_REDIRECT_URI'],
    [Boolean(config.GOOGLE_CLIENT_ID), 'GMAIL_REDIRECT_URI'],
    [Boolean(config.APPLE_SERVICES_ID), 'APPLE_REDIRECT_URI'],
  ];
  for (const [enabled, key] of oauthRedirects) {
    const value = config[key];
    if (enabled && typeof value === 'string' && value.includes('localhost')) {
      problems.push(`${key} points at localhost — set it to the production callback URL.`);
    }
  }

  // Half a VAPID key-pair silently disables web push entirely (`getVapid`
  // returns null), so the feature looks configured and does nothing.
  if (Boolean(config.VAPID_PUBLIC_KEY) !== Boolean(config.VAPID_PRIVATE_KEY)) {
    problems.push(
      'VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set together — one alone disables web push silently.',
    );
  }

  // Beta has no payment provider, so gating would lock paid features with no
  // way for anyone to unlock them.
  // Storage and the search service are the two dependencies whose `.env.example`
  // values are real, working localhost URLs rather than obvious placeholders —
  // so they survive a copy-paste into Railway, pass every check above, and the
  // API boots perfectly clean. `R2_ENDPOINT` pointing at a MinIO that isn't
  // there means every issue body read and write silently targets nothing;
  // `SEARCH_SERVICE_URL` resolves to `unavailable` by design, so publisher
  // signup degrades with no error anywhere.
  for (const key of ['R2_ENDPOINT', 'SEARCH_SERVICE_URL'] as const) {
    const value = config[key];
    if (value && LOCAL_HOSTNAMES.some((host) => value.includes(host))) {
      problems.push(
        `${key} points at localhost — unset it in production (R2 uses its own endpoint) or set the real URL.`,
      );
    }
  }

  // The Apple placeholders are a valid-looking bundle id and a valid URL that
  // is not localhost, so they clear every guard and switch Sign in with Apple
  // ON with credentials that cannot work.
  if (config.APPLE_SERVICES_ID === PLACEHOLDER_APPLE_SERVICES_ID) {
    problems.push(
      'APPLE_SERVICES_ID is still the .env.example placeholder — set it or unset it to leave Apple sign-in off.',
    );
  }
  if (config.APPLE_REDIRECT_URI?.includes('your-public-domain')) {
    problems.push(
      'APPLE_REDIRECT_URI is still the .env.example placeholder — set the real callback URL.',
    );
  }

  // ── AI provider: WARN, never fatal ────────────────────────────────────────
  //
  // These two were `problems.push`, and that made an optional summary feature a
  // boot-blocking dependency for outbound mail. `assertProductionReady` is
  // called at boot from `src/index.ts` and `src/workers/index.ts`, and the
  // worker owns every queue: `email.send` (so all outbound mail, including
  // password resets), `email.ingest`, `digest.send` and `issue.hydrate`. A
  // throw here stops all of it.
  //
  // That is not hypothetical. On 2026-10-09 a sibling AI check crash-looped the
  // worker for five hours: no outbound mail, no ingestion, no hydration, and
  // every deploy stuck behind it. Worse, the incident write-up's own recommended
  // mitigation was to UNSET `GEMINI_API_KEY` — which would have tripped the
  // check immediately below and caused the identical outage.
  //
  // Degrading is already implemented and already correct: `hasProviderCredential`
  // reports an uncredentialled provider as having no credential, so Ask,
  // summaries, insights and stack review each answer 503. #642's own better half
  // (`statusForAIErrorCode`) makes that 503 diagnosable rather than a "flaky
  // backend". Nothing here needs a throw to produce the right behaviour — it
  // only needed to be visible, and `problems.push` bought visibility with an
  // outage.
  //
  // DELIBERATELY NARROW. Everything else in this function stays fail-closed:
  // secrets, JWT, cookies, origins, database, the unsubscribe-secret pairing and
  // the placeholder checks all still throw. A credential that governs *auth* or
  // *data* is load-bearing; one that governs an optional text generator is not.
  if (config.AI_PROVIDER === 'fake') {
    // Not merely noisy — `hasProviderCredential` returns true for `fake`, so
    // without this the canned development output would be served to real
    // readers. The warning is the audit trail; `isAiProviderUsable` below is
    // what actually stops it.
    aiWarnings.push(
      'AI_PROVIDER=fake serves canned model output and is a local development double. ' +
        'Every AI surface is disabled in production rather than serving it.',
    );
  }
  if (config.AI_PROVIDER === 'gemini' && !config.GEMINI_API_KEY) {
    aiWarnings.push(
      'AI_PROVIDER=gemini is selected but GEMINI_API_KEY is unset — every AI surface ' +
        'will return 503 until it is set. Outbound mail and ingestion are unaffected.',
    );
  }
  // There was a shape check here — `AIza` followed by url-safe base64 — and it
  // took production down. Google issues keys that do not match it: the live
  // `GEMINI_API_KEY` is 53 characters and contains a dot, and it authenticates
  // (`models.list` 200, and `gemini-3.1-flash-lite:generateContent` returns a
  // completion). The guard read that genuine key as a wrong-vendor paste, and
  // because `assertProductionReady` runs on the worker entrypoint too, and the
  // worker has no healthcheck to hold a crashing deploy back, the sweep that
  // sends every digest and the consumer that sends every email stopped for
  // hours — over a credential that works.
  //
  // Shape heuristics over someone else's credential cannot be boot-blocking.
  // The vendor owns the format and may change or extend it at any time, and the
  // blast radius here is the whole process rather than the feature. The
  // docstring that accompanied the check anticipated exactly this ("a check
  // that rejects a genuine key locks the feature out") and pinned the charset
  // instead of the length, which turned out to be the dimension Google varied.
  //
  // The question it was reaching for — "will this credential actually work?" —
  // has one correct answer and only Google can give it. We already ask: a
  // rejected credential surfaces at call time as a 503 with its own error
  // token, distinct from a throttle or a timeout, which is what makes a bad key
  // diagnosable rather than "flaky backend". That is the durable version of
  // this check and it is already shipped.

  // Emitted BEFORE the throw, so a boot that is going to fail still reports the
  // AI state it degraded to — otherwise the one log line that explains a 503ing
  // Ask surface is lost behind an unrelated fatal error.
  //
  // `console.warn`, not the pino logger: this app never configured logging, so
  // `info()` is discarded and a warning nobody can read is not a warning.
  // Railway captures stderr.
  for (const warning of aiWarnings) {
    console.warn(`[config] ${warning}`);
  }

  if (problems.length > 0) {
    throw new Error(
      `Unsafe production configuration:\n${problems.map((p) => `  ${p}`).join('\n')}`,
    );
  }
}

/**
 * Is the selected AI provider safe to actually CALL in this environment?
 *
 * Separate from `hasProviderCredential`, which asks whether a credential
 * exists. `fake` needs no credential and so reports `true` there, which in
 * production would serve canned development output to real readers — the
 * failure the boot guard used to prevent by refusing to start.
 *
 * Making that refusal non-fatal (so it cannot take outbound mail down with it)
 * means the protection has to live somewhere that is not a throw. This is that
 * place: in production, `fake` is treated as unusable, so every AI surface
 * answers 503 instead of fiction.
 */
export function isAiProviderUsable(config: Config): boolean {
  if (config.NODE_ENV === 'production' && config.AI_PROVIDER === 'fake') return false;
  return true;
}

export function isPostmarkConfigured(config: Config): boolean {
  return Boolean(config.POSTMARK_SERVER_TOKEN);
}

/**
 * Is there *any* credential the Messages transport can authenticate with?
 *
 * `ANTHROPIC_API_KEY` is not the only answer any more: the AWS surfaces
 * authenticate with `ANTHROPIC_AUTH_TOKEN` instead, and `messagesEndpoint`
 * already sends whichever is present. Checking only the key here is how you
 * get a deployment that is credentialled, whose transport is correct, and
 * where every AI feature is nevertheless switched off — /ask streams its
 * warming-up preview forever, /summary and /audio 503, insights never run —
 * with nothing in the logs, because "not configured" is a silent, expected
 * state rather than an error.
 */
export function hasModelCredential(config: Config): boolean {
  return Boolean(config.ANTHROPIC_API_KEY || config.ANTHROPIC_AUTH_TOKEN);
}

/**
 * `isPlausibleGeminiKey` used to live here, testing `^AIza[A-Za-z0-9_-]+$`.
 *
 * It was written against a real observation — a 53-character token with a dot
 * in it sat in `apps/api/.env` while every AI surface failed — and drew the
 * wrong conclusion from it. That token is a working Google AI Studio key:
 * `models.list` answers 200 and `gemini-3.1-flash-lite:generateContent` returns
 * a completion with it. Whatever was failing, the key's vendor was not the
 * cause, and the rule inferred from that one sample rejected the genuine
 * article.
 *
 * Deleted rather than widened. We do not know the full space of shapes Google
 * issues — that is the entire problem — so any replacement pattern is the same
 * bet with a bigger number. Presence is what the config layer can honestly
 * assert; whether a credential *works* is a question for the provider, and
 * `statusForAIErrorCode` already turns its answer into a 503 with a distinct
 * error token so a dead key is diagnosable instead of looking flaky.
 */

/**
 * Does the *selected* provider have what it needs to authenticate?
 *
 * Provider-aware because `hasModelCredential` only knows about Anthropic's two
 * credentials. The fake provider needs none — if this said otherwise,
 * `AI_PROVIDER=fake` would 503 every AI surface and the double would be
 * unreachable. Gemini authenticates with its own key, which is a different
 * credential from either of Anthropic's — checking `hasModelCredential` for it
 * would report a Gemini deployment as uncredentialled and silently switch every
 * AI surface off.
 *
 * **Presence, not shape.** This briefly also required the key to match
 * `^AIza…`, which meant the live production key — genuine, and verified
 * against Google — reported as uncredentialled and would have 503'd every AI
 * surface. Judging someone else's credential by its appearance is what that
 * check got wrong twice over; the deployment either authenticates or it does
 * not, and only the provider knows which. A rejected credential comes back as
 * its own 503 at call time, which is the honest answer and is already wired.
 */
export function hasProviderCredential(config: Config): boolean {
  switch (config.AI_PROVIDER ?? 'anthropic') {
    case 'fake':
      return true;
    case 'gemini':
      return Boolean(config.GEMINI_API_KEY);
    default:
      return hasModelCredential(config);
  }
}

/**
 * The master switch. `!== false` rather than `Boolean(...)` — see the comment on
 * AI_ENABLED in the schema above. Changing this to a truthiness check switches
 * every AI feature off in every test at once.
 */
export function isAiEnabled(config: Config): boolean {
  return config.AI_ENABLED !== false && isAiProviderUsable(config);
}

export function isSummaryConfigured(config: Config): boolean {
  return isAiEnabled(config) && hasProviderCredential(config);
}

export function isAskConfigured(config: Config): boolean {
  return isAiEnabled(config) && hasProviderCredential(config);
}

/**
 * The news leg needs no AI credential of its own — it is retrieval, and an
 * unconfigured install still gets the `warming_up` source preview. It is gated
 * only on its own opt-in, so `ASK_NEWS_ENABLED` alone decides whether Nevarro
 * makes outbound requests on a reader's behalf.
 */
export function isAskNewsConfigured(config: Config): boolean {
  return config.ASK_NEWS_ENABLED;
}

/**
 * Per-edition insights need both a credential and an explicit opt-in: unlike
 * Ask or summaries, which only spend when a user asks, this spends on every
 * ingested edition. A credential alone shouldn't start that.
 */
export function isInsightsConfigured(config: Config): boolean {
  return isAiEnabled(config) && hasProviderCredential(config) && config.INSIGHTS_ENABLED;
}

/**
 * Whether the digest may ask a model for its subject line.
 *
 * False is not a failure state: the deterministic `digestEmailSubject` is a
 * perfectly good subject, so every caller treats this as "take the cheaper
 * path", never as "something is wrong".
 */
export function isDigestSubjectConfigured(config: Config): boolean {
  return isAiEnabled(config) && hasProviderCredential(config) && config.DIGEST_SUBJECT_AI_ENABLED;
}

export function isTtsConfigured(config: Config): boolean {
  return Boolean(config.TTS_API_KEY);
}

export function isGoogleConfigured(config: Config): boolean {
  return Boolean(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET);
}

export function isAppleConfigured(config: Config): boolean {
  return Boolean(
    config.APPLE_SERVICES_ID &&
    config.APPLE_TEAM_ID &&
    config.APPLE_KEY_ID &&
    config.APPLE_REDIRECT_URI &&
    (config.APPLE_PRIVATE_KEY || config.APPLE_PRIVATE_KEY_PATH),
  );
}

export function isTypesenseConfigured(config: Config): boolean {
  return Boolean(config.TYPESENSE_HOST && config.TYPESENSE_API_KEY);
}
