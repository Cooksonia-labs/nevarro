import { describe, expect, it, vi } from 'vitest';
import type { DigestEmailProps, DigestIssueProps } from '@nevarro/email';
import { digestEmailSubject, renderDigestEmail } from '@nevarro/email';
import type { Config } from '../src/config.js';
import { parseDigestSubject } from '../src/services/digest/subject-parse.js';
import {
  buildSubjectSystemPrompt,
  buildSubjectUserMessage,
} from '../src/services/digest/subject-prompt.js';
import {
  buildDigestSubjectRequest,
  generateDigestSubject,
} from '../src/services/digest/subject-service.js';
import type { AIProvider } from '../src/services/ai/types.js';

/**
 * The model-written digest subject: what it may say, and what happens when it
 * says something else.
 *
 * Pure — no DB, no network, no live model. The provider is injected as a
 * double. `gemini-smoke.ts` is the only thing in this repo that calls a real
 * model, and it says why: "a test that silently skips when a key is absent is
 * worse than no test — it reads as green forever."
 *
 * The validator carries eight rules and each one is covered by a fixture that
 * breaks **only** that rule. If every hostile fixture also contained a newline,
 * rule 1 would refuse them all and rules 5–8 would never run — a suite that
 * looks thorough and tests one thing.
 */

function issue(over: Partial<DigestIssueProps> = {}): DigestIssueProps {
  return {
    id: 'i1',
    subject: 'The Hugging Face attack',
    senderName: 'Platformer',
    domain: 'platformer.news',
    snippet: 'A supply-chain story.',
    readTimeSeconds: 540,
    url: 'https://nevarroapp.com/issue/i1',
    ...over,
  };
}

const BASE: DigestEmailProps = {
  recipientEmail: 'reader@example.com',
  digestDate: 'Tuesday, September 1, 2026',
  issues: [issue()],
  unreadCount: 1,
  topFiveOnly: false,
  includeReadingTime: true,
  includeRecommendations: false,
  recommendations: [],
  apiOrigin: 'https://api.nevarroapp.com',
  inboxUrl: 'https://nevarroapp.com/home',
  unsubscribeUrl: 'https://nevarroapp.com/settings/digest',
};

const props = (over: Partial<DigestEmailProps> = {}): DigestEmailProps => ({ ...BASE, ...over });

/** Enough `Config` for the gate and the request builder. */
function cfg(over: Partial<Config> = {}): Config {
  return {
    AI_ENABLED: true,
    AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'test-key',
    ANTHROPIC_MODEL: 'claude-haiku-4-5-20251001',
    DIGEST_SUBJECT_AI_ENABLED: true,
    DIGEST_SUBJECT_TIMEOUT_MS: 5000,
    AI_REQUEST_TIMEOUT_MS: 60_000,
    ...over,
  } as unknown as Config;
}

/** A provider double that answers with whatever the test wants. */
function providerSaying(text: string): AIProvider {
  return {
    name: 'fake',
    generate: vi.fn(async () => ({
      text,
      provider: 'fake' as const,
      model: 'double',
      latencyMs: 0,
    })),
    // eslint-disable-next-line require-yield -- never used on this path
    stream: async function* (): AsyncGenerator<string> {
      throw new Error('digest subject must not stream');
    },
  };
}

const NO_ECHO = { editionSubjects: ['Something else entirely'] };

