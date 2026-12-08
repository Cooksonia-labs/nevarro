/**
 * Comparison pages: Nevarro versus a named competitor.
 *
 * These are the highest-risk pages on the site. Everything else makes claims
 * about publications who mostly will not notice; this makes claims about a
 * company that is watching, and an inaccurate comparison page is the kind of
 * thing a competitor corrects publicly — and that correction outranks you.
 *
 * FOUR RULES, and the types below enforce three of them.
 *
 * 1. NO UNKNOWNS. Every row states both sides. A "?" means the research was not
 *    done, so there is no representation for it — a row either has both values
 *    or it does not exist. Where a fact could not be established from the
 *    competitor's own material, the row was DROPPED rather than guessed;
 *    `droppedRows` records which and why, because "we could not find out" is a
 *    result worth keeping.
 *
 * 2. SAY WHERE THEY WIN. `winner` is required per row and `'them'` is a normal
 *    value. A comparison page where the author wins every row is not a
 *    comparison, it is an advertisement, and readers can tell. The test fails if
 *    no row goes to the competitor.
 *
 * 3. VERIFIED ON THE DAY, AND DATED ON THE PAGE. `checkedOn` is rendered to the
 *    reader. Competitor pricing changes; a page that quietly goes stale is a
 *    page that quietly becomes false. Every claim below was read from the
 *    competitor's own site or docs on that date, and `sources` records where.
 *
 * 4. OUR OWN COLUMN IS HELD TO THE SAME STANDARD. This is where the landing
 *    page's "native-feel iOS & Android app" claim was caught — `apps/mobile` has
 *    no `eas.json` and is in no store, so "web only" is what goes in the table.
 *    See followups/unshipped-platform-claims.md.
 */

import { publications } from '@nevarro/catalog';

/**
 * The catalogue size, DERIVED — never typed.
 *
 * These pages said "237 publications" for a while after the catalogue had grown
 * to 575: `sync-from-seed.mjs` published the crawler's rows in #576 and the four
 * hand-written sentences quoting the old number stayed behind, on four indexable
 * pages, understating the product by 338. followups/comparison-page-maintenance.md
 * had even predicted it — it lists "Catalogue is 237 publications" with "what
 * would falsify it: a sync-from-seed.mjs run".
 *
 * A literal here is a claim that goes stale silently, in the one place on the
 * site where a wrong number is most likely to be noticed and corrected in
 * public. Read it from the data instead, and let `tests/comparisons` fail on any
 * hard-coded count that creeps back in.
 */
const CATALOG_SIZE = publications.length;

/**
 * What backs the claim in the `nevarro` cell.
 *
 * A false claim about our own product is worse than one about a competitor's:
 * it is the one a new user discovers within a day, and they discover it after
 * they have already trusted us.
 *
 * **There is deliberately no `'UNPROVEN'` status.** A feature that has never been
 * verified end to end cannot be given one here, because the type has nowhere to
 * put it — the compiler is the guard rather than a rule someone has to remember.
 * Things in that state live in `UNPROVEN_CLAIMS` below: recorded, and not on a
 * page.
 *
 * `basis` is required and is the part that does the work. A status on its own is
 * an assertion; a status plus "probed /newsletters on 2026-09-13, HTTP 200, 24
 * cards" is something the next person can re-run and disagree with. Where the
 * basis is weaker than a production probe — a test suite rather than a live
 * check — it says so, because hiding that inside a confident-looking bucket name
 * is how an honest classification stops being one.
 */
export interface NevarroEvidence {
  /** `WORKS` — demonstrated working. `PARTIAL` — works, with a limitation the cell states. */
  status: 'WORKS' | 'PARTIAL';
  /** How it was established. Names a probe and date, or the test that covers it. */
  basis: string;
}

export interface ComparisonRow {
  label: string;
  nevarro: string;
  them: string;
  /** Who this row favours. `'them'` is expected to appear; `'even'` is fine. */
  winner: 'us' | 'them' | 'even';
  /** Optional one-line context. Never used to soften a row we lose. */
  note?: string;
  /** What backs OUR side of this row. Not rendered — this is governance, not copy. */
  nevarroEvidence: NevarroEvidence;
}

/**
 * Claims about Nevarro that are NOT allowed on a comparison page, and why.
 *
 * Kept as data rather than as a comment so the tests can assert none of these
 * phrases appears in any rendered string. Removing something from this list is a
 * decision that needs evidence attached to it.
 */
