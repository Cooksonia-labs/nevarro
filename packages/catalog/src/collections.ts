/**
 * Curated "best of" lists.
 *
 * WHAT MAKES THESE DIFFERENT FROM A CATEGORY PAGE
 * ───────────────────────────────────────────────
 * A category page is a filter: everything we hold tagged `ai`, in name order. A
 * collection is an argument — a shorter list, chosen, with a sentence per entry
 * saying why it is here and who should pick it over the one above it.
 *
 * That sentence is the whole point. A category sorted by an arbitrary field
 * under a "best" headline is exactly the thin content that gets a domain
 * discounted, and it is worse than the category page it duplicates because it
 * also makes a claim ("best") it has done nothing to earn. If a list cannot be
 * written, it is not published.
 *
 * RULES
 * ─────
 * - Every entry needs a `reason` that DIFFERENTIATES it within this list. "It is
 *   a good AI newsletter" on a page of AI newsletters says nothing.
 * - Every entry must be an indexable publication — hand-written editorial and a
 *   signup URL that resolved. A "best of" list linking to a stub is a list that
 *   has not been checked.
 * - No readership numbers, prices, ratings or cadence claims. Same rules as
 *   `editorial.ts`; the same tests enforce them.
 * - No year in the slug. `/best/ai-newsletters`, never
 *   `/best/ai-newsletters-2026` — a year in a URL is permanent maintenance debt
 *   and a page that is visibly stale every January. The year lives in the title,
 *   in one constant, and gets bumped.
 */

/**
 * Bumped once a year. Deliberately one constant rather than a computed
 * `new Date().getFullYear()`: the pre-renderer bakes the title into a file, so a
 * computed year would silently change the served `<title>` on the first build
 * after midnight on 1 January — with no edit, no review, and no check that the
 * list under it is still current. Bumping this should be a moment where someone
 * re-reads the list.
 */
export const COLLECTION_YEAR = 2026;

/** Below this, the list is an argument nobody can make. Reported, not silent. */
export const MIN_COLLECTION_ENTRIES = 5;

/**
 * How long a review is good for before the page stops claiming a year.
 *
 * A list titled "The best AI newsletters in 2026" asserts that someone looked at
 * it during 2026. If nobody has, the title is the most confident thing on a
 * stale page — and the failure is silent, because nothing about an unreviewed
 * list looks different from a reviewed one.
 *
 * So the claim expires on its own. Past this, the title drops the year and the
 * page says nothing about currency; the list still publishes, because a list
 * that has not been re-read is not thereby wrong, it is just not something we
 * can date. Re-reading it and bumping `reviewedAt` is what brings the year back.
 */
export const COLLECTION_REVIEW_MAX_AGE_DAYS = 365;

/**
 * Is this collection's review recent enough to date the page?
 *
 * **Fails closed on an unparseable date.** A typo in `reviewedAt` must not be the
 * thing that lets a page assert currency forever — the safe direction when we
 * cannot tell how old a review is, is to stop claiming it is fresh.
 *
 * `now` is injectable so the expiry can be tested in both directions. Its default
 * is the moment this is called, which at build time is the moment the title is
 * baked into the file — which is the right question to ask, because that file is
 * what gets served until the next deploy.
 */
export function reviewIsCurrent(reviewedAt: string, now: Date = new Date()): boolean {
  const reviewed = Date.parse(reviewedAt);
  if (Number.isNaN(reviewed)) return false;
  const ageMs = now.getTime() - reviewed;
  // A future date is not "extra fresh" — it is a mistake, and treating it as
  // current would let one typo buy unlimited currency.
  if (ageMs < 0) return false;
  return ageMs <= COLLECTION_REVIEW_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
}

export interface CollectionEntry {
  /** Publication slug. Must be indexable. */
  slug: string;
  /** Why THIS one, on THIS list, versus the others on it. One or two sentences. */
  reason: string;
}

export interface Collection {
  /** URL slug. No year, ever. */
  slug: string;
  /** Rendered as the h1, without the year. */
  heading: string;
  /** Page title; `COLLECTION_YEAR` is appended by the meta builder. */
  titlePrefix: string;
  intro: string;
  /**
   * How this list was built, rendered on the page for the reader.
   *
   * The `intro` says what the list argues; this says how it was assembled, which
   * is a different question and the one a sceptical reader actually has. It has
   * to be something they can evaluate: "we ranked by our internal score" tells
   * them nothing and cannot be checked, whereas "covers the topic as its main
   * subject, signup page worked when we checked, and someone could write a
   * specific reason for it" can be held against the page in front of them.
   *
   * **Say hand-picked, because they are hand-picked.** There is no score behind
   * these lists. Implying one would be the fake algorithm that makes a "best of"
   * page untrustworthy the moment a reader looks closely — and it is a claim we
   * would then have to keep true.
   *
   * **Only describe an order the array actually has.** Each of these states the
   * real arrangement, and they differ because the arrangements differ; a
   * uniform sentence pasted across five lists would be false on at least three
   * of them. Where there is no meaningful order, say it is not a ranking.
   */
  method: string;
  /**
   * ISO date the list was last read end to end by a person.
   *
   * Not "last edited" — a typo fix is not a review. Bumping this is a claim that
   * someone re-read every entry and still stands behind the order, and it is
   * what puts the year back in the title (see `reviewIsCurrent`).
   */
  reviewedAt: string;
  entries: CollectionEntry[];
}

