/**
 * The insight contract: what one edition boils down to.
 *
 * Bump `INSIGHT_PROMPT_VERSION` whenever the prompt or the shape changes, so a
 * regeneration pass can find stale rows with `WHERE prompt_version < N` instead
 * of re-running everything.
 */

export const INSIGHT_PROMPT_VERSION = 1;

/** The validated, clamped output. Every field is safe to render as text. */
export interface InsightJson {
  /** A short "what happened" line. */
  headline: string;
  /** 2–3 sentences of the news itself. */
  summary: string;
  /** 0–10; the prompt anchors the scale so it can't drift to all-7s. */
  importanceScore: number;
  /** One slug from the shared interest taxonomy, or 'other'. */
  category: string;
  keyPoints: string[];
  entities: string[];
  actionItems: string[];
}

export interface InsightInput {
  senderName: string;
  senderDomain: string;
  subject: string;
  receivedAt: Date;
  /** Readable text, already extracted from HTML and truncated. */
  bodyText: string;
}
