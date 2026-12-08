import { describe, expect, it, vi } from 'vitest';
import {
  assertProductionReady,
  hasProviderCredential,
  isAiEnabled,
  isAskConfigured,
  isInsightsConfigured,
  isSummaryConfigured,
  loadConfig,
} from '../src/config.js';
import type { Config } from '../src/config.js';

/** A fully-valid production env; override individual keys to simulate misconfig. */
function prodEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgres://u:p@db.internal:5432/nevarro',
    REDIS_URL: 'redis://redis.internal:6379',
    JWT_SECRET: 'x'.repeat(32),
    WEB_ORIGIN: 'https://app.nevarroapp.com',
    API_PUBLIC_URL: 'https://api.nevarroapp.com',
    COOKIE_DOMAIN: 'nevarroapp.com',
    COOKIE_SECURE: 'true',
    // >= 16 chars: production requires a non-guessable inbound webhook secret.
    POSTMARK_INBOUND_SECRET: 'inbound-secret-long-enough',
    R2_ACCOUNT_ID: 'a',
    R2_ACCESS_KEY_ID: 'a',
    R2_SECRET_ACCESS_KEY: 'a',
    R2_BUCKET: 'b',
    ...overrides,
  };
}

/**
 * Boolean env flags.
 *
 * `z.coerce.boolean()` is wrong for these: it runs `Boolean(value)`, and every
 * non-empty string is truthy — so writing `FLAG=false` in an env file turns the
 * flag ON. Anything switching behaviour off a boolean must use the
 * `COOKIE_SECURE` union pattern instead.
 */
describe('boolean flags parse "false" as false', () => {
  it.each(['INSIGHTS_ENABLED'] as const)('%s', (key) => {
    expect(loadConfig(prodEnv())[key]).toBe(false); // default
    expect(loadConfig(prodEnv({ [key]: 'false' }))[key]).toBe(false);
    expect(loadConfig(prodEnv({ [key]: 'true' }))[key]).toBe(true);
  });

  // PLAN_ENFORCEMENT is deliberately NOT in the list above: it no longer has a
  // `true` state at all. With no billing provider there is nothing that could
  // satisfy enforcement, so the flag is pinned off rather than honoured — see
  // the boot test below for why it is coerced instead of rejected.
  it('PLAN_ENFORCEMENT is pinned off regardless of input', () => {
    for (const env of [prodEnv(), prodEnv({ PLAN_ENFORCEMENT: 'false' })]) {
      expect(loadConfig(env).PLAN_ENFORCEMENT).toBe(false);
    }
    expect(loadConfig(prodEnv({ PLAN_ENFORCEMENT: 'true' })).PLAN_ENFORCEMENT).toBe(false);
  });

  // Deliberately not in the `it.each` above: that asserts a `false` default, and
  // AI_ENABLED defaults to TRUE so an existing credentialled deploy keeps
  // working when the variable is absent. The union-parse rule still applies —
  // AI_ENABLED=false is the whole point of the flag.
  it('AI_ENABLED, which defaults to true', () => {
    expect(loadConfig(prodEnv()).AI_ENABLED).toBe(true);
    expect(loadConfig(prodEnv({ AI_ENABLED: 'false' })).AI_ENABLED).toBe(false);
    expect(loadConfig(prodEnv({ AI_ENABLED: 'true' })).AI_ENABLED).toBe(true);
  });
});

