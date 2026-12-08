/**
 * Validate extracted memories. Pure — the trust boundary for this feature.
 *
 * Same discipline as `services/ai/citations.ts` and `stack-review/parse.ts`:
 * model output is untrusted input, normalised field by field, and anything that
 * does not fit is dropped rather than coerced. A memory is written to the
 * database and then fed back into every future prompt, so a bad one is
 * persistent in a way a bad sentence in one answer is not.
 *
 * The PII rules are enforced here and merely *requested* in the prompt. A
 * prompt rule is a preference; this is the guarantee.
 */
import { AskMemoryKind } from '@prisma/client';
import { extractJsonObject } from '../../ai/extract-json.js';
import { MEMORY_KEY_CHARS, MEMORY_MAX_PER_CONVERSATION, MEMORY_VALUE_CHARS } from './prompt.js';

export interface ParsedMemory {
  kind: AskMemoryKind;
  key: string;
  value: string;
}

/** The closed vocabulary. An unknown kind means the model ignored the schema. */
const KIND_BY_NAME: Record<string, AskMemoryKind> = {
  context: AskMemoryKind.CONTEXT,
  interest: AskMemoryKind.INTEREST,
  preference: AskMemoryKind.PREFERENCE,
};

/**
 * Patterns that disqualify a value outright.
 *
 * Deliberately blunt. A false positive costs one forgotten fact; a false
 * negative writes someone's phone number into a prompt and a settings page.
 * The long-digit rule covers account numbers, card fragments and
 * solidly-written phone numbers in one go.
 */
const PII_PATTERNS: RegExp[] = [
  /[\w.+-]+@[\w-]+\.[\w.-]+/, // email
  /\d[\d\s().-]{6,}\d/, // phone-shaped runs, including spaced and punctuated
  /\d{6,}/, // account/card-like digit runs
];

function looksLikePii(value: string): boolean {
  return PII_PATTERNS.some((re) => re.test(value));
}

/** Lowercase, hyphen-separated, clamped. Empty when nothing survives. */
function normalizeKey(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MEMORY_KEY_CHARS)
    .replace(/-+$/g, '');
}

function normalizeValue(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, MEMORY_VALUE_CHARS);
}

export interface ParseMemoriesResult {
  memories: ParsedMemory[];
  /** Keys dropped by the PII filter. Keys only — logging a value logs the PII. */
  droppedForPii: string[];
}

/**
 * Parse a raw model reply into validated memories.
 *
 * A malformed reply yields an empty list, never an exception: distillation is
 * best-effort background work and must not become an error path.
 */
export function parseMemories(raw: string): ParseMemoriesResult {
  const root = extractJsonObject(raw);
  if (!root || typeof root !== 'object') return { memories: [], droppedForPii: [] };

  const list = (root as { memories?: unknown }).memories;
  if (!Array.isArray(list)) return { memories: [], droppedForPii: [] };

  const memories: ParsedMemory[] = [];
  const droppedForPii: string[] = [];
  const seen = new Set<string>();

  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const { kind: rawKind, key: rawKey, value: rawValue } = entry as Record<string, unknown>;

    // Dropped, not defaulted. Unlike an insight's category there is no sensible
    // fallback here, and a kind we did not ask for means the model was not
    // following the schema — which makes the rest of the entry suspect too.
    const kind = typeof rawKind === 'string' ? KIND_BY_NAME[rawKind.toLowerCase()] : undefined;
    if (!kind) continue;

    const key = normalizeKey(rawKey);
    const value = normalizeValue(rawValue);
    if (!key || !value) continue;

    if (looksLikePii(value)) {
      droppedForPii.push(key);
      continue;
    }

    if (seen.has(key)) continue;
    seen.add(key);
    memories.push({ kind, key, value });
    if (memories.length >= MEMORY_MAX_PER_CONVERSATION) break;
  }

  return { memories, droppedForPii };
}

/** Render stored memories as prompt lines, newest first. */
export function buildMemoryLines(memories: { value: string }[]): string[] {
  return memories.map((m) => m.value);
}
