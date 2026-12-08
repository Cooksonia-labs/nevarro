import type { DigestEmailProps } from '@nevarro/email';
import type { Config } from '../../config.js';
import { isDigestSubjectConfigured } from '../../config.js';
import { createAIService } from '../ai/ai-service.js';
import type { AILogger } from '../ai/telemetry.js';
import type { AIProvider, AIRequest } from '../ai/types.js';
import { buildSubjectSystemPrompt, buildSubjectUserMessage } from './subject-prompt.js';
import { parseDigestSubject } from './subject-parse.js';

/**
 * Asks the model for a digest subject line, and never lets that ask hurt.
 *
 * ## It cannot throw, and that is a cost control
 *
 * `runDigestSweep` loops over due readers sequentially, and its per-user
 * `catch` leaves `lastSentAt` unmoved so the reader is rebuilt on the next
 * tick. The `digest.send` queue sets no `attempts` and no backoff, and the
 * cron re-fires every five minutes — there is no attempt counter anywhere that
 * would ever give up. So a subject call that threw on a bad credential would
 * burn one model call per reader every five minutes, indefinitely, *and* delay
 * that reader's digest.
 *
 * Returning `null` instead means the reader gets the deterministic subject,
 * the send completes, the watermark advances, and the loop closes.
 *
 * ## One short deadline, not the global one
 *
 * `AI_REQUEST_TIMEOUT_MS` is 60s, which is right for an Ask stream a user is
 * watching and wrong for a sequential batch on a 5-minute cron. Overriding it
 * on the config handed to the service means the provider genuinely aborts the
 * HTTP request (`gemini-provider.ts` applies `AbortSignal.timeout` from this
 * value) rather than leaving a request in flight while we move on.
 */

/** A subject is one short line; this is a ceiling, not a target. */
const SUBJECT_MAX_TOKENS = 64;

export interface DigestSubjectDeps {
  config: Config;
  /** Pass it. The summary route omits one and emits no telemetry at all. */
  logger?: AILogger;
  fetchImpl?: typeof fetch;
  /**
   * A provider double, for tests.
   *
   * The seam that actually works for every vendor. `fetchImpl` is inert under
   * Gemini — the SDK owns its own transport and the registry never hands it
   * one — so a test that stubbed fetch and asserted "no network" would be
   * proving nothing here.
   */
  provider?: AIProvider;
}

/** The editions the email actually lists, which is what the subject may describe. */
type SubjectProps = Pick<DigestEmailProps, 'issues' | 'topFiveOnly'>;

/** How many editions a `topFiveOnly` reader is shown — mirrors `TOP_N`. */
const TOP_N = 5;

function shownIssues(props: SubjectProps): DigestEmailProps['issues'] {
  return props.topFiveOnly ? props.issues.slice(0, TOP_N) : props.issues;
}

export function buildDigestSubjectRequest(config: Config, props: SubjectProps): AIRequest {
  const editions = shownIssues(props).map((i) => ({
    senderName: i.senderName,
    subject: i.subject,
  }));

  return {
    feature: 'digest-subject',
    // Gemini reads `AI_MODEL` and ignores this; the Anthropic provider uses it.
    // The small high-volume model either way — this is one short line, not
    // reasoning over long context.
    model: config.ANTHROPIC_MODEL,
    maxOutputTokens: SUBJECT_MAX_TOKENS,
    system: buildSubjectSystemPrompt(),
    messages: [{ role: 'user' as const, content: buildSubjectUserMessage({ editions }) }],
  };
}

/**
 * The subject for this digest, or `null` to use `digestEmailSubject`.
 *
 * `null` is an ordinary outcome — flag off, no credential, timeout, provider
 * error, or output the validator refused. None of those are worth failing a
 * send over.
 */
export async function generateDigestSubject(
  deps: DigestSubjectDeps,
  props: SubjectProps,
): Promise<string | null> {
  // Checked before the call, so the flag-off path makes no request at all
  // rather than making one and discarding it.
  if (!isDigestSubjectConfigured(deps.config)) return null;

  const shown = shownIssues(props);
  // Nothing arrived to write about. The empty digest is skipped by the sweep
  // anyway, but a preview can reach here.
  if (shown.length === 0) return null;

  const serviceDeps: Parameters<typeof createAIService>[0] = {
    config: { ...deps.config, AI_REQUEST_TIMEOUT_MS: deps.config.DIGEST_SUBJECT_TIMEOUT_MS },
  };
  if (deps.logger) serviceDeps.logger = deps.logger;
  if (deps.fetchImpl) serviceDeps.fetchImpl = deps.fetchImpl;
  if (deps.provider) serviceDeps.provider = deps.provider;

  let raw: string;
  try {
    const response = await createAIService(serviceDeps).generate(
      buildDigestSubjectRequest(deps.config, props),
    );
    raw = response.text;
  } catch {
    // Swallowed on purpose — see the header. The AI service has already logged
    // the failure with its code; re-raising it here would turn a cosmetic
    // degradation into a five-minute retry loop on a reader's mail.
    return null;
  }

  return parseDigestSubject(raw, { editionSubjects: shown.map((i) => i.subject) });
}
