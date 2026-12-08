/**
 * One structured log line per model call.
 *
 * Deliberately not a database table. The schema has no generic event/usage
 * model — every count in this codebase comes from a domain table plus
 * `prisma.X.count()` — so a new `ai_calls` table would be the first of its kind,
 * would need a migration, retention, and a reason to be queried, and nothing
 * queries it yet. A pino line carries the same fields, costs nothing, and is
 * already aggregatable wherever logs land. When there's a real question to ask
 * of this data, `IssueInsight` is the precedent for persisting it.
 *
 * The logger is structurally typed and optional at every call site, so no
 * existing service has to be rewired to get one.
 */
import type { AIErrorCode } from './errors.js';
import type { AIFeature, AIProviderName } from './types.js';

export interface AILogger {
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
}

export interface AICallRecord {
  provider: AIProviderName | string;
  /** The id sent on the wire, after provider namespacing. */
  model: string;
  feature: AIFeature;
  latencyMs: number;
  ok: boolean;
  /** Absent on the streaming path — see the note on `AIUsage`. */
  inputTokens?: number | undefined;
  outputTokens?: number | undefined;
  errorCode?: AIErrorCode | undefined;
}

/**
 * Success logs at info, failure at warn — a model call that fails is not a
 * server error (the route turns it into a 503 or a degraded surface), so it
 * would be noise at error level and invisible at info.
 */
export function recordAICall(logger: AILogger | undefined, record: AICallRecord): void {
  if (!logger) return;
  const bindings: Record<string, unknown> = {
    provider: record.provider,
    model: record.model,
    feature: record.feature,
    latencyMs: record.latencyMs,
    ok: record.ok,
  };
  if (record.inputTokens !== undefined) bindings.inputTokens = record.inputTokens;
  if (record.outputTokens !== undefined) bindings.outputTokens = record.outputTokens;
  if (record.errorCode !== undefined) bindings.errorCode = record.errorCode;

  if (record.ok) logger.info(bindings, 'ai call');
  else logger.warn(bindings, 'ai call failed');
}
