/**
 * Grouping per-edition insights into cross-newsletter stories.
 *
 * The Intelligence feed summarised each edition independently, so a story
 * several newsletters covered on the same day produced several near-identical
 * cards. On real production data one morning, the US jobs report arrived twice
 * (scored 8 both times, filed once as `news` and once as `finance`) and youth-
 * sports private equity three times. That is both the missing synthesis and the
 * clutter — one defect, not two.
 *
 * Deterministic and pure: no model call, so grouping costs nothing, runs inside
 * the feed request, and is unit-testable. Tuned against a captured snapshot of
 * 21 real insights across 6 newsletters rather than invented examples.
 *
 * Two properties of that real data drove the design:
 *
 * 1. **Category is not a grouping key.** The same jobs report was filed `news`
 *    by one edition and `finance` by another. Grouping on category would have
 *    split it and merged unrelated business stories.
 *
 * 2. **Entities are noisy in roundup newsletters.** A "Simply Explained" issue
 *    about an AI security breach listed `Google, DORA, NASA, Voyager 1, Alpha
 *    Centauri, IKEA` — entities drawn from *other items in the same roundup*.
 *    Unweighted entity overlap therefore invents links. IDF weighting is what
 *    defuses this: a term shared by many editions in the window carries almost
 *    no weight, so the connective tissue has to be something specific.
 */

/**
 * Terms that carry no topical signal. Deliberately small — the IDF weighting
 * below does most of the work, and an over-long list starts deleting the
 * specifics ("US", "Fed") that make two headlines about one event match.
 */
const STOP_TERMS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'over',
  'after',
  'amid',
  'its',
  'their',
  'his',
  'her',
  'new',
  'says',
  'say',
  'said',
  'will',
  'has',
  'have',
  'are',
  'was',
  'were',
  'been',
  'more',
  'most',
  'than',
  'but',
  'not',
  'you',
  'your',
]);

/** Lowercase, strip punctuation, drop stop terms and very short tokens. */
function normalizeTerms(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOP_TERMS.has(t));
}

/**
 * The bag of terms an insight is compared on.
 *
 * Uses **all four text fields**, and that is a measured choice rather than a
 * thorough-sounding one. Scored against the real snapshot, headline+entities
 * alone separated the worst true pair (0.210) from the top false pair (0.127)
 * by only 0.082 — too thin to pick a threshold safely. Adding key points and
 * the summary widens that gap to 0.228 (0.451 vs 0.223) and pulls the true
 * pairs together, because two write-ups of one event restate the same
 * specifics even when their headlines are worded differently.
 */
export function termsFor(item: ClusterableInsight): Set<string> {
  const terms = new Set<string>();
  for (const text of [item.headline ?? '', item.summary ?? '', ...(item.keyPoints ?? [])]) {
    for (const t of normalizeTerms(text)) terms.add(t);
  }
  for (const entity of item.entities ?? []) {
    for (const t of normalizeTerms(entity)) terms.add(t);
  }
  return terms;
}

export interface ClusterableInsight {
  issueId: string;
  headline: string | null;
  summary: string;
  keyPoints: string[];
  entities: string[];
  category: string | null;
  importanceScore: number | null;
  /**
   * The sender's domain, **not** its row id. One publication can own several
   * `NewsletterSender` rows — Morning Brew has two in production — so counting
   * distinct ids would report "covered by 2 newsletters" for one newsletter.
   */
  senderDomain: string;
  receivedAt: string;
}

export interface Story<T extends ClusterableInsight = ClusterableInsight> {
  /** The highest-scoring member — what the card leads with. */
  lead: T;
  /** Every member including the lead, most important first. */
  members: T[];
  /** Distinct senders covering this story. */
  senderCount: number;
}

/**
 * How alike two insights are, 0..1.
 *
 * IDF-weighted cosine over the shared term bag. The weighting is the part that
 * matters: "Donald Trump" appears across half the window and contributes almost
 * nothing, while "Raj Grewal" appears once and is decisive. Without it the
 * roundup newsletters — which list a dozen unrelated entities — attach
 * themselves to everything.
 */