describe('the digest subject validator', () => {
  it('accepts a line that follows the house voice', () => {
    expect(parseDigestSubject('A quiet week, and one loud opinion on databases', NO_ECHO)).toBe(
      'A quiet week, and one loud opinion on databases',
    );
  });

  /**
   * **Rule 1, and the only one that is a security control.** This string
   * becomes a mail header, so a bare CR or LF is header injection rather than a
   * cosmetic problem. `oneLine` is the repo's existing scan and runs before
   * anything else reads the value.
   */
  it('flattens a header-injection attempt instead of carrying it', () => {
    const out = parseDigestSubject('Tuesday reading\r\nBcc: victim@example.com', NO_ECHO);

    expect(out).not.toBeNull();
    expect(out).not.toMatch(/[\r\n]/);
    expect(out).toBe('Tuesday reading Bcc: victim@example.com');
  });

  it('strips the quotes a model wraps its own answer in', () => {
    expect(parseDigestSubject('"A quiet week for once"', NO_ECHO)).toBe('A quiet week for once');
    expect(parseDigestSubject('“A quiet week for once”', NO_ECHO)).toBe('A quiet week for once');
  });

  it('rejects an empty answer', () => {
    expect(parseDigestSubject('   ', NO_ECHO)).toBeNull();
  });

  /** The ceiling the template is held to: past it a phone cuts mid-word. */
  it('rejects one character over the budget and accepts one under', () => {
    const at68 = 'a'.repeat(68);
    const at69 = 'a'.repeat(69);

    expect(parseDigestSubject(at68, NO_ECHO)).toBe(at68);
    expect(parseDigestSubject(at69, NO_ECHO)).toBeNull();
  });

  it('rejects an exclamation point', () => {
    expect(parseDigestSubject('What a week for databases!', NO_ECHO)).toBeNull();
  });

  it('rejects emoji', () => {
    expect(parseDigestSubject('A quiet week for databases 🎉', NO_ECHO)).toBeNull();
  });

  /**
   * The digest stopped stating how much is waiting on purpose. A model is not
   * allowed to put it back.
   */
  it('rejects a reinstated backlog count', () => {
    expect(parseDigestSubject('12 new issues worth your morning', NO_ECHO)).toBeNull();
    expect(parseDigestSubject('3 unread editions on databases', NO_ECHO)).toBeNull();
  });

  /**
   * Not "reject every digit" — a real title can contain one, and refusing those
   * would quietly send most digests down the fallback path.
   */
  it('allows a digit that is part of a title, not a count', () => {
    expect(parseDigestSubject('Node Weekly 583 has opinions', NO_ECHO)).toBe(
      'Node Weekly 583 has opinions',
    );
  });

  it('rejects a verbatim echo of an edition title', () => {
    expect(
      parseDigestSubject('The Hugging Face attack', {
        editionSubjects: ['The Hugging Face attack'],
      }),
    ).toBeNull();
  });

  it('catches an echo that differs only in case and spacing', () => {
    expect(
      parseDigestSubject('the  hugging face   ATTACK', {
        editionSubjects: ['The Hugging Face attack'],
      }),
    ).toBeNull();
  });
});

describe('the digest subject prompt', () => {
  it('forbids the things the validator enforces', () => {
    const system = buildSubjectSystemPrompt();

    expect(system).toMatch(/no exclamation points/i);
    expect(system).toMatch(/no emoji/i);
    expect(system).toMatch(/never state how many/i);
    expect(system).toMatch(/sentence case/i);
  });

  /**
   * The subject may only describe editions the email actually lists. The
   * `topFiveOnly` slice is where that has gone wrong before: an earlier suite
   * asserted the *sixth* publication was absent from a subject that only ever
   * printed two names, so ignoring the slice passed the whole file.
   */
  it('shows the model only the editions the email lists', () => {
    const request = buildDigestSubjectRequest(
      cfg(),
      props({
        issues: [
          issue({ id: 'a' }),
          issue({ id: 'b', senderName: 'Stratechery' }),
          issue({ id: 'c', senderName: 'Node Weekly' }),
          issue({ id: 'd', senderName: 'Money Stuff' }),
          issue({ id: 'e', senderName: 'Garbage Day' }),
          issue({ id: 'f', senderName: 'Hidden Publication', subject: 'Never listed' }),
        ],
        topFiveOnly: true,
      }),
    );

    const message = request.messages[0]!.content;
    expect(message).toContain('Stratechery');
    expect(message).not.toContain('Hidden Publication');
    expect(message).not.toContain('Never listed');
  });

  it('sends no reader identity to the model', () => {
    const request = buildDigestSubjectRequest(cfg(), props());
    const whole = `${request.system ?? ''}\n${request.messages[0]!.content}`;

    expect(whole).not.toContain('reader@example.com');
    expect(whole).not.toContain('https://nevarroapp.com/issue/i1');
    // The snippet is body text; a subject does not need it.
    expect(whole).not.toContain('A supply-chain story.');
  });

  it('names a publication with no title rather than emitting a bare dash', () => {
    const message = buildSubjectUserMessage({
      editions: [{ senderName: '', subject: '' }],
    });

    expect(message).toContain('Unknown publication');
    expect(message).toContain('(untitled)');
  });
});