describe('assertProductionReady', () => {
  it('passes a correctly configured production env', () => {
    expect(() => assertProductionReady(loadConfig(prodEnv()))).not.toThrow();
  });

  // The prerequisite for switching outbound mail on. Sending with a dead
  // one-click unsubscribe endpoint is what gets a domain reported as spam.
  it('rejects POSTMARK_SERVER_TOKEN without EMAIL_UNSUBSCRIBE_SECRET', () => {
    expect(() =>
      assertProductionReady(loadConfig(prodEnv({ POSTMARK_SERVER_TOKEN: 'pm-live-token' }))),
    ).toThrow(/EMAIL_UNSUBSCRIBE_SECRET/);
  });

  it('accepts POSTMARK_SERVER_TOKEN once the unsubscribe secret is set', () => {
    expect(() =>
      assertProductionReady(
        loadConfig(
          prodEnv({
            POSTMARK_SERVER_TOKEN: 'pm-live-token',
            EMAIL_UNSUBSCRIBE_SECRET: 'u'.repeat(32),
          }),
        ),
      ),
    ).not.toThrow();
  });

  // The "nothing can send yet, so no secret needed" half of the rule is already
  // covered by the fully-valid `prodEnv()` case above — it carries neither key.

  it('rejects insecure cookies in production', () => {
    expect(() => assertProductionReady(loadConfig(prodEnv({ COOKIE_SECURE: 'false' })))).toThrow(
      /COOKIE_SECURE/,
    );
  });

  it('rejects a localhost cookie domain in production', () => {
    expect(() =>
      assertProductionReady(loadConfig(prodEnv({ COOKIE_DOMAIN: 'localhost' }))),
    ).toThrow(/COOKIE_DOMAIN/);
  });

  it('rejects localhost origins in production', () => {
    expect(() =>
      assertProductionReady(loadConfig(prodEnv({ WEB_ORIGIN: 'http://localhost:5173' }))),
    ).toThrow(/WEB_ORIGIN/);
  });

  it('is a no-op outside production even with dev values', () => {
    const dev = loadConfig({
      ...prodEnv(),
      NODE_ENV: 'development',
      COOKIE_SECURE: 'false',
      COOKIE_DOMAIN: 'localhost',
      WEB_ORIGIN: 'http://localhost:5173',
      API_PUBLIC_URL: 'http://localhost:3000',
    });
    expect(() => assertProductionReady(dev)).not.toThrow();
  });
});

/**
 * The published placeholders.
 *
 * These are the dangerous class, because they *pass* the schema: the
 * `.env.example` JWT_SECRET is 41 characters, so `min(32)` accepts a
 * session-signing key that lives in the repository — and it is shared with the
 * worker and the Python search service, so it forges sessions everywhere.
 */
describe('assertProductionReady rejects the .env.example placeholders', () => {
  it.each([
    ['JWT_SECRET', 'replace-me-with-a-32-character-dev-secret'],
    ['POSTMARK_INBOUND_SECRET', 'replace-me'],
  ])('rejects a placeholder %s', (key, placeholder) => {
    expect(() => assertProductionReady(loadConfig(prodEnv({ [key]: placeholder })))).toThrow(
      new RegExp(key),
    );
  });

  it('rejects an empty COOKIE_DOMAIN — the old guard passed on ""', () => {
    expect(() => assertProductionReady(loadConfig(prodEnv({ COOKIE_DOMAIN: '' })))).toThrow(
      /COOKIE_DOMAIN/,
    );
  });

  it('rejects a short inbound secret', () => {
    expect(() =>
      assertProductionReady(loadConfig(prodEnv({ POSTMARK_INBOUND_SECRET: 'short' }))),
    ).toThrow(/POSTMARK_INBOUND_SECRET/);
  });

  // Only when the provider is actually configured — an unset client id means
  // those routes 503 anyway, so a stale default is harmless.
  it('rejects a localhost OAuth redirect once Google is configured', () => {
    expect(() =>
      assertProductionReady(
        loadConfig(
          prodEnv({
            GOOGLE_CLIENT_ID: 'gid',
            GOOGLE_CLIENT_SECRET: 'gsecret',
            GOOGLE_REDIRECT_URI: 'http://localhost:3000/auth/google/callback',
          }),
        ),
      ),
    ).toThrow(/GOOGLE_REDIRECT_URI/);
  });

  it('ignores the localhost redirect default when Google is not configured', () => {
    expect(() => assertProductionReady(loadConfig(prodEnv()))).not.toThrow();
  });

  // Half a pair makes `getVapid` return null, so push looks configured and does
  // nothing at all.
  it('rejects half a VAPID key-pair', () => {
    expect(() =>
      assertProductionReady(loadConfig(prodEnv({ VAPID_PUBLIC_KEY: 'pub-only' }))),
    ).toThrow(/VAPID/);
  });

  // This used to be a fatal boot check, which meant a stale
  // `PLAN_ENFORCEMENT=true` left over from the Stripe era took the whole API
  // down on deploy. Enforcement cannot be satisfied without a billing provider,
  // so the flag is coerced off — a feature nobody can unlock is not worth an
  // outage, and an existing deployment must not need an env edit to boot.
  it('boots with a stale PLAN_ENFORCEMENT=true, coercing it off', () => {
    const config = loadConfig(prodEnv({ PLAN_ENFORCEMENT: 'true' }));
    expect(config.PLAN_ENFORCEMENT).toBe(false);
    expect(() => assertProductionReady(config)).not.toThrow();
  });

  it('still accepts a fully valid production env', () => {
    expect(() => assertProductionReady(loadConfig(prodEnv()))).not.toThrow();
  });
});

