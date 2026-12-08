/**
 * Pull the JSON object out of a model response.
 *
 * Models asked for JSON return it fenced in ```json, wrapped in a sentence of
 * preamble, or bare, depending on the day. Slicing between the first `{` and the
 * last `}` handles all three without a format-specific parser.
 *
 * Returns null when there's nothing object-shaped — callers treat that as a
 * failed generation, not an empty result. Lifted out of `stack-review/parse.ts`
 * when the insight pipeline needed the same thing; that module still re-exports
 * it so its own tests and callers are unchanged.
 */
export function extractJsonObject(raw: string): unknown {
  const text = raw.trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}
