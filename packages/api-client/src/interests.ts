/**
 * The canonical topic taxonomy for the onboarding interest picker. Each `id` is
 * the **lowercase category slug** exactly as it appears on `NewsletterSender.category`
 * (mirrors the search-service catalog in `services/search/app/catalog.py`), so a
 * declared interest matches real senders in the recommendation content score.
 * `label` is the human-facing chip text. Order is roughly by catalog breadth.
 *
 * This is the single source of truth for the UI; the API validates interests as
 * bounded lowercase slugs rather than importing this list, so an unknown slug is
 * harmless (it simply never matches a sender).
 */
export interface InterestTopic {
  /** Lowercase category slug stored on the user and matched against senders. */
  id: string;
  /** Chip label shown in the picker. */
  label: string;
}

export const INTEREST_TOPICS: readonly InterestTopic[] = [
  { id: 'tech', label: 'Tech' },
  { id: 'ai', label: 'AI' },
  { id: 'business', label: 'Business' },
  { id: 'finance', label: 'Finance' },
  { id: 'startups', label: 'Startups' },
  { id: 'news', label: 'News' },
  { id: 'politics', label: 'Politics' },
  { id: 'culture', label: 'Culture' },
  { id: 'design', label: 'Design' },
  { id: 'science', label: 'Science' },
  { id: 'health', label: 'Health' },
  { id: 'sports', label: 'Sports' },
  { id: 'crypto', label: 'Crypto' },
  { id: 'food', label: 'Food' },
  { id: 'gaming', label: 'Gaming' },
] as const;

/** Fast membership set of valid interest ids. */
export const INTEREST_IDS: ReadonlySet<string> = new Set(INTEREST_TOPICS.map((t) => t.id));

/** Max interests we let a user select / persist — a sane storage backstop. */
export const MAX_INTERESTS = INTEREST_TOPICS.length;

/**
 * Normalises a raw interest list to canonical, deduped, known slugs in taxonomy
 * order. Used by the client before sending; the server does its own bounding.
 */
export function normaliseInterests(raw: readonly string[]): string[] {
  const seen = new Set<string>();
  for (const value of raw) {
    const slug = value.trim().toLowerCase();
    if (INTEREST_IDS.has(slug)) seen.add(slug);
  }
  return INTEREST_TOPICS.filter((t) => seen.has(t.id)).map((t) => t.id);
}