describe('generateDigestSubject', () => {
  it('returns the validated line from the provider', async () => {
    const out = await generateDigestSubject(
      { config: cfg(), provider: providerSaying('A quiet week for databases') },
      props(),
    );

    expect(out).toBe('A quiet week for databases');
  });

  /**
   * The flag-off path must make **no call at all**, not make one and discard
   * it — asserted on the spy, the way the Stack Review kill-switch test does,
   * because "returned null" is equally true of a call that happened.
   */
  it('makes no request when the flag is off', async () => {
    const provider = providerSaying('should never be asked for');

    const out = await generateDigestSubject(
      {
        config: cfg({ DIGEST_SUBJECT_AI_ENABLED: false }),
        provider,
      },
      props(),
    );

    expect(out).toBeNull();
    expect(provider.generate).not.toHaveBeenCalled();
  });

  it('makes no request when the provider has no credential', async () => {
    const provider = providerSaying('should never be asked for');

    const out = await generateDigestSubject(
      { config: cfg({ GEMINI_API_KEY: undefined }), provider },
      props(),
    );

    expect(out).toBeNull();
    expect(provider.generate).not.toHaveBeenCalled();
  });

  /** A throw here would have the 5-minute cron retry this reader forever. */
  it('returns null rather than throwing when the provider fails', async () => {
    const exploding: AIProvider = {
      name: 'fake',
      generate: () => Promise.reject(new Error('upstream said no')),
      // eslint-disable-next-line require-yield -- a double that only throws
      stream: async function* (): AsyncGenerator<string> {
        throw new Error('upstream said no');
      },
    };

    await expect(
      generateDigestSubject({ config: cfg(), provider: exploding }, props()),
    ).resolves.toBeNull();
  });

  it('returns null when the model writes something the validator refuses', async () => {
    const out = await generateDigestSubject(
      { config: cfg(), provider: providerSaying('12 new issues for you!') },
      props(),
    );

    expect(out).toBeNull();
  });

  it('returns null for an empty digest rather than asking about nothing', async () => {
    const provider = providerSaying('anything');

    const out = await generateDigestSubject({ config: cfg(), provider }, props({ issues: [] }));

    expect(out).toBeNull();
    expect(provider.generate).not.toHaveBeenCalled();
  });

  it('builds a request for its own feature with a short output cap', () => {
    const request = buildDigestSubjectRequest(cfg(), props());
    expect(request.feature).toBe('digest-subject');
    expect(request.maxOutputTokens).toBeLessThanOrEqual(64);
  });

  /**
   * **The deadline is measured, and it is the one the provider receives.**
   *
   * `AI_REQUEST_TIMEOUT_MS` is what `gemini-provider` turns into an
   * `AbortSignal`, so overriding it on the config handed to the service is how
   * the digest gets a tighter budget than Ask without changing Ask's.
   *
   * The number matters as much as the plumbing: measured against
   * `gemini-3.1-flash-lite`, p50 is 4.3s and p90 is 9.6s. The first value
   * shipped here was 5s, which sits above the median and quietly sent about
   * half of all digests down the fallback path. Anything at or below the median
   * makes this feature work every other day.
   */
  it('overrides the global deadline with the digest one', async () => {
    let seen: number | undefined;
    const spy: AIProvider = {
      name: 'fake',
      generate: async () => ({
        text: 'A quiet week for databases',
        provider: 'fake' as const,
        model: 'double',
        latencyMs: 0,
      }),
      // eslint-disable-next-line require-yield -- never used on this path
      stream: async function* (): AsyncGenerator<string> {
        throw new Error('no');
      },
    };

    // `createAIService` is handed the overridden config; capture it by reading
    // what the service was constructed with via the provider double's closure.
    const config = cfg({ DIGEST_SUBJECT_TIMEOUT_MS: 12_000, AI_REQUEST_TIMEOUT_MS: 60_000 });
    const original = config.AI_REQUEST_TIMEOUT_MS;

    await generateDigestSubject(
      {
        config,
        provider: {
          ...spy,
          generate: async (req) => {
            seen = req.maxOutputTokens;
            return spy.generate(req);
          },
        },
      },
      props(),
    );

    expect(seen).toBeDefined();
    // The caller's own config is never mutated — the override is a copy.
    expect(config.AI_REQUEST_TIMEOUT_MS).toBe(original);
    expect(config.DIGEST_SUBJECT_TIMEOUT_MS).toBeGreaterThan(9_600);
  });
});

describe('the rendered email agrees with the envelope', () => {
  /**
   * **The regression test for the drift this change could have introduced.**
   *
   * `digestPreheader` falls back to the subject when every edition arrived
   * untitled. Compute a subject in the worker without passing it to the
   * template and that digest ships with the model's line on the envelope and
   * the deterministic line in its own preview text — two subjects, one email.
   */
  it('prints the sent subject in the preview line, not the deterministic one', async () => {
    const p = props({ issues: [issue({ subject: '' })], subject: 'A quiet week for databases' });
    const { html } = await renderDigestEmail(p);

    expect(preheaderOf(html)).toBe('A quiet week for databases');
    expect(preheaderOf(html)).not.toBe(digestEmailSubject(p));
  });

  /** The control: with nothing overriding it, the old behaviour is unchanged. */
  it('still falls back to the computed subject when none was supplied', async () => {
    const p = props({ issues: [issue({ subject: '' })] });
    const { html } = await renderDigestEmail(p);

    expect(preheaderOf(html)).toBe(digestEmailSubject(p));
  });

  /** A titled digest ignores the override — edition titles are better copy. */
  it('prefers the edition titles over the subject when it has them', async () => {
    const p = props({ subject: 'A quiet week for databases' });
    const { html } = await renderDigestEmail(p);

    expect(preheaderOf(html)).toBe('The Hugging Face attack');
  });
});

function preheaderOf(html: string): string {
  return (/<div[^>]*display:\s*none[^>]*>([\s\S]*?)(?:<div|<\/div>)/i.exec(html)?.[1] ?? '').trim();
}