export const UNPROVEN_CLAIMS: Array<{ claim: string; why: string }> = [
  {
    claim: 'one-click subscribe',
    why: 'The subscribe cascade has never had an edition confirmed delivered. The last measurement found 172 of 237 with a locatable signup form — a CANDIDATE figure — and `verified` at 0. Offering a stranger a tap that may not work is the worst possible first impression, so no comparison row claims it. Meco\'s "One Tap Unsubscribe" is a different thing and is attributed to Meco.',
  },
  {
    claim: 'mobile app',
    why: '`apps/mobile` exists but has no `eas.json` and is in no store, so "web only" is what the platform rows say. See followups/unshipped-platform-claims.md.',
  },
  {
    claim: 'delivered newsletter volume',
    why: 'No figure for editions delivered has been measured in production, so no row quotes one.',
  },
];

export interface Comparison {
  /** URL slug: `/compare/<slug>`. */
  slug: string;
  competitor: string;
  heading: string;
  intro: string;
  /** ISO date every competitor claim was verified against their live site. */
  checkedOn: string;
  /** Where each claim was read. Rendered on the page. */
  sources: Array<{ label: string; url: string }>;
  rows: ComparisonRow[];
  /**
   * Rows deliberately not published, and why. Rendered on the page — saying
   * "we could not establish this" is more honest than a confident guess, and it
   * tells a competitor exactly what to send us if we got the scope wrong.
   */
  droppedRows: Array<{ label: string; why: string }>;
  /** The honest summary, including who should pick the competitor. */
  verdictUs: string;
  verdictThem: string;
}