/**
 * The model credential.
 *
 * Moving to AWS meant a second credential (`ANTHROPIC_AUTH_TOKEN`), and the
 * feature gates kept checking only `ANTHROPIC_API_KEY`. The failure that
 * produces is silent and expensive: the transport is correct, the credential is
 * valid, and every AI feature is still off — /ask streams its warming-up
 * preview forever, /summary and /audio 503, insights never run — because "not
 * configured" is a normal state that logs nothing.
 */
describe('model credential', () => {
  it('enables the AI features from an auth token, not just an api key', () => {
    const config = loadConfig(prodEnv({ ANTHROPIC_AUTH_TOKEN: 'tok-123' }));
    expect(isSummaryConfigured(config)).toBe(true);
    expect(isAskConfigured(config)).toBe(true);
    expect(
      isInsightsConfigured(
        loadConfig(
          prodEnv({
            ANTHROPIC_AUTH_TOKEN: 'tok-123',
            INSIGHTS_ENABLED: 'true',
          }),
        ),
      ),
    ).toBe(true);
  });

  it('stays off with no credential at all', () => {
    const config = loadConfig(prodEnv());
    expect(isSummaryConfigured(config)).toBe(false);
    expect(isAskConfigured(config)).toBe(false);
  });

  // Insights spend on every ingested edition rather than on request, so a
  // credential alone must not start them.
  it('still requires the explicit opt-in for insights', () => {
    expect(isInsightsConfigured(loadConfig(prodEnv({ ANTHROPIC_AUTH_TOKEN: 't' })))).toBe(false);
  });

  it('refuses both credentials at once, which the API rejects as an auth error', () => {
    expect(() =>
      loadConfig(prodEnv({ ANTHROPIC_API_KEY: 'sk-x', ANTHROPIC_AUTH_TOKEN: 'tok' })),
    ).toThrow(/not both/i);
  });
});

describe('the AI master switch', () => {
  // The point of the flag: a credentialled deploy that wants AI off entirely,
  // without pulling the credential out of the secret store.
  it('switches every surface off even with a credential present', () => {
    const config = loadConfig(
      prodEnv({
        ANTHROPIC_AUTH_TOKEN: 'tok-123',
        INSIGHTS_ENABLED: 'true',
        AI_ENABLED: 'false',
      }),
    );
    expect(isAiEnabled(config)).toBe(false);
    expect(isSummaryConfigured(config)).toBe(false);
    expect(isAskConfigured(config)).toBe(false);
    expect(isInsightsConfigured(config)).toBe(false);
  });

  // A hand-written Config literal — exactly what tests/helpers/test-server.ts
  // builds — carries no AI_ENABLED at all. If the predicate ever becomes a
  // truthiness check this is the test that catches it, because every AI feature
  // in every suite would silently switch off.
  it('treats an absent AI_ENABLED as on, not off', () => {
    expect(isAiEnabled({ ANTHROPIC_API_KEY: 'sk-x' } as unknown as Config)).toBe(true);
    expect(isAskConfigured({ ANTHROPIC_API_KEY: 'sk-x' } as unknown as Config)).toBe(true);
  });
});