export function similarity(a: Set<string>, b: Set<string>, idf: Map<string, number>): number {
  let shared = 0;
  for (const t of a) if (b.has(t)) shared += idf.get(t) ?? 0;
  if (shared === 0) return 0;

  let normA = 0;
  for (const t of a) normA += idf.get(t) ?? 0;
  let normB = 0;
  for (const t of b) normB += idf.get(t) ?? 0;
  if (normA === 0 || normB === 0) return 0;

  return shared / Math.sqrt(normA * normB);
}

/** Inverse document frequency across the window. */
export function buildIdf(termSets: Set<string>[]): Map<string, number> {
  const df = new Map<string, number>();
  for (const set of termSets) for (const t of set) df.set(t, (df.get(t) ?? 0) + 1);

  const n = Math.max(termSets.length, 1);
  const idf = new Map<string, number>();
  // `log(1 + (n - df)/df)`, which is exactly 0 when a term appears in every
  // document and grows as it gets rarer. The obvious `log(1 + n/df)` does *not*
  // have that floor — it returns log(2) ≈ 0.69 for a term in all of them, so
  // "Donald Trump" would still have pulled unrelated politics stories together.
  // Caught by the unit test asserting the zero, not by reading the formula.
  for (const [t, count] of df) idf.set(t, Math.log(1 + (n - count) / count));
  return idf;
}

/**
 * Similarity above which two insights are the same story.
 *
 * Sits in the middle of a measured gap rather than being guessed. On the real
 * snapshot the worst genuine pair scores 0.451 and the closest non-pair 0.223,
 * so 0.35 clears both with room either side. Nudged toward precision on
 * purpose: wrongly merging two stories hides one from the reader entirely,
 * while wrongly splitting one only shows a duplicate — the same failure the
 * feed already had.
 */
export const SIMILARITY_THRESHOLD = 0.35;

const score = (i: ClusterableInsight): number => i.importanceScore ?? 0;

/**
 * Group insights into stories, most important story first.
 *
 * Quality depends on having a **window to weigh against** — IDF is meaningless
 * over two or three documents, where every term looks equally rare. That is a
 * property of the approach, not a defect: the feed always clusters a whole
 * 36-hour window, and the tests below use a realistic corpus for the same
 * reason.
 *
 * Greedy single-pass agglomeration, comparing each candidate **only against a
 * cluster's lead** rather than any member. Comparing against all members lets
 * clusters chain — A resembles B and B resembles C, so C joins a cluster it has
 * nothing to do with — which on this data set dragged three unrelated business
 * stories into the youth-sports group. Anchoring on the lead keeps every member
 * within one hop of the same subject.
 */
export function clusterInsights<T extends ClusterableInsight>(
  items: T[],
  threshold: number = SIMILARITY_THRESHOLD,
): Story<T>[] {
  if (items.length === 0) return [];

  // Strongest first, so the most important edition anchors its story and
  // becomes the headline the reader sees.
  const ordered = [...items].sort(
    (a, b) => score(b) - score(a) || b.receivedAt.localeCompare(a.receivedAt),
  );
  const termSets = ordered.map(termsFor);
  const idf = buildIdf(termSets);

  const clusters: { lead: T; leadTerms: Set<string>; members: T[] }[] = [];

  ordered.forEach((item, i) => {
    const terms = termSets[i];
    if (!terms) return;

    let best: (typeof clusters)[number] | undefined;
    let bestScore = threshold;
    for (const cluster of clusters) {
      // Same-newsletter duplicates are kept in the cluster — collapsing a story
      // one publication ran three times is half the point. Only `senderCount`
      // distinguishes a genuinely cross-newsletter story for the UI.
      const s = similarity(terms, cluster.leadTerms, idf);
      if (s > bestScore) {
        bestScore = s;
        best = cluster;
      }
    }

    if (best) best.members.push(item);
    else clusters.push({ lead: item, leadTerms: terms, members: [item] });
  });

  return clusters.map((c) => ({
    lead: c.lead,
    members: c.members,
    senderCount: new Set(c.members.map((m) => m.senderDomain)).size,
  }));
}
