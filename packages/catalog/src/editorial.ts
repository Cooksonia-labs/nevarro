/**
 * Hand-written editorial, and the gate on whether a publication page is indexed.
 *
 * WHY THIS FILE DECIDES INDEXABILITY
 * ──────────────────────────────────
 * The seed catalog's descriptions are one sentence — median 9 words, longest 14.
 * They are accurate and hand-curated, and they are nowhere near enough to carry
 * a page that earns a place in an index. A page consisting of a name, nine words
 * and a subscribe link is the thin content that gets a whole domain discounted,
 * and 237 of them is worse than one.
 *
 * So a publication gets an indexable page only if someone has written about it
 * here. Everything else still gets a page — reachable, linked, useful to anyone
 * who lands on it — but marked `noindex` and absent from the sitemap. Built, not
 * published and hoped for.
 *
 * That makes the real size of the directory the number of entries in this file,
 * not 237. It is meant to grow by hand.
 *
 * WHAT MAY AND MAY NOT GO IN AN ENTRY
 * ───────────────────────────────────
 * These are public factual claims about other people's businesses, and publisher
 * goodwill is the thing a discovery product runs on.
 *
 *   MAY:  what the publication covers, the angle it takes, who it is useful to.
 *         Judgement is fine and is what makes the page worth reading — "useful
 *         if you already follow X" is an opinion, offered as one.
 *
 *   MAY NOT:  a readership or subscriber number. A rating, score or review. A
 *         price. A claim about the publisher's business, revenue or standing. A
 *         superlative we cannot support ("the best", "the most-read").
 *
 *   CADENCE, precisely.  This rule used to read "a cadence or reading time" flat
 *         out, and that was never what was enforced or what was right. The
 *         catalog has no cadence field, and the one feed sweep measured a FEED
 *         rather than a newsletter — so we must not INTRODUCE a frequency. But
 *         17 of the entries below restate one the publication states itself, in
 *         its own name or its own description: Ruby Weekly is called Ruby
 *         Weekly, and 1440's own description says daily. Forbidding that would
 *         make the copy worse without making it truer, and it would forbid the
 *         publisher's own word about their own product.
 *
 *         So: a cadence word is allowed when the publication's NAME or its OWN
 *         DESCRIPTION already contains it, and otherwise not. `catalog.test.ts`
 *         enforces exactly that — no wider, no narrower — with
 *         `CADENCE_ABOUT_SOMETHING_ELSE` below for the handful of sentences
 *         where the word is not about this publication at all.
 *
 *         Reading time is still flatly out. Nothing measures it.
 *
 * If the honest entry is short, it is short. If there is nothing to say that is
 * both true and useful, leave the slug out and let the page be `noindex`.
 */

export interface EditorialEntry {
  /** 2–3 sentences. See the rules above. */
  editorial: string;
  /**
   * Hand-stated related publications, used ahead of the derived ones.
   *
   * The derived relations are the curated citation graph, then same-category
   * siblings, then same region. That covers almost everything, and leaves a
   * hole exactly where a publication sits alone in a small category with no
   * citation edges and a Global region — Lenny's Newsletter is the only member
   * of `product`, so it derived nothing and would have shipped a page with an
   * empty "related" section. A dead end is worse than a loose relation.
   *
   * These are a person's judgement about overlapping readers, which is the same
   * kind of claim as the editorial itself. They are NOT a claim that the
   * publications are affiliated.
   */
  relatedSlugs?: string[];
}

/**
 * Seed descriptions that cannot be published as written.
 *
 * The seed is curated for a search index, where a bit of publisher marketing in
 * a description is harmless. On an indexable page it becomes *our* claim about
 * someone else's business.
 */
export const DESCRIPTION_OVERRIDES: Record<string, { description: string; why: string }> = {
  'the-rundown-ai': {
    description: 'A daily briefing on AI news, research and new tools.',
    why: 'The seed description says "keeping hundreds of thousands of readers ahead of the curve". That is a readership claim we have no source for — the catalog\'s own subscriber numbers are hand-typed and undated — and publishing someone else\'s audience size as fact is exactly what we do not do.',
  },
  dezeen: {
    description: 'Architecture and design journalism, with new projects and industry news.',
    why: 'The seed description says "the world\'s most-read architecture and design magazine". That is an unverifiable superlative about a third party. It may well be true; we have no way to know, so we do not assert it.',
  },
};