export const COLLECTIONS: Collection[] = [
  {
    slug: 'ai-newsletters',
    heading: 'The best AI newsletters',
    titlePrefix: 'The best AI newsletters',
    intro:
      'AI moves fast enough that the useful question is not "what happened" but "which layer do you care about" — the research, the tooling, the hardware underneath, or the policy around it. These are picked to cover those different layers rather than to repeat each other.',
    method:
      "Hand-picked, not scored. To qualify, AI has to be the newsletter's main subject rather than an occasional beat, its signup page had to work when we last checked, and someone here had to be able to write a specific reason for it. Ordered by how much background they assume — most technical first, friendliest last.",
    reviewedAt: '2026-09-13',
    entries: [
      {
        slug: 'import-ai',
        reason:
          'The one to read if you want the research and its policy consequences together. Jack Clark reads the papers closely and is unusually interested in what a capability implies for governance — a combination almost nothing else offers.',
      },
      {
        slug: 'the-batch',
        reason:
          'The best starting point for following research without reading arXiv. Andrew Ng explains papers rather than name-dropping them, which is rarer than it sounds.',
      },
      {
        slug: 'semianalysis',
        reason:
          'Read this when you want to know whether an announcement is physically buildable. It covers chips, fabs and datacentre economics — the layer under everything else on this list.',
      },
      {
        slug: 'bens-bites',
        reason:
          'For builders rather than researchers: what shipped, what it does, and whether it is usable yet. Closer to a product feed than an analysis piece, and deliberately so.',
      },
      {
        slug: 'tldr-ai',
        reason:
          'The most efficient of these. A handful of links, one line each — the right pick if you want to know what happened and nothing more.',
      },
      {
        slug: 'last-week-in-ai',
        reason:
          'The catch-up option. Broader and more neutral in register than the founder-written ones, which makes it the better choice if you have been away and want the week rather than a take on it.',
      },
      {
        slug: 'the-rundown-ai',
        reason:
          'Pitched at a general audience rather than practitioners. Choose it over the others if the field is adjacent to your work rather than in it.',
      },
      {
        slug: 'the-neuron',
        reason:
          'The least technical here, and the friendliest entry point if AI is new to you. Where the others assume context, this one supplies it.',
      },
    ],
  },
  {
    slug: 'technology-newsletters',
    heading: 'The best technology newsletters',
    titlePrefix: 'The best technology newsletters',
    intro:
      'Technology writing splits into three things that get lumped together: strategy analysis, reporting, and aggregation. These are the strongest of each, so the list is useful as a set rather than as five versions of the same newsletter.',
    method:
      'Hand-picked, not scored. Every entry covers the technology industry as its main subject, had a working signup page when we last checked, and earned a reason that distinguishes it from the others here. Ordered by the job each one does: analysis, then reporting, then aggregation.',
    reviewedAt: '2026-09-13',
    entries: [
      {
        slug: 'stratechery',
        reason:
          'The strategy pick, and the reference point most other tech analysis is arguing with. Read it for the frameworks — aggregation theory, platform dynamics — rather than for the news.',
      },
      {
        slug: 'platformer',
        reason:
          'The reporting pick. Casey Newton has sources inside the platform companies, so this is where decisions about moderation and policy surface before they are announced.',
      },
      {
        slug: 'the-information',
        reason:
          'The scoop pick. A real newsroom rather than one writer, and stories tend to land here first. The most serious commitment on this list.',
      },
      {
        slug: 'tldr',
        reason:
          'The aggregation pick. Heavily edited down to a sentence per link, which is the opposite of the long-form entries above and pairs well with any of them.',
      },
      {
        slug: 'hacker-newsletter',
        reason:
          'Solves the volume problem with Hacker News. Weekly and hand-picked, so you get the threads that held up without the daily habit.',
      },
    ],
  },
  {
    slug: 'business-newsletters',
    heading: 'The best business newsletters',
    titlePrefix: 'The best business newsletters',
    intro:
      'Most business newsletters are a daily digest with a joke in it. A few are something else — reported journalism, research with data behind it, or a writer with a distinctive lens. The list covers both, because the daily habit and the deep read are different jobs.',
    method:
      'Hand-picked, not scored. Each one takes business as its main subject, had a signup page that worked when we last checked, and comes with a note on who it is for. The order is not a ranking; the two daily digests sit together so you can pick one of them rather than both.',
    reviewedAt: '2026-09-13',
    entries: [
      {
        slug: 'not-boring',
        reason:
          'The company deep-dive. Long, diagrammed and explicitly optimistic — knowing the stance going in is part of reading it well.',
      },
      {
        slug: 'the-profile',
        reason:
          'People rather than companies. Reported profiles assembled from interviews and archives, about how individuals actually decide under pressure.',
      },
      {
        slug: 'cb-insights',
        reason:
          'The one with data underneath it. Charts from their own deal and patent records, which makes it the place to check a narrative everyone is already repeating.',
      },
      {
        slug: 'morning-brew',
        reason:
          'The daily habit, and the newsletter that made this format popular. Broad and quick; not where you go for depth, and it does not pretend otherwise.',
      },
      {
        slug: 'the-hustle',
        reason:
          'The same daily job as Morning Brew but tilted toward founders and odd stories. Pick one of the two, not both.',
      },
      {
        slug: 'the-ken',
        reason:
          'The best business journalism on Indian companies in English — one long reported story at a time, on sectors most coverage of India skips.',
      },
      {
        slug: 'trung-phan',
        reason:
          'Business and internet culture, genuinely funny, with real analysis under the memes. The one to read when the earnest entries above have worn you out.',
      },
      {
        slug: 'every',
        reason:
          'A bundle rather than one newsletter. You will not want every column, and the range is the point — good value if two of the writers land for you.',
      },
      {
        slug: 'workweek',
        reason:
          'Operator-written rather than staff-reported, across several verticals. Pick the writer, not the publication.',
      },
    ],
  },
  {
    slug: 'finance-newsletters',
    heading: 'The best finance newsletters',
    titlePrefix: 'The best finance newsletters',
    intro:
      'Finance writing is unusually good at the top and unusually bad below it. These are the ones that explain mechanics rather than narrate prices — and one of them is the reason a lot of people outside finance read finance at all.',
    method:
      'Hand-picked, not scored. Each entry covers finance as its main subject, had a working signup page when we last checked, and explains mechanics rather than narrating prices — that last one is why this list is short. Money Stuff leads because it is the one we would hand someone first; the rest are not ranked.',
    reviewedAt: '2026-09-13',
    entries: [
      {
        slug: 'money-stuff',
        reason:
          'The obvious first pick, and it earns it. Matt Levine is rigorous about market structure and very funny about the absurdity, which is why people with no stake in finance read it anyway.',
      },
      {
        slug: 'bits-about-money',
        reason:
          'The plumbing. Patrick McKenzie explains card networks, banks and fraud from having worked on them — the best available account of things most people never see.',
      },
      {
        slug: 'the-diff',
        reason:
          'The most demanding entry here. Byrne Hobart writes where finance and technology bend each other, and assumes you are comfortable in both. Rewards slow reading.',
      },
      {
        slug: 'axios-pro-rata',
        reason:
          'The deals desk. Dan Primack on venture rounds and M&A, in fast Axios house style — the industry-standard read for tracking private-market activity.',
      },
      {
        slug: 'the-daily-upside',
        reason:
          'More substance than a general news digest, less commitment than a terminal. Written by former bankers, which shows in what it chooses to explain.',
      },
      {
        slug: 'doomberg',
        reason:
          'Energy, commodities and physical constraints, argued from a strong point of view. Read it as a position rather than as neutral reporting — that is what it is for.',
      },
      {
        slug: 'finimize',
        reason:
          'The entry point. Defines its terms and assumes nothing, so it is the right pick if the others on this list assume more than you have.',
      },
    ],
  },
  {
    slug: 'startup-newsletters',
    heading: 'The best startup newsletters',
    titlePrefix: 'The best startup newsletters',
    intro:
      'Startup writing is dominated by US coverage and by people selling advice. These are chosen for the opposite: operators writing about mechanics they have run, and reporting on ecosystems most English-language coverage never reaches.',
    method:
      'Hand-picked, not scored. To qualify a newsletter had to be written for founders and operators rather than about them, have a signup page that worked when we last checked, and carry a reason specific to this list. The two operator-written picks lead because they are the most directly actionable; the rest are not ranked.',
    reviewedAt: '2026-09-13',
    entries: [
      {
        slug: 'saastr',
        reason:
          'The most directly useful if you sell software to businesses. Jason Lemkin on pricing, first sales hires and what churn is telling you — specific, opinionated, drawn from operating.',
      },
      {
        slug: 'andrew-chen',
        reason:
          'The consumer counterpart to SaaStr. Growth, network effects and cold-start problems, from someone who ran growth at Uber. The essays get cited years later.',
      },
      {
        slug: 'first-round-review',
        reason:
          'The tactical archive. Long interviews with operators about how they actually ran a reorg or built a team — written to be referred back to rather than skimmed.',
      },
      {
        slug: 'the-generalist',
        reason:
          'The long read. Researched company and investor profiles, published less often than everything else here, closer to a magazine feature.',
      },
      {
        slug: 'sifted',
        reason:
          'The one that is not about San Francisco. European startups covered as a single ecosystem, independently reported with FT backing.',
      },
      {
        slug: 'product-hunt-daily',
        reason:
          'A signal rather than a shortlist: what the maker community is paying attention to today. Skim it; expect one useful thing a week.',
      },
    ],
  },
];