describe('provider credentials', () => {
  it('reads the Anthropic credential for the anthropic provider', () => {
    expect(hasProviderCredential(loadConfig(prodEnv()))).toBe(false);
    expect(hasProviderCredential(loadConfig(prodEnv({ ANTHROPIC_API_KEY: 'sk-x' })))).toBe(true);
    expect(hasProviderCredential(loadConfig(prodEnv({ ANTHROPIC_AUTH_TOKEN: 't' })))).toBe(true);
  });

  // The fake needs no credential. If this said otherwise, AI_PROVIDER=fake would
  // 503 every AI surface and the double would be unreachable.
  it('needs no credential for the fake provider, but is OFF in production', () => {
    // `fake` carries no credential by design, so the credential question is
    // still "yes".
    expect(hasProviderCredential(loadConfig(prodEnv({ AI_PROVIDER: 'fake' })))).toBe(true);
    // Being usable is a different question. `fake` serves canned development
    // output, and a production deploy must not hand that to readers. This used
    // to be enforced by refusing to BOOT — which made an optional text
    // generator a boot-blocking dependency for outbound mail. The refusal moved
    // here, where it costs the AI surfaces and nothing else.
    expect(isAskConfigured(loadConfig(prodEnv({ AI_PROVIDER: 'fake' })))).toBe(false);
    // Outside production it stays fully usable — that is the whole point of it.
    const dev = loadConfig({ ...prodEnv({ AI_PROVIDER: 'fake' }), NODE_ENV: 'development' });
    expect(isAskConfigured(dev)).toBe(true);
  });

  /**
   * Shaped like a real Google AI Studio key, because `hasProviderCredential` now
   * checks the shape. These fixtures used to read `'g-x'` — a value no Google
   * key could ever be — which is precisely the class of value the check exists
   * to catch, so they would now read as uncredentialled.
   */
  const GEMINI_KEY = `AIza${'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r'}`;

  // Gemini authenticates with its own key. An Anthropic key must not make it
  // look ready — that would serve a surface failing on every request — and its
  // own key must, or a correctly credentialled deploy 503s in silence.
  it('reads GEMINI_API_KEY, and only that, for the gemini provider', () => {
    const wrongKey = loadConfig(prodEnv({ AI_PROVIDER: 'gemini', ANTHROPIC_API_KEY: 'sk-x' }));
    expect(hasProviderCredential(wrongKey)).toBe(false);
    expect(isAskConfigured(wrongKey)).toBe(false);

    const rightKey = loadConfig(prodEnv({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: GEMINI_KEY }));
    expect(hasProviderCredential(rightKey)).toBe(true);
    expect(isAskConfigured(rightKey)).toBe(true);
  });

  // The kill switch outranks a valid credential. Every AI surface gates on
  // isAiEnabled first, so this is what stops a request ever reaching Gemini.
  it('keeps every AI surface off when AI_ENABLED=false, credential or not', () => {
    const config = loadConfig(
      prodEnv({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: GEMINI_KEY, AI_ENABLED: 'false' }),
    );
    expect(hasProviderCredential(config)).toBe(true);
    expect(isAiEnabled(config)).toBe(false);
    expect(isAskConfigured(config)).toBe(false);
  });

  it('defaults to anthropic when AI_PROVIDER is absent', () => {
    expect(loadConfig(prodEnv()).AI_PROVIDER).toBe('anthropic');
  });

  it('rejects an unknown provider at boot', () => {
    expect(() => loadConfig(prodEnv({ AI_PROVIDER: 'openai' }))).toThrow(/AI_PROVIDER/);
  });

  // The fake serves canned output, so it is never a production provider at any
  // price. Gemini is refused only while it cannot authenticate — the failure it
  // guards against is a clean boot where every AI surface 503s in silence.
  /**
   * These two asserted `.toThrow(...)`, and that is what made an optional
   * summary feature a boot-blocking dependency for outbound mail.
   *
   * `assertProductionReady` runs at BOOT, from `src/index.ts` and
   * `src/workers/index.ts`, and the worker owns every queue: `email.send` (all
   * outbound mail, including password resets), `email.ingest`, `digest.send`,
   * `issue.hydrate`. A throw here stops all of it. On 2026-10-09 a sibling AI
   * check did exactly that for five hours.
   *
   * The second case is the sharper one: the incident write-up's own recommended
   * mitigation was to UNSET `GEMINI_API_KEY`, which would have tripped it and
   * reproduced the outage it was meant to end.
   *
   * So both WARN and degrade. The AI surfaces go to 503 — which they already did
   * via `hasProviderCredential` — and mail keeps moving. Everything else in
   * `assertProductionReady` stays fail-closed; see the secrets, cookie, origin
   * and JWT cases above, which still throw.
   */
  it('warns but BOOTS with AI_PROVIDER=fake in production, and disables AI', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const config = loadConfig(prodEnv({ AI_PROVIDER: 'fake' }));
      expect(() => assertProductionReady(config)).not.toThrow();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('AI_PROVIDER=fake'));
      expect(isAskConfigured(config)).toBe(false);
      expect(isSummaryConfigured(config)).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });

  it('warns but BOOTS with AI_PROVIDER=gemini and no key, and disables AI', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const config = loadConfig(prodEnv({ AI_PROVIDER: 'gemini' }));
      expect(() => assertProductionReady(config)).not.toThrow();
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('GEMINI_API_KEY'));
      expect(hasProviderCredential(config)).toBe(false);
      expect(isSummaryConfigured(config)).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });

  /**
   * The narrowness of the change above, asserted. Making the AI checks non-fatal
   * must not have made anything else non-fatal.
   */
  it('still refuses to boot on non-AI misconfiguration', () => {
    const fatal: [string, Record<string, string>][] = [
      ['COOKIE_SECURE', { COOKIE_SECURE: 'false' }],
      ['COOKIE_DOMAIN', { COOKIE_DOMAIN: 'localhost' }],
      ['WEB_ORIGIN', { WEB_ORIGIN: 'http://localhost:5173' }],
      ['JWT_SECRET', { JWT_SECRET: 'replace-me-with-a-32-character-dev-secret' }],
      ['POSTMARK_INBOUND_SECRET', { POSTMARK_INBOUND_SECRET: 'short' }],
    ];
    for (const [name, overrides] of fatal) {
      expect(
        () => assertProductionReady(loadConfig(prodEnv(overrides))),
        `${name} must still be fatal`,
      ).toThrow(new RegExp(name));
    }
  });

  /**
   * A credential for the wrong vendor is worse than none. `hasProviderCredential`
   * used to ask only whether the variable was *present*, so the app skipped its
   * honest 503, called Gemini, was rejected, and the reader was told the summary
   * "couldn't be generated right now" — a sentence that invites a retry which can
   * never work. A 53-character token containing a dot sat in `apps/api/.env`
   * under this name and every AI surface failed exactly that way.
   *
   * An unusable shape reads as **no credential**, not as a boot failure: the
   * schema comment on `GEMINI_API_KEY` commits to the API booting with any
   * provider selected and degrading to 503 on the AI routes, and taking the whole
   * API down over an optional feature would break that. 503 is also the honest
   * answer — this deployment cannot authenticate.
   */
  /**
   * These used to be `IMPLAUSIBLE_KEYS`, asserted to read as *no credential*
   * because they failed a `^AIza[A-Za-z0-9_-]+$` shape check.
   *
   * Two of them describe the live production key. It is 53 characters, has no
   * `AIza` prefix and contains a dot — and it works: `models.list` answers 200
   * and `gemini-3.1-flash-lite:generateContent` returns a completion. The
   * heuristic could not tell a genuine Google key from a placeholder, because
   * nothing at the config layer can.
   */
  const ODD_LOOKING_KEYS: [string, string][] = [
    ['a token for another service', 'xy.AAABBBCCCDDDEEEFFFGGGHHHIIIJJJKKKLLLMMMNNNOOOPPP'],
    ['a key missing the AIza prefix', 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r'],
    ['a key with a dot in it', 'AIzaa1b2c3d4e5f6g7h8.9j0k1l2m3n4o5p6q7r'],
    ['an obvious placeholder', 'your-gemini-api-key-here'],
    ['a quoted value', '"AIzaa1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r"'],
  ];

  it.each(ODD_LOOKING_KEYS)('still boots with a GEMINI_API_KEY that is %s', (_label, key) => {
    expect(() => loadConfig(prodEnv({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: key }))).not.toThrow();
  });

  /**
   * And `assertProductionReady` must not refuse the deploy either — this is the
   * one that was false, and it stopped the worker: no digest sweep, no
   * `email.send` consumer, no ingestion, for hours, over a working key.
   */
  it.each(ODD_LOOKING_KEYS)('deploys with a GEMINI_API_KEY that is %s', (_label, key) => {
    expect(() =>
      assertProductionReady(loadConfig(prodEnv({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: key }))),
    ).not.toThrow();
  });

  /**
   * Presence is the whole test. Config cannot know whether a credential
   * authenticates, so claiming otherwise either locks out a real key (what
   * happened) or invents confidence it does not have. A key that does not work
   * comes back from the provider as a 503 carrying its own error token —
   * `statusForAIErrorCode` — which is what makes it diagnosable.
   */
  it.each(ODD_LOOKING_KEYS)('treats a GEMINI_API_KEY that is %s as present', (_label, key) => {
    const config = loadConfig(prodEnv({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: key }));
    expect(hasProviderCredential(config)).toBe(true);
    expect(isSummaryConfigured(config)).toBe(true);
    expect(isAskConfigured(config)).toBe(true);
  });

  it('still treats an absent GEMINI_API_KEY as no credential', () => {
    const config = loadConfig(prodEnv({ AI_PROVIDER: 'gemini' }));
    expect(hasProviderCredential(config)).toBe(false);
    expect(isSummaryConfigured(config)).toBe(false);
    expect(isAskConfigured(config)).toBe(false);
  });

  /**
   * The regression that cost a production outage.
   *
   * A boot guard rejected any `GEMINI_API_KEY` not matching `^AIza[A-Za-z0-9_-]+$`.
   * Google issues keys that do not: the live key is 53 characters and contains a
   * dot, and it authenticates — `models.list` 200, and
   * `gemini-3.1-flash-lite:generateContent` returns a completion. Because
   * `assertProductionReady` runs on the worker entrypoint and the worker has no
   * healthcheck to hold a crashing deploy back, every queue stopped: the digest
   * sweep, the `email.send` consumer, inbound ingestion, hydration.
   *
   * The literal below is that shape — 53 characters, a dot, no `AIza` prefix.
   * If anyone reintroduces a shape heuristic, this fails first.
   */
  const REAL_WORLD_KEY = `qB7${'x'.repeat(24)}.${'y'.repeat(25)}`;

  it('boots with a real key that no shape heuristic would have predicted', () => {
    expect(REAL_WORLD_KEY).toHaveLength(53);
    expect(REAL_WORLD_KEY).toContain('.');
    expect(REAL_WORLD_KEY.startsWith('AIza')).toBe(false);

    expect(() =>
      assertProductionReady(
        loadConfig(prodEnv({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: REAL_WORLD_KEY })),
      ),
    ).not.toThrow();
  });

  /**
   * And it must count as a credential, or the boot succeeds while every AI
   * surface 503s — the same outage one layer down. `hasProviderCredential`
   * gated on the identical heuristic.
   */
  it('treats that key as a credential rather than silently disabling AI', () => {
    const config = loadConfig(prodEnv({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: REAL_WORLD_KEY }));
    expect(hasProviderCredential(config)).toBe(true);
    expect(isSummaryConfigured(config)).toBe(true);
    expect(isAskConfigured(config)).toBe(true);
  });

  it('accepts AI_PROVIDER=gemini in production once the key is set', () => {
    expect(() =>
      assertProductionReady(
        loadConfig(prodEnv({ AI_PROVIDER: 'gemini', GEMINI_API_KEY: GEMINI_KEY })),
      ),
    ).not.toThrow();
  });
});