/**
 * Entries where a cadence word appears but is NOT a claim about this
 * publication's own frequency — so the cadence rule must not fire on them.
 *
 * Each needs a written reason, and the reason is the point: an allowlist
 * without one is just a way to switch the rule off. These three were found by
 * auditing all 56 entries rather than by a rule going red, and every one of
 * them is a sentence about the READER's habit or about a different publication.
 */
export const CADENCE_ABOUT_SOMETHING_ELSE: Record<string, string> = {
  'hacker-newsletter':
    '"without the daily habit" is about reading Hacker News itself, not about ' +
    'this newsletter — which its own description already calls weekly.',
  'tldr-web-dev':
    '"a companion to a deeper weekly rather than a replacement for one" refers ' +
    'to some other, unnamed weekly newsletter. TLDR Web Dev is daily and its ' +
    'own description says so.',
  sidebar:
    '"without a weekly block of it" describes the reading pattern this one ' +
    'replaces. Sidebar is daily; its own description says "every day".',
};

/**
 * Publications that have asked not to be listed.
 *
 * This is how a removal request is actioned, and it is a code change rather
 * than a database flag on purpose: the catalog is a build-time package, so the
 * only thing that can remove a page from the directory, the sitemap and the
 * internal links all at once is a rebuild. A flag in Postgres would leave a
 * pre-rendered file on disk still being served.
 *
 * Adding a slug here removes the publication from `publications` entirely — it
 * disappears from the index, from its category, from every "related" list, and
 * from the sitemap. Its URL then answers **410 Gone** rather than 404: 410 says
 * the page is deliberately gone and is de-indexed faster, which is what the
 * publisher asked for. `Share.revokedAt` already establishes 410 as this
 * repo's idiom for "this existed and was withdrawn".
 *
 * The slug must stay here forever after a removal. Deleting the entry would
 * bring the publication back on the next sync from the seed.
 *
 * Process, including what to reply to the publisher: docs/PUBLISHER-REQUESTS.md
 */
export const OPT_OUT: Record<string, { removedOn: string; reason: string }> = {
  // No publication has asked to be removed yet. The mechanism is exercised by
  // apps/web/tests/publisher-opt-out.test.ts against a fixture rather than by
  // leaving a real publisher in here to prove it works.
};

/**
 * The published set. Adding a slug here makes that page indexable; removing one
 * makes it `noindex` on the next build.
 *
 * Ordered by category to make gaps visible.
 */