export const COMPARISONS: Comparison[] = [
  {
    slug: 'nevarro-vs-meco',
    competitor: 'Meco',
    heading: 'Nevarro vs Meco',
    intro:
      'Meco and Nevarro solve the same problem — newsletters drowning in a work inbox — and they make different bets about how. Meco is a mature mobile-first reader with a paid tier; Nevarro is a web app in public beta whose distinctive idea is telling you what your newsletter subscriptions actually cost. This compares them on what each one publicly documents.',
    checkedOn: '2026-09-13',
    sources: [
      { label: 'Meco — product overview', url: 'https://www.meco.app/' },
      {
        label: 'Meco PRO — pricing and features',
        url: 'https://docs.meco.app/docs/meco-pro/overview',
      },
    ],
    rows: [
      {
        label: 'Price',
        nevarro:
          'Free, with every feature open to every account and no paid plan. Nevarro is open source under the AGPL-3.0 licence, so you can also run your own copy.',
        them: 'Free tier, plus Meco PRO at $39.99/year with a 7-day free trial, or $4.99/month with no trial.',
        winner: 'us',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'Release state rather than a production probe: PAYWALL is false in apps/web/src/lib/paywall.ts and PLAN_ENFORCEMENT is pinned false in apps/api/src/config.ts, so no plan gates any feature, and the source is public under the LICENSE file at the repository root.',
        },
        note: 'On price alone Nevarro costs nothing, and nothing below is held back by plan. That is not the same as more product: what Meco PRO buys — offline reading and mobile apps — Nevarro does not have at any price.',
      },
      {
        label: 'Where you can read',
        nevarro: 'Web, in any browser.',
        them: 'Web, iOS and Android.',
        winner: 'them',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'probed on nevarroapp.com 2026-09-13: the site serves as a web app over HTTPS. The absence of a mobile app is the claim here, and apps/mobile has no eas.json and no store listing — followups/unshipped-platform-claims.md.',
        },
        note: "Meco ships real mobile apps. Nevarro's are in development and are not in any store, so this row is not close.",
      },
      {
        label: 'Getting newsletters in',
        nevarro:
          'A dedicated address per account, plus a separate alias per subscription so you can see which publication leaked an address.',
        them: 'A dedicated Meco address, or connect an existing Gmail or Outlook account and import what you already subscribe to.',
        winner: 'them',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'Per-account address and per-subscription alias are core ingestion, covered by apps/api/tests/alias-handed-to-owner.test.ts and subscription-email-privacy.test.ts. NOT demonstrable anonymously — it is behind sign-in, so there is no production probe for it.',
        },
        note: 'Connecting an existing inbox is a materially easier start than re-subscribing, and Nevarro has no equivalent.',
      },
      {
        label: 'Offline reading',
        nevarro: 'Not supported.',
        them: 'Meco PRO only.',
        winner: 'them',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'A negative claim: nothing is asserted to work, so there is nothing to over-claim. No service worker caches editions for offline use.',
        },
      },
      {
        label: 'Unsubscribing',
        nevarro: 'Built, and open to every account — Nevarro has no paid plan.',
        them: 'Documented as a Meco feature, "One Tap Unsubscribe".',
        winner: 'them',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'Built and reachable for every account: no plan gate applies, because PAYWALL is false and PLAN_ENFORCEMENT is pinned false. NOT demonstrable anonymously — behind sign-in.',
        },
        note: 'Both ship a working unsubscribe. Meco gets the row for doing it in one tap on mobile too, and does not state which tier theirs belongs to, so that is left unsaid rather than assumed.',
      },
      {
        label: 'Finding new newsletters',
        nevarro: `A public, browsable directory covering the ${CATALOG_SIZE} publications in the catalogue, readable without an account.`,
        them: 'Personalised recommendations and an in-app explore surface. Meco publishes no catalogue size, so the two are not size-comparable.',
        winner: 'even',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'probed on nevarroapp.com 2026-09-13: /newsletters returns 200 signed out with 24 cards, /newsletter/stratechery 200, /best/ai-newsletters 200.',
        },
        note: 'Different shapes rather than better and worse: Nevarro publishes a browsable list, Meco personalises suggestions to what you already read.',
      },
      {
        label: 'What your newsletters cost you',
        nevarro:
          'Tracks spend across paid subscriptions, cost per read, and which ones you are paying for and not opening. Every account has all of it.',
        them: 'Not part of what Meco documents.',
        winner: 'us',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'Spend tracking and cost-per-read are shipped surfaces with no plan gate: the client gate in cost/SubscriptionRow reads PAYWALL, which is false. NOT demonstrable anonymously — behind sign-in.',
        },
        note: 'This is the thing Nevarro is actually for, and the clearest reason to pick it.',
      },
    ],
    droppedRows: [
      {
        label: 'Saving and highlighting',
        why: 'This row read "Included, at no cost." against "Meco PRO only." and was conceded to us. It stopped being true in two directions at once. Nevarro REMOVED highlighting, so half of our side no longer exists; and Meco\'s own docs list "Bookmark newsletters you want to come back to later" under the FREE tier, with highlighting the part PRO gates — so narrowing the row to saving alone would have made the competitor cell false rather than fixing it. Saving is free on both, which distinguishes nothing, and highlighting is now theirs alone. A row that is either false or empty is not a row.',
      },
      {
        label: 'AI summaries',
        why: "Meco documents AI summaries as a PRO feature, and Nevarro has a summary endpoint — but Nevarro's depends on an AI credential being configured, and we could not verify from outside what is enabled in production. A row we cannot state for our own side is not a row.",
      },
      {
        label: 'Listening / audio',
        why: "Meco documents AI audio roundups and personalised podcasts — generated audio. Nevarro reads an edition aloud with the browser's own speech synthesis, which needs no credential and is open to everyone, but it generates nothing: no roundups, no podcast feed. The two are different enough that one row cannot score them, and the server-side synthesized voice that would be comparable is an API route with no caller in the app.",
      },
      {
        label: 'Catalogue size',
        why: `Nevarro publishes pages from a catalogue of ${CATALOG_SIZE} publications. Meco publishes no equivalent figure anywhere on its site or docs, so there is no second number to put beside it. The discovery row above compares the shape of the two surfaces instead, which is a thing both sides actually document.`,
      },
      {
        label: 'Privacy and data handling',
        why: 'Comparing privacy practices needs a careful reading of both privacy policies, not a feature-page skim. Getting this wrong about a competitor is the worst version of getting it wrong, so it is dropped until someone does the reading properly.',
      },
    ],
    verdictUs:
      'Pick Nevarro if you pay for newsletters and want to see what that is costing you, if you read mostly at a desk, and if you want saving at no cost. Go in knowing it is a beta, and that it is free and open source — every feature is open to every account.',
    verdictThem:
      'Pick Meco if you read on a phone — it has real iOS and Android apps and Nevarro does not — or if you want to connect an existing Gmail or Outlook inbox rather than re-subscribing to everything, or if you read offline, or if you want one-tap unsubscribe. Meco is also the only one of the two with a paid tier you can actually buy, which is worth something on its own: a working subscription is a product that has to keep working.',
  },
  {
    slug: 'nevarro-vs-readwise-reader',
    competitor: 'Readwise Reader',
    heading: 'Nevarro vs Readwise Reader',
    intro:
      'These are not the same kind of product, and the honest comparison starts there. Reader is a read-later app for everything you read — articles, PDFs, EPUBs, newsletters, RSS, YouTube, X threads — and it is sold as part of a Readwise subscription built around highlighting and revisiting what you saved. Nevarro only handles email newsletters, is a web app in public beta, and its distinctive idea is telling you what your newsletter subscriptions cost. If you want one place for everything you read, that question is mostly settled before the table starts.',
    checkedOn: '2026-09-13',
    sources: [
      { label: 'Readwise — pricing', url: 'https://readwise.io/pricing' },
      { label: 'Readwise Reader — product page', url: 'https://readwise.io/read' },
    ],
    rows: [
      {
        label: 'Price',
        nevarro:
          'Free, with every feature open to every account and no paid plan. Nevarro is open source under the AGPL-3.0 licence, so you can also run your own copy.',
        them: 'Reader is not sold separately — it comes with the full Readwise plan at $9.99/month billed annually, or $12.99 billed monthly. The cheaper Lite plan at $5.59/month does not include it. Free for the first 30 days, with a 50% academic discount.',
        winner: 'us',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'Release state rather than a production probe: PAYWALL is false in apps/web/src/lib/paywall.ts and PLAN_ENFORCEMENT is pinned false in apps/api/src/config.ts, so no plan gates any feature, and the source is public under the LICENSE file at the repository root.',
        },
        note: 'Narrowly, on price alone: Nevarro is free indefinitely, with every feature, and after 30 days Reader is not. You get considerably more product for the $9.99.',
      },
      {
        label: 'What it will hold',
        nevarro: 'Email newsletters. That is the whole scope.',
        them: 'Articles, PDFs, EPUBs, email newsletters, RSS feeds, YouTube videos and X threads.',
        winner: 'them',
        nevarroEvidence: {
          status: 'WORKS',
          basis: 'A negative claim — the scope limit is the claim, and nothing asserts capability.',
        },
        note: 'Not close, and not a gap Nevarro is trying to close — but if your reading is not exclusively newsletters, this row is probably the whole decision.',
      },
      {
        label: 'Where you can read',
        nevarro: 'Web, in any browser.',
        them: 'Web app, browser extensions for Chrome, Firefox and Safari, desktop apps for Mac and Windows, mobile apps for iOS and Android, a viewing mode for e-ink devices, and it can send documents to a Kindle.',
        winner: 'them',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'probed on nevarroapp.com 2026-09-13: the site serves as a web app over HTTPS. The absence of a mobile app is the claim here, and apps/mobile has no eas.json and no store listing — followups/unshipped-platform-claims.md.',
        },
      },
      {
        label: 'Offline reading',
        nevarro: 'Not supported.',
        them: 'Supported — "Reader also works offline".',
        winner: 'them',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'A negative claim: nothing is asserted to work, so there is nothing to over-claim. No service worker caches editions for offline use.',
        },
      },
      {
        label: 'Highlighting and what happens next',
        nevarro: 'Not supported.',
        them: 'Highlighting on any device, feeding the Daily Review spaced-repetition system and exporting to Notion, Obsidian and others.',
        winner: 'them',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'A negative claim: nothing is asserted to work, so there is nothing to over-claim. The reader highlight feature was REMOVED — no route, no client surface — so Nevarro has no highlighting at all, not merely no review and export. This basis previously read "Highlighting ships", which was true when it was written and false by the time it merged.',
        },
        note: 'Readwise started as a highlights product and it shows. If revisiting and exporting what you highlighted is the point, there is no contest here.',
      },
      {
        label: 'Finding new newsletters',
        nevarro: `A public, browsable directory covering the ${CATALOG_SIZE} publications in the catalogue, readable without an account.`,
        them: 'Not something the Reader product page describes — you bring subscriptions you already have.',
        winner: 'us',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'probed on nevarroapp.com 2026-09-13: /newsletters returns 200 signed out with 24 cards, /newsletter/stratechery 200, /best/ai-newsletters 200.',
        },
      },
      {
        label: 'What your newsletters cost you',
        nevarro:
          'Tracks spend across paid subscriptions, cost per read, and which ones you are paying for and not opening. Every account has all of it.',
        them: 'Not part of what Readwise documents.',
        winner: 'us',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'Spend tracking and cost-per-read are shipped surfaces with no plan gate: the client gate in cost/SubscriptionRow reads PAYWALL, which is false. NOT demonstrable anonymously — behind sign-in.',
        },
        note: 'The one thing Nevarro does that Reader does not attempt.',
      },
    ],
    droppedRows: [
      {
        label: 'How newsletters get in',
        why: 'Reader\'s product page says "Subscribe to your newsletters in Reader" but does not describe the mechanism, and we were not willing to assert a dedicated address we had not actually read on their site. Nevarro gives each account an address plus a per-subscription alias; what Reader does is theirs to state.',
      },
      {
        label: 'Reading aloud',
        why: "Reader turns any article, PDF or ebook into audio with AI voices. Nevarro's equivalent is built and working — browser speech over the whole edition, free and needing no credential — but it was withdrawn from the reading view on 2026-10-09 and sits behind READER_LISTEN_ENABLED, so no reader can reach it today. A row comparing a shipped feature to one we deliberately turned off would overstate our side; it returns when the flag does. (This row previously claimed the feature was live, and before that blamed Pro-gating for an outage that was really a crash — fixed in #642.)",
      },
      {
        label: 'AI features',
        why: "Reader documents Ghostreader, a GPT assistant for asking questions and simplifying text. Nevarro's AI surfaces — Ask, summaries, per-edition insights — are marked as not yet shipped in its own pricing data and render nothing without an AI credential configured. Comparing a working feature to one we describe internally as unshipped would be a claim about our side we cannot make.",
      },
      {
        label: 'Privacy and data handling',
        why: 'Comparing privacy practices needs a careful reading of both privacy policies, not a feature-page skim. Getting this wrong about a competitor is the worst version of getting it wrong, so it is dropped until someone does the reading properly.',
      },
    ],
    verdictUs:
      'Pick Nevarro if your reading really is only newsletters, if what you want is a view of what those subscriptions cost you, and if you would rather not pay anything to find out. It is a beta and it shows: web only, no offline. It is also free and open source, with every feature open to every account.',
    verdictThem:
      'Pick Readwise Reader if you read anything besides newsletters — it takes PDFs, EPUBs, RSS, YouTube and X threads, and Nevarro takes none of them. Pick it if you read on a phone, a desktop app, an e-ink device or a Kindle, if you read offline, or if you want highlights that come back to you through Daily Review and export into Notion or Obsidian. It is a mature, paid product with a decade of highlighting behind it, and for most people who read widely it is the better tool.',
  },
  {
    slug: 'nevarro-vs-matter',
    competitor: 'Matter',
    heading: 'Nevarro vs Matter',
    intro:
      'Matter is a read-later app for iPhone, iPad and web that takes articles, threads, PDFs, YouTube videos and podcasts, and leans hard on audio — it transcribes video and podcasts to time-synced text and reads articles aloud. Nevarro is a newsletter-only web app in public beta that tracks what your subscriptions cost. One thing to know before the table: Matter publishes no pricing page, so this comparison has no price row. What we could and could not establish is set out below.',
    checkedOn: '2026-09-13',
    sources: [
      { label: 'Matter — product site', url: 'https://www.getmatter.com/' },
      { label: 'Matter — business model post', url: 'https://www.getmatter.com/patron' },
      {
        label: 'Matter on the App Store (in-app purchase list)',
        url: 'https://apps.apple.com/us/app/matter-reading-app/id1501592184',
      },
    ],
    rows: [
      {
        label: 'What it will hold',
        nevarro: 'Email newsletters. That is the whole scope.',
        them: 'Articles, threads, PDFs, YouTube videos and podcast episodes.',
        winner: 'them',
        nevarroEvidence: {
          status: 'WORKS',
          basis: 'A negative claim — the scope limit is the claim, and nothing asserts capability.',
        },
      },
      {
        label: 'Where you can read',
        nevarro: 'Web, in any browser.',
        them: 'iPhone, iPad and web.',
        winner: 'them',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'probed on nevarroapp.com 2026-09-13: the site serves as a web app over HTTPS. The absence of a mobile app is the claim here, and apps/mobile has no eas.json and no store listing — followups/unshipped-platform-claims.md.',
        },
        note: "Matter ships real mobile apps. Nevarro's are in development and are in no store, so this row is not close.",
      },
      {
        label: 'Getting newsletters in',
        nevarro:
          'A dedicated address per account, plus a separate alias per subscription so you can see which publication leaked an address.',
        them: 'Connect Gmail, or use a unique Matter address; Matter says subscriptions arrive whether they are free or paid.',
        winner: 'them',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'Per-account address and per-subscription alias are core ingestion, covered by apps/api/tests/alias-handed-to-owner.test.ts and subscription-email-privacy.test.ts. NOT demonstrable anonymously — it is behind sign-in, so there is no production probe for it.',
        },
        note: 'Connecting an existing inbox is a materially easier start than re-subscribing, and Nevarro has no equivalent.',
      },
      {
        label: 'Audio',
        nevarro:
          'No audio. Reading aloud is built — browser speech over the whole edition — but it was withdrawn from the reading view on 2026-10-09 and no reader can reach it today. No synthesised voice and no transcription at any tier.',
        them: 'Reads articles aloud with synthesised speech, and transcribes saved YouTube videos and podcast episodes to time-synced text. Highlights can be made while listening.',
        winner: 'them',
        nevarroEvidence: {
          status: 'PARTIAL',
          basis:
            'Built and deliberately switched off: every entry point is gated on READER_LISTEN_ENABLED, which is false, so the feature is unreachable for every account regardless of plan. Stated as absent rather than present — the opposite error has been made on this row twice (see the readwise-reader "Reading aloud" note).',
        },
        note: 'Pro-gating was never what stood between a reader and audio here, and saying so was wrong: no plan gates anything, while the feature itself is turned off. Podcast and video transcription has no counterpart in Nevarro at all, at any tier.',
      },
      {
        label: 'Offline reading',
        nevarro: 'Not supported.',
        them: 'Full-text search works offline, including within an article.',
        winner: 'them',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'A negative claim: nothing is asserted to work, so there is nothing to over-claim. No service worker caches editions for offline use.',
        },
      },
      {
        label: 'Finding new newsletters',
        nevarro: `A public, browsable directory covering the ${CATALOG_SIZE} publications in the catalogue, readable without an account.`,
        them: 'Follow writers you already know, wherever they publish. Matter documents no browsable catalogue.',
        winner: 'even',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'probed on nevarroapp.com 2026-09-13: /newsletters returns 200 signed out with 24 cards, /newsletter/stratechery 200, /best/ai-newsletters 200.',
        },
        note: 'Two different jobs: Nevarro helps you find a publication you had not heard of, Matter helps you keep up with a person you already follow.',
      },
      {
        label: 'What your newsletters cost you',
        nevarro:
          'Tracks spend across paid subscriptions, cost per read, and which ones you are paying for and not opening. Every account has all of it.',
        them: 'Not part of what Matter documents.',
        winner: 'us',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'Spend tracking and cost-per-read are shipped surfaces with no plan gate: the client gate in cost/SubscriptionRow reads PAYWALL, which is false. NOT demonstrable anonymously — behind sign-in.',
        },
      },
    ],
    droppedRows: [
      {
        label: 'Price',
        why: 'We could not establish what Matter costs today, so there is no price row. getmatter.com has no pricing page — /pricing and /pricing-plans both 404. The one first-party figure we found, on the undated /patron post, is "Matter Premium will cost $8/month or $60/year", written in the future tense with no date or last-updated stamp. Its App Store listing contradicts that and itself: ten overlapping in-app purchases including Premium Monthly at both $7.99 and $14.99, Premium Annual at $79.99, Pro Annual at both $59.99 and $79.99, Premium at $99.99 and a Patron tier at $149.99. Apple lists legacy purchases alongside current ones, so that list cannot settle which price a new subscriber pays. Guessing here is exactly the mistake this page exists to avoid — if we have the scope wrong, Matter can tell us and we will publish the number.',
      },
      {
        label: 'Which features are free and which are paid',
        why: 'This follows from the price row. The only page describing the split is the same undated /patron post whose pricing is contradicted elsewhere, so we do not trust its tier boundaries either. The feature rows above therefore say what Matter can do without claiming which plan you need for it — that is a real limitation of this comparison and worth knowing when reading it.',
      },
      {
        label: 'Privacy and data handling',
        why: 'Comparing privacy practices needs a careful reading of both privacy policies, not a feature-page skim. Getting this wrong about a competitor is the worst version of getting it wrong, so it is dropped until someone does the reading properly.',
      },
    ],
    verdictUs:
      'Pick Nevarro if your reading is only newsletters and you want to see what those subscriptions cost you — a question Matter does not ask. Go in knowing it is a beta: web only, no offline, no audio. It is free and open source, with every feature open to every account.',
    verdictThem:
      'Pick Matter if you listen more than you read — it reads articles aloud and transcribes saved podcasts and YouTube videos to time-synced text, which Nevarro does not do at any tier. Pick it if you read on an iPhone or iPad, if you want to save more than newsletters, if you want to connect Gmail rather than re-subscribe to everything, or if you read offline. Matter is a shipped, mature app on real mobile platforms; Nevarro is a beta in a browser.',
  },
  {
    slug: 'nevarro-vs-feedly',
    competitor: 'Feedly',
    heading: 'Nevarro vs Feedly',
    intro:
      'Feedly is an RSS reader, and has been one for well over a decade. It follows sites, blogs, Google News and — on its second paid tier — newsletters, and it sells an AI layer that filters and de-duplicates a high-volume feed. Nevarro only handles email newsletters and only in a browser, and its distinctive idea is telling you what those subscriptions cost. If you want to follow the open web rather than your inbox, Feedly is the category and Nevarro is not in it.',
    checkedOn: '2026-09-13',
    sources: [{ label: 'Feedly — plans and pricing', url: 'https://feedly.com/i/pro' }],
    rows: [
      {
        label: 'Price',
        nevarro:
          'Free, with every feature open to every account and no paid plan. Nevarro is open source under the AGPL-3.0 licence, so you can also run your own copy.',
        them: 'A free plan, Pro at $6/month billed annually, and Pro+ listed at $12/month billed annually — shown at a promotional $8.25 for a first year on the date this was checked. Enterprise is quote-only.',
        winner: 'us',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'Release state rather than a production probe: PAYWALL is false in apps/web/src/lib/paywall.ts and PLAN_ENFORCEMENT is pinned false in apps/api/src/config.ts, so no plan gates any feature, and the source is public under the LICENSE file at the repository root.',
        },
        note: "On price alone Nevarro costs nothing, with every feature included. Feedly's paid tiers buy breadth Nevarro does not attempt — RSS, sites and news, not just newsletters.",
      },
      {
        label: 'Newsletters',
        nevarro:
          'The entire product. Every account gets a delivery address, and a separate alias per subscription.',
        them: '"Follow newsletters" is a Pro+ feature — the second paid tier, listed at $12/month billed annually. The free and Pro plans do not include it.',
        winner: 'us',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            "Same ingestion claim as 'Getting newsletters in' — per-account address plus per-subscription alias, test-covered, behind sign-in so no production probe.",
        },
        note: 'The clearest reason to prefer Nevarro here: what Feedly puts behind its second paid tier is the only thing Nevarro does.',
      },
      {
        label: 'What else it will follow',
        nevarro: 'Nothing else. Email newsletters only.',
        them: 'RSS feeds — up to 100 free, 1,000 on Pro, 2,500 on Pro+, 7,500 on Enterprise — plus Google News feeds and an RSS Builder for sites that publish no feed.',
        winner: 'them',
        nevarroEvidence: {
          status: 'WORKS',
          basis: 'A negative claim: email newsletters only. Nothing asserted to work.',
        },
        note: 'If you want to follow sites rather than inboxes, this row is the whole decision.',
      },
      {
        label: 'Where you can read',
        nevarro: 'Web, in any browser.',
        them: 'Web and mobile.',
        winner: 'them',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'probed on nevarroapp.com 2026-09-13: the site serves as a web app over HTTPS. The absence of a mobile app is the claim here, and apps/mobile has no eas.json and no store listing — followups/unshipped-platform-claims.md.',
        },
      },
      {
        label: 'Using it with a team',
        nevarro: 'Single-account only. No shared or team features of any kind.',
        them: 'Enterprise adds team feeds and boards, Slack and Microsoft Teams delivery, API access and SSO/SAML.',
        winner: 'them',
        nevarroEvidence: {
          status: 'WORKS',
          basis: 'A negative claim: no shared or team features exist. Nothing asserted to work.',
        },
      },
      {
        label: 'Filtering a high volume of reading',
        nevarro:
          'Stacks for grouping editions, unlimited for every account. No filtering or de-duplication of any kind.',
        them: 'Feedly AI on Pro+: mute filters, topic detection and de-duplication across feeds.',
        winner: 'them',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'Stacks ship for every account: `stackLimitFor` returns unlimited because PLAN_ENFORCEMENT is pinned false. The other half is a negative claim — there is no filtering or de-duplication — so nothing is asserted to work that does not.',
        },
        note: 'Built for a different scale of reading. Nevarro has nothing comparable to de-duplication across sources.',
      },
      {
        label: 'What your newsletters cost you',
        nevarro:
          'Tracks spend across paid subscriptions, cost per read, and which ones you are paying for and not opening. Every account has all of it.',
        them: 'Not part of what Feedly documents.',
        winner: 'us',
        nevarroEvidence: {
          status: 'WORKS',
          basis:
            'Spend tracking and cost-per-read are shipped surfaces with no plan gate: the client gate in cost/SubscriptionRow reads PAYWALL, which is false. NOT demonstrable anonymously — behind sign-in.',
        },
      },
    ],
    droppedRows: [
      {
        label: 'Finding new things to read',
        why: `Feedly lists "Search" as a Pro feature, but its plan page does not describe how you discover a source you have not already heard of, and we were not willing to characterise a discovery surface we had not used. Nevarro publishes a browsable directory of the ${CATALOG_SIZE} publications in its catalogue; what Feedly offers here is theirs to describe.`,
      },
      {
        label: 'AI features',
        why: "Feedly sells a real AI layer on Pro+ — mute filters, AI Feeds, topics and de-duplication. Nevarro's AI surfaces are marked as not yet shipped in its own pricing data and render nothing without an AI credential configured, so there is no honest second column. This is a row Feedly wins; we just cannot state by how much.",
      },
      {
        label: 'Privacy and data handling',
        why: 'Comparing privacy practices needs a careful reading of both privacy policies, not a feature-page skim. Getting this wrong about a competitor is the worst version of getting it wrong, so it is dropped until someone does the reading properly.',
      },
    ],
    verdictUs:
      'Pick Nevarro if what you actually have is a newsletter problem rather than a feed problem — you want every subscription in one place without paying for a tier that treats newsletters as an add-on, and you want to see what the paid ones are costing you. It is a beta: web only, single-user, no offline.',
    verdictThem:
      'Pick Feedly if you follow sites, blogs or news rather than only newsletters — it handles thousands of RSS feeds and can build one for a site that has none, and Nevarro reads nothing but email. Pick it if you need to filter high volume, where Feedly AI can mute and de-duplicate across sources. Pick it if you read on a phone, if you need team feeds, Slack delivery, SSO or an API, or if you simply want a reader that has been running for over a decade and has a paid plan you can buy today.',
  },
];