/**
 * A provider that cannot build a URL is invalid in every environment, not just
 * production — otherwise the boot is clean and the first AI request resolves
 * `https://bedrock-mantle.undefined.api.aws`, an error that points at DNS
 * rather than at the missing variable.
 */
describe('AWS provider config', () => {
  it.each(['bedrock', 'aws'])('refuses %s with no region', (provider) => {
    expect(() => loadConfig(prodEnv({ ANTHROPIC_PROVIDER: provider }))).toThrow(/AWS_REGION/);
  });

  it('accepts an AWS provider once the region is set', () => {
    const config = loadConfig(prodEnv({ ANTHROPIC_PROVIDER: 'bedrock', AWS_REGION: 'us-east-1' }));
    expect(config.ANTHROPIC_PROVIDER).toBe('bedrock');
  });

  it('needs no region on the first-party API', () => {
    expect(loadConfig(prodEnv()).ANTHROPIC_PROVIDER).toBe('anthropic');
  });
});

/**
 * Values that survive a copy-paste out of `.env.example` into a Railway
 * variable pane.
 *
 * These are the dangerous ones precisely because they are *not* obviously
 * placeholders: `http://localhost:9000` is a real, valid, working URL, and
 * `price_replace-me` is a present non-empty string. Every guard above passed
 * them, the API booted perfectly clean, and the failure surfaced later as
 * storage silently targeting nothing or a customer hitting a Stripe error at
 * checkout.
 */