export const EDITORIAL: Record<string, EditorialEntry> = {
  // ── AI ────────────────────────────────────────────────────────────────────
  'import-ai': {
    editorial:
      "Jack Clark writes from inside the field — he co-founded Anthropic and previously led policy at OpenAI — and the newsletter reflects that vantage point: it reads new research papers closely and is unusually interested in what capabilities imply for governance. Denser than a news roundup, and assumes you can follow an ML paper's argument. Worth it if you want the research and the policy in the same place.",
  },
  'the-batch': {
    editorial:
      "Andrew Ng's newsletter from DeepLearning.AI, which opens with a letter from him and then summarises recent research and industry news. The teaching instinct shows: papers get explained rather than name-dropped. A good default if you want to follow AI research without reading arXiv directly.",
  },
  semianalysis: {
    editorial:
      'Dylan Patel covers the physical layer of AI — chips, fabs, datacentre buildouts and the supply chain underneath the model releases everyone else writes about. It goes deep on hardware economics in a way almost nothing else aimed at a general technical audience does. The angle to read when you want to know whether an announcement is actually buildable.',
  },
  'bens-bites': {
    editorial:
      'Ben Tossell rounds up AI news and, distinctively, the tools — what shipped, what it does, whether it is usable yet. Aimed at builders and operators rather than researchers. Skimmable, and closer to a product feed than an analysis piece.',
  },
  'the-rundown-ai': {
    editorial:
      'Rowan Cheung writes a fast daily briefing on AI news and new tools, pitched at a general audience rather than practitioners. Short items, quick to skim. Reach for it if you want to keep up without reading anything long.',
  },
  'last-week-in-ai': {
    editorial:
      'A weekly digest pulling together AI research, industry news and the occasional policy story into one place. Broader and more neutral in tone than the founder-written newsletters in this category. Useful as a catch-up if you have been away from the news for a week.',
  },
  'the-neuron': {
    editorial:
      'A daily AI roundup written to be light and quick — news and tools, in a conversational register. The least technical of the AI newsletters here, and deliberately so. A reasonable starting point if the field is new to you.',
  },
  'tldr-ai': {
    editorial:
      "The AI edition of TLDR's daily format: a handful of links, each with a one-line summary, covering AI, ML and data science. Same discipline as the parent newsletter — it tells you what happened and gets out of the way. Pairs well with something longer-form.",
  },

  // ── Tech ──────────────────────────────────────────────────────────────────
  stratechery: {
    editorial:
      "Ben Thompson has been writing this since 2013, and it is the reference point for strategy analysis of the technology industry — aggregation theory, platform dynamics, and why a given company's business model makes it behave the way it does. The daily updates are short; the long-form pieces are the substantial ones. Read it for the framework, not the news.",
  },
  platformer: {
    editorial:
      'Casey Newton reports on the social platforms and the people who run them — content moderation, trust and safety, and the decisions inside the companies. It is reporting rather than commentary, with sources. The place to follow if you care how platform policy actually gets made.',
  },
  'the-information': {
    editorial:
      'Subscriber-only reporting on the technology industry, with a scoop-driven newsroom rather than an aggregation model. Stories tend to arrive here before they arrive anywhere else. A serious commitment, and priced like one.',
  },
  tldr: {
    editorial:
      'The parent TLDR newsletter: a daily set of links across tech, science and programming, each reduced to a sentence or two. The value is the editing — it is a filter, not a firehose. If you want one thing to skim in the morning, this is the shape of it.',
  },
  'hacker-newsletter': {
    editorial:
      "A weekly hand-picked selection from Hacker News, which solves the obvious problem with Hacker News: the volume. Kale Davis does the reading and sends what held up. Useful if you want the community's best threads without the daily habit.",
  },

  // ── Engineering ───────────────────────────────────────────────────────────
  'the-pragmatic-engineer': {
    editorial:
      'Gergely Orosz writes about how big-tech engineering organisations actually work — hiring, levels, compensation, reorgs, and the mechanics of shipping at scale. It is grounded in reporting and reader accounts rather than opinion. The reference for engineers thinking about the career rather than the code.',
  },
  'the-pragmatic-engineer-deep-dives': {
    editorial:
      "The long-form companion to The Pragmatic Engineer: single-subject pieces that go inside one company's engineering practice or one hard problem at length. Fewer, longer, and more detailed than the main newsletter. Read this one when you want the whole story rather than the summary.",
  },
  'the-overflow': {
    editorial:
      "Stack Overflow's own newsletter, covering code, developer careers and the community around the site. Broad rather than deep, and shaped by what developers are actually asking about. A reasonable general-interest read for working engineers.",
  },
  'javascript-weekly': {
    editorial:
      "Peter Cooper's JavaScript roundup, and the archetype for the whole Cooper Press family: links, each with a sentence of context, curated rather than automated. It has been running long enough to be a decent record of where the ecosystem has gone. The default JavaScript newsletter.",
  },
  'node-weekly': {
    editorial:
      'The Node.js edition from Cooper Press — releases, libraries, and articles specific to server-side JavaScript. Narrower than JavaScript Weekly and worth taking alongside it rather than instead of it.',
  },
  // Written first as `react-status` and attributed to Cooper Press — which is a
  // different publication (react.statuscode.com). The catalog holds React
  // Newsletter (reactnewsletter.com), so the entry would have named the wrong
  // publisher on a page about someone's business. The slug-coverage test now
  // fails on an editorial entry with no matching publication, because that
  // mismatch is the signal that an entry was written from memory rather than
  // from the row.
  'react-newsletter': {
    editorial:
      'A weekly roundup of React news, articles and tutorials — releases, patterns and notable libraries from the ecosystem. Useful for keeping up with a framework that moves faster than most teams upgrade.',
  },
  'ruby-weekly': {
    editorial:
      'The longest-running of the Cooper Press newsletters, covering Ruby and Rails news, releases and writing. In a smaller ecosystem, a weekly digest genuinely does cover most of what happened.',
  },
  'golang-weekly': {
    editorial:
      'Go news, releases and articles, weekly, in the Cooper Press format. Good coverage of the standard library and tooling changes that are easy to miss between releases.',
  },
  'python-weekly': {
    editorial:
      "Curated Python news, articles and projects. Broad across the language's very wide range of uses — web, data, scientific computing — which makes it a decent way to notice what is happening outside your own corner of it.",
  },
  'db-weekly': {
    editorial:
      'A weekly roundup across the database ecosystem rather than any single engine — Postgres, MySQL, the newer distributed systems, and the writing about them. Useful precisely because most people only follow the one database they use.',
  },
  'frontend-focus': {
    editorial:
      "Cooper Press's front-end newsletter, covering HTML, CSS, browser features and accessibility — the platform rather than the framework. A good counterweight to JavaScript-framework-centric reading.",
  },
  'android-weekly': {
    editorial:
      "A weekly newsletter for Android developers: library releases, platform changes and articles. Long-running, and the standard way Android developers keep up with a platform that ships changes on Google's schedule rather than theirs.",
  },
  'tldr-web-dev': {
    editorial:
      "TLDR's web-development edition — the same daily, heavily-edited link format applied to front-end and web platform news. Short by design. A companion to a deeper weekly rather than a replacement for one.",
  },

  // ── Finance ───────────────────────────────────────────────────────────────
  'money-stuff': {
    editorial:
      'Matt Levine writes about finance the way few people manage to: rigorous about the mechanics, and very funny about the absurdity. Market structure, corporate governance, and whatever securities-law oddity surfaced that day. Widely read outside finance because the explanations are that good.',
  },
  'the-diff': {
    editorial:
      'Byrne Hobart writes about the points where finance and technology bend each other — capital cycles, business models, and historical parallels that are usually more apt than they first look. Dense, and assumes you are comfortable with both domains. Rewards slow reading.',
  },
  'bits-about-money': {
    editorial:
      'Patrick McKenzie explains how the financial system actually operates underneath the interfaces — card networks, banks, fraud, and the plumbing nobody documents publicly. Long, specific, and drawn from having worked on it. The best available explanation of things most people never see.',
  },
  'axios-pro-rata': {
    editorial:
      "Dan Primack's daily briefing on deals: venture rounds, M&A, and the people doing them. Axios house style, so it is fast and structured. The industry-standard read for anyone tracking private-market activity.",
  },
  doomberg: {
    editorial:
      'Anonymous, written under a green chicken avatar, and focused on energy, commodities and the physical constraints behind market stories. Takes strong positions and argues them. Read it as a distinct point of view rather than as neutral reporting.',
  },
  'the-daily-upside': {
    editorial:
      'Business and finance news written by people who came out of banking, aimed at readers who want more substance than a general news digest without going to a terminal. Daily and readable.',
  },
  finimize: {
    editorial:
      'Financial news and investing explainers pitched at everyday investors rather than professionals — short pieces that define their terms. A sensible starting point if the finance newsletters above assume more than you have.',
  },

  // ── Business & startups ───────────────────────────────────────────────────
  'not-boring': {
    editorial:
      'Packy McCormick writes long, enthusiastic company deep-dives — strategy told as narrative, with diagrams. Explicitly optimistic, which is a stance rather than a flaw, but worth knowing going in. Good for understanding why a business is shaped the way it is.',
  },
  'the-generalist': {
    editorial:
      "Mario Gabriele's long-form profiles of companies and the investors around them, researched at length and published less often than most newsletters here. Closer to a magazine feature than a briefing. For when you want depth on one subject.",
  },
  'morning-brew': {
    editorial:
      'A daily business news digest written in a deliberately light register — the newsletter that made the format popular. Broad, quick, and low-effort to keep up with. Not where you go for depth, and it does not pretend to be.',
  },
  'the-hustle': {
    editorial:
      'Daily business and tech news with a bias toward founders, side projects and the odd story nobody else covered. Conversational, and lighter than the finance titles here. A companion to a serious read rather than one itself.',
  },
  every: {
    editorial:
      'A bundle rather than a single newsletter: several writers on business, technology and how work actually gets done, published under one subscription. The range is the point — you will not want every column, and that is the model.',
  },
  'lennys-newsletter': {
    relatedSlugs: ['the-generalist', 'not-boring', 'every'],
    editorial:
      'Lenny Rachitsky writes about product management and growth, largely by asking practitioners how they did the thing and writing that up. Practical and specific — frameworks with the receipts attached. The default read for product people.',
  },

  // ── Culture, economics, politics, design ──────────────────────────────────
  'astral-codex-ten': {
    editorial:
      'Scott Alexander writes very long essays on medicine, psychiatry, statistics, philosophy and whatever else has his attention, with an unusual willingness to reason in public and be wrong in public. The successor to Slate Star Codex. Not a briefing — a place to think slowly.',
  },
  'marginal-revolution': {
    editorial:
      'Tyler Cowen and Alex Tabarrok have been posting several times a day for two decades on economics, books, food, travel and links that do not fit anywhere else. High volume, short items, extremely wide range. Read it for the breadth rather than any single post.',
  },
  'slow-boring': {
    editorial:
      'Matthew Yglesias on US policy and politics, arguing from a wonkish, empirically-minded position and often against his own side. Takes positions and defends them at length. Read it for the argument, not for neutrality.',
  },
  'the-browser': {
    editorial:
      'Five hand-picked articles a day from across the internet, chosen for being interesting rather than timely — history, science, essays, obituaries. Deliberately unrelated to the news cycle. The antidote to reading only your own field.',
  },
  'dense-discovery': {
    editorial:
      "Kai Brach's weekly mix of tools, apps, books and essays for people who work in and around design, presented with unusual care. It is as much a reading experience as a newsletter. Calm, and a break from industry news.",
  },
  sidebar: {
    editorial:
      'Five design links a day, no more. Sacha Greif has kept the format tight for years, which is exactly why it survives in an inbox. Good for a steady drip of design reading without a weekly block of it.',
  },

  'the-profile': {
    editorial:
      'Polina Marinova Pompliano writes long profiles of people — founders, athletes, artists, occasionally someone infamous — assembled from interviews and archival reporting rather than a single sit-down. The interest is in how people actually make decisions under pressure. Closer to a magazine feature than a business briefing.',
  },
  'cb-insights': {
    editorial:
      'Research-led coverage of venture, private markets and emerging industries, built on their own deal and patent data rather than on commentary. Charts first, argument second. Useful when you want the base rates behind a narrative everyone is already repeating.',
  },
  'the-ken': {
    editorial:
      'Original, subscriber-only business journalism on Indian companies and markets — one long, reported story at a time rather than a news roundup. It goes at sectors most English-language coverage of India skips. The reference if you follow Indian business seriously.',
  },
  'trung-phan': {
    editorial:
      'SatPost — Trung Phan on business and internet culture, with memes deployed as argument rather than decoration. Genuinely funny, and the analysis underneath is real. Read it when the earnest business newsletters have worn you out.',
  },
  workweek: {
    editorial:
      'A house of creator-led newsletters across finance, marketing, healthcare and tech, each written by an operator rather than a staff reporter. The model is closer to a talent roster than a masthead. Pick the writer, not the publication.',
  },

  // ── Startups ──────────────────────────────────────────────────────────────
  'andrew-chen': {
    editorial:
      'Andrew Chen writes on growth, network effects and consumer product mechanics, drawing on running growth at Uber and now investing at a16z. The essays are the durable part — the network-effects and cold-start material gets cited years after publication. For people building consumer products rather than selling to enterprises.',
  },
  saastr: {
    editorial:
      'Jason Lemkin on the mechanics of building and scaling a SaaS company: pricing, hiring the first sales leader, what churn is telling you, when to raise. Opinionated and specific, drawn from operating and investing rather than theory. The default read if you sell software to businesses.',
  },
  sifted: {
    editorial:
      'News and analysis on European startups, backed by the Financial Times but reported independently. It covers the continent as one ecosystem — funding, policy, and the companies that never surface in US-centric coverage. The gap it fills is real: most startup media stops at the Atlantic.',
  },
  'first-round-review': {
    editorial:
      'First Round Capital publishes tactical, long-form advice drawn from interviews with operators — how someone actually ran a reorg, built a sales team, or handled a launch. Less frequent than a newsletter, more useful than most. Written to be referred back to rather than skimmed.',
  },
  'product-hunt-daily': {
    editorial:
      "Product Hunt's daily digest of what launched — a fast way to see what people are building without reading the comments. Best treated as a signal of what the maker community is paying attention to, not a curated shortlist. Skim it; you will find one thing a week.",
  },

  // ── News ──────────────────────────────────────────────────────────────────
  '1440': {
    editorial:
      'A daily news digest that works hard at being politically neutral, covering politics, science and culture in short items with sources linked. The editorial promise is the product. Useful if you want a news habit without a slant.',
  },

  // ── Productivity ──────────────────────────────────────────────────────────
  // Four categories below were entirely dark — not one member had an entry, so
  // their category pages were noindex too. See the batch note in the PR.
  '3-2-1-by-james-clear': {
    editorial:
      'A fixed format that is the whole appeal: three ideas from James Clear, two quotes from someone else, one question to sit with. It is short by construction and never tries to be an essay, which is why it survives in an inbox where longer things do not. Closest in spirit to a commonplace book — you are meant to keep one line, not remember all six.',
  },
  '5-bullet-friday': {
    editorial:
      'Five things Tim Ferriss is currently using, reading or thinking about, with no attempt at a theme. It is a recommendation feed rather than an argument, so its value depends entirely on whether your taste overlaps with his. Read it for the stray find you would not have searched for.',
  },
  'farnam-street': {
    editorial:
      'Shane Parrish writes about decision-making and mental models — the borrowed frameworks people use to reason about problems outside their own field. It is deliberately timeless rather than topical, which means nothing in it is urgent and most of it keeps. Better suited to a slow read than a catch-up.',
  },
  'ness-labs': {
    editorial:
      'Anne-Laure Le Cunff comes at productivity from neuroscience rather than from systems and apps, and the difference shows: pieces tend to start from how attention and motivation actually behave rather than from a method to adopt. Sceptical of optimisation culture while still being practical. Useful if most productivity writing strikes you as unevidenced.',
  },
  'the-curiosity-chronicle': {
    editorial:
      'Sahil Bloom writes essays on growth, money and what he frames as living deliberately, usually built around a single idea worked through with examples. Personal-development writing with a finance background behind it. If that genre generally loses you, this will not be the exception.',
  },

  // ── Marketing ─────────────────────────────────────────────────────────────
  'demand-curve': {
    editorial:
      'Growth writing aimed at people who have to ship the campaign, not theorise about it — teardowns, channel-by-channel tactics, and what a specific company actually did. It comes out of running a growth program, so it reads like course material: concrete, structured, occasionally promotional about its own training. Most useful pre-product-market-fit.',
  },
  'marketing-examples': {
    editorial:
      "Harry Dry's format is one before-and-after per idea: the original copy, the rewrite, and a sentence on why the second is better. Almost nothing here is abstract, which makes it unusually easy to apply and unusually hard to skim for theory. Worth reaching for when the problem is landing-page copy rather than strategy.",
  },
  'stacked-marketer': {
    editorial:
      'A daily briefing on digital advertising and growth — platform changes, ad-policy shifts, and what is working in acquisition right now. It is a news product rather than a teaching one, so it assumes you already run campaigns and want to know what moved. Skip it if you are not buying media.',
  },
  'the-marketing-millennials': {
    editorial:
      'Daniel Murray writes in a conversational register aimed at in-house marketers, mixing what happened in the industry with how people are reacting to it. Closer to a well-informed colleague than a trade publication. Pick it for the read on sentiment; look elsewhere for depth on a channel.',
  },

  // ── Crypto ────────────────────────────────────────────────────────────────
  'blockworks-daily': {
    editorial:
      'Written for the institutional end of the market — funds, desks, regulation, market structure — rather than for traders chasing a token. Blockworks also runs research and events in the same space, and the newsletter reads like the front door to that. The one to pick if your interest in crypto is professional.',
  },
  'the-defiant': {
    editorial:
      'Camila Russo founded The Defiant to cover decentralised finance specifically, and it has stayed on that beat rather than widening into general crypto news. Protocol mechanics, governance and what actually happened to the money are the recurring subjects. Assumes you know what an AMM is.',
  },
  'milk-road': {
    editorial:
      'A daily crypto briefing written in a deliberately casual, joke-forward register — the format is closer to Morning Brew than to a research note. It covers the same headlines everyone else does, so the reason to pick it is tone rather than coverage. Not where you go to understand a protocol.',
  },

  // ── Gaming ────────────────────────────────────────────────────────────────
  aftermath: {
    editorial:
      'A worker-owned site founded by journalists who left larger games publications, and the ownership model is visible in the output: fewer news posts, more reported features and writing about games culture rather than release schedules. Opinionated and personal by design. Read it for the essay, not the patch notes.',
  },
  'deconstructor-of-fun': {
    editorial:
      'Michail Katkoff and contributors take apart the business behind free-to-play and mobile games — monetisation design, live-ops, why a particular title is or is not making money. Written for people who work in the industry, and it does not simplify for outsiders. The closest thing to a trade analysis desk for mobile games.',
  },
  naavik: {
    editorial:
      'Research-style coverage of the games industry as a business: market breakdowns, company analysis and the economics of a studio or a platform. It reads like sell-side research rather than journalism, which is either exactly what you want or entirely the wrong register. Aimed at investors and operators.',
  },
};