export function comparisonPath(slug: string): string {
  return `/compare/${slug}`;
}

/**
 * How long a price may be shown before we stop showing it.
 *
 * Matches the threshold `tests/comparisons.test.ts` fails at, and the two do
 * different jobs on purpose. The test stops a *rebuild* shipping a stale page;
 * it cannot do anything about HTML already sitting on a disk somewhere, because
 * deployed bytes do not re-run tests. This constant is the half that reaches the
 * reader: pre-rendering happens at build time, so a build after the deadline
 * emits the page with its prices already gone.
 *
 * Features rot far more slowly than prices, so the rest of the table stays.
 */
export const PRICING_STALE_AFTER_DAYS = 180;

/** Any currency figure — the thing that goes out of date without telling us. */
const PRICE_FIGURE = /[$€£]\s?\d/;

/**
 * Whether a row quotes a price on either side.
 *
 * Deliberately not "is the row labelled Price": prices leak into other rows —
 * Feedly's newsletter row quotes the Pro+ tier because that is the whole point
 * of the row — and a suppression that only caught the obvious one would leave
 * the stale figures it missed sitting in plain sight.
 */
export function quotesAPrice(row: ComparisonRow): boolean {
  return PRICE_FIGURE.test(row.nevarro) || PRICE_FIGURE.test(row.them);
}

export function pricingIsStale(checkedOn: string, now: number = Date.now()): boolean {
  return (now - Date.parse(checkedOn)) / 86_400_000 > PRICING_STALE_AFTER_DAYS;
}

/**
 * The rows to render. Every priced row disappears once the check has lapsed.
 *
 * A withdrawn price is recoverable — the reader is told to go and look. A price
 * that is confidently eighteen months old is the failure these pages exist to
 * avoid.
 */
export function visibleRows(c: Comparison, now: number = Date.now()): ComparisonRow[] {
  return pricingIsStale(c.checkedOn, now) ? c.rows.filter((r) => !quotesAPrice(r)) : c.rows;
}