describe('copy-pasted .env.example values', () => {
  it.each([
    ['R2_ENDPOINT', 'http://localhost:9000'],
    ['SEARCH_SERVICE_URL', 'http://localhost:8090'],
  ])('rejects a localhost %s', (key, value) => {
    expect(() => assertProductionReady(loadConfig(prodEnv({ [key]: value })))).toThrow(
      /points at localhost/,
    );
  });

  // A valid-looking bundle id and a valid non-localhost URL, so nothing else
  // catches them — and their presence switches Apple sign-in ON.
  it('rejects the placeholder Apple services id', () => {
    expect(() =>
      assertProductionReady(
        loadConfig(prodEnv({ APPLE_SERVICES_ID: 'com.example.nevarro.signin' })),
      ),
    ).toThrow(/APPLE_SERVICES_ID is still the .env.example placeholder/);
  });

  it('rejects the placeholder Apple redirect URI', () => {
    expect(() =>
      assertProductionReady(
        loadConfig(
          prodEnv({ APPLE_REDIRECT_URI: 'https://your-public-domain/auth/apple/callback' }),
        ),
      ),
    ).toThrow(/APPLE_REDIRECT_URI is still the .env.example placeholder/);
  });

  // R2_ENDPOINT is genuinely meant to be unset in production (R2 uses its own
  // endpoint); only a localhost value is an error.
  it('accepts an unset R2_ENDPOINT', () => {
    expect(() => assertProductionReady(loadConfig(prodEnv()))).not.toThrow();
  });
});

/**
 * The failure this guards, observed in production on 2026-08-20:
 * CLOUDFLARE_INBOUND_SECRET was unset on the api service, so the Cloudflare
 * adapter answered `secret_unset` and every relayed message got a 401 — while
 * the API booted perfectly clean and reported healthy. The Worker treats 401 as
 * transient, so mail queued on the sending MTA and bounced days later.
 *
 * Declaring the provider is what arms the check. That default matters: it is
 * what makes this safe to ship to a running production API.
 */
describe('INBOUND_PROVIDERS credential check', () => {
  it('fails the boot when a declared provider has no credential', () => {
    expect(() =>
      assertProductionReady(loadConfig(prodEnv({ INBOUND_PROVIDERS: 'cloudflare' }))),
    ).toThrow(/INBOUND_PROVIDERS names "cloudflare"/);
  });

  it('passes once that provider has one', () => {
    expect(() =>
      assertProductionReady(
        loadConfig(
          prodEnv({
            INBOUND_PROVIDERS: 'cloudflare',
            CLOUDFLARE_INBOUND_SECRET: 'c'.repeat(32),
          }),
        ),
      ),
    ).not.toThrow();
  });

  it('checks every provider in a multi-value list', () => {
    expect(() =>
      assertProductionReady(
        loadConfig(
          prodEnv({
            INBOUND_PROVIDERS: 'postmark,cloudflare',
          }),
        ),
      ),
    ).toThrow(/INBOUND_PROVIDERS names "cloudflare"/);
  });

  // The zero-blast-radius claim, pinned: the default is postmark, whose secret
  // is schema-required, so an existing deploy cannot start failing this.
  it('leaves the shipped default passing', () => {
    expect(() => assertProductionReady(loadConfig(prodEnv()))).not.toThrow();
    expect(loadConfig(prodEnv()).INBOUND_PROVIDERS).toEqual(['postmark']);
  });

  it('refuses a provider that does not exist', () => {
    expect(() => loadConfig(prodEnv({ INBOUND_PROVIDERS: 'carrier-pigeon' }))).toThrow();
  });
});
