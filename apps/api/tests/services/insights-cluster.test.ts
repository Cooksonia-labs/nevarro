import { describe, expect, it } from 'vitest';
import {
  buildIdf,
  clusterInsights,
  similarity,
  termsFor,
  SIMILARITY_THRESHOLD,
  type ClusterableInsight,
} from '../../src/services/insights/cluster.js';

function insight(over: Partial<ClusterableInsight> & { issueId: string }): ClusterableInsight {
  return {
    headline: '',
    summary: '',
    keyPoints: [],
    entities: [],
    category: null,
    importanceScore: 5,
    senderDomain: 'example.com',
    receivedAt: '2026-09-06T10:00:00.000Z',
    ...over,
  };
}

/**
 * Verbatim from the production snapshot this was tuned against — not
 * paraphrases. An earlier version of this file invented its own wording and the
 * true pair scored 0.330, under the threshold, purely because hand-written
 * paraphrases share less text than two real write-ups of one event (0.451).
 * Tuning the threshold down to fit weaker fixtures would have been tuning to
 * the test rather than to the data, so the fixtures moved to the real text.
 *
 * JOBS_A / JOBS_B are one jobs report covered twice under *different
 * categories* (news and finance), which is why category is not a grouping key.
 */
const JOBS_A = insight({
  issueId: 'cmto6c61',
  headline: 'US job growth exceeds expectations in August as Fed weighs interest rate hikes',
  summary:
    'The US added 162,000 jobs in August, significantly surpassing economist predictions. While the unemployment rate held steady at 4.1%, the stronger-than-expected labor market has increased the likelihood of a Federal Reserve interest rate hike at the September 16 meeting.',
  keyPoints: [
    'US added 162,000 jobs in August, more than triple the Dow Jones forecast.',
    'Information sector employment fell by 23,000, potentially due to AI automation.',
    'Trading odds for a Federal Reserve interest rate hike rose from 49% to 59%.',
    'US diesel prices reached a record high of $5.85 per gallon.',
    'WNBA commissioner Cathy Engelbert announced she will retire at the end of 2026.',
  ],
  entities: [
    'Federal Reserve',
    'Lululemon',
    'Donald Trump',
    'Pabst Blue Ribbon',
    'Lindsay Clancy',
    'Cathy Engelbert',
  ],
  category: 'news',
  importanceScore: 8,
  senderDomain: 'morningbrew.com',
});
const JOBS_B = insight({
  issueId: 'cmto0q7g',
  headline: 'US job growth surges to 162,000 in August, far exceeding economist predictions',
  summary:
    'The US labor market added 162,000 jobs in August, significantly outperforming expectations and keeping the unemployment rate steady at 4.1%. While sectors like hospitality and construction saw gains, the information sector lost 23,000 jobs, potentially due to AI automation. The strong data has increased the likelihood of a Federal Reserve interest rate hike on September 16.',
  keyPoints: [
    'The US added 162,000 jobs in August, more than triple the number predicted by Dow Jones economists.',
    'The unemployment rate held steady at 4.1%, with gains in restaurants, bars, construction, and public schools.',
    'The information sector shed 23,000 jobs, a potential indicator of AI-driven automation in white-collar roles.',
    'Trading odds for an interest rate hike at the September 16 Fed meeting rose from 49% to 59% following the report.',
    'Yearly wage growth slowed to 3.1%, falling behind the current rate of inflation.',
  ],
  entities: ['Dow Jones', 'US', 'Fed', 'EU', 'China', 'Trump'],
  category: 'finance',
  importanceScore: 8,
  senderDomain: 'morningbrew.com',
});
const PE_A = insight({
  issueId: 'cmtpnenm',
  headline: 'Private equity is transforming youth sports into a $40 billion industrial complex',
  summary:
    "The youth sports industry has grown into a $40 billion market, fueled by private equity investment in facilities, software, and training. This shift has significantly increased costs for families, leading to decreased participation rates and prompting potential legislative action to regulate private equity's influence in the sector.",
  keyPoints: [
    'Family spending on youth sports rose 46% from 2019 to 2024, reaching a $40 billion annual industry.',
    "1 in 5 parents have limited or ended their children's participation in youth sports due to rising financial costs.",
    'Girls flag football participation grew to 102,000 high schoolers last year, up from 16,000 four years ago.',
    "Senator Chris Murphy is pushing a bill to limit private equity's role in youth sports, potentially making it a 2028 election issue.",
  ],
  entities: [
    'Kim Kardashian',
    'Aspen Institute',
    'Black Bear Sports Group',
    'Varsity Brands',
    'Unrivaled Sports',
    'Chris Murphy',
  ],
  category: 'business',
  importanceScore: 7,
  senderDomain: 'morningbrew.com',
});
const PE_B = insight({
  issueId: 'cmtpg5wz',
  headline: "Private equity's $40 billion takeover of youth sports faces growing scrutiny",
  summary:
    "Youth sports has evolved into a $40 billion industry driven by private equity, leading to rising costs and the decline of community-funded programs. As participation costs soar, lawmakers like Senator Chris Murphy are proposing legislation to curb private equity's influence in the sector.",
  keyPoints: [
    'Youth sports spending increased 46% between 2019 and 2024, reaching a $40 billion annual market.',
    "1 in 5 parents have limited or ended their children's participation in sports due to financial strain.",
    "Varsity Brands' valuation grew from $1.5 billion in 2014 to $4.5 billion in 2024.",
    'Senator Chris Murphy is drafting legislation to limit private equity involvement in youth sports.',
  ],
  entities: ['Kim Kardashian', 'Washington Post', 'Aspen Institute', 'NFL', 'NBA', 'New York Life'],
  category: 'business',
  importanceScore: 6,
  senderDomain: 'morningbrew.com',
});
const FLAG = insight({
  issueId: 'cmtpg5wi',
  headline: 'Girls flag football experiences rapid growth in US high schools and youth leagues',
  summary:
    'Girls flag football has emerged as one of the fastest-growing sports in the US, with high school participation surging to 102,000 players. The sport is gaining momentum through institutional support from the NFL and the Arthur M. Blank Family Foundation, and is set to make its Olympic debut in 2028.',
  keyPoints: [
    "High school girls' flag football participation grew from under 16,000 to 102,000 in four years.",
    'The number of schools reporting flag football participation rose from 2,736 last year to 3,990 this year.',
    'Girls aged 6 to 12 saw a 283% increase in flag football participation between 2015 and 2024.',
    'Flag football will make its Olympic debut at the 2028 Los Angeles Games.',
  ],
  entities: [
    'National Federation of State High School Associations',
    'USA Football',
    'Arthur M. Blank Family Foundation',
    'NFL',
    'Atlanta Falcons',
    'Amanda Dinkel',
  ],
  category: 'sports',
  importanceScore: 4,
  senderDomain: 'morningbrew.com',
});
const BEER = insight({
  issueId: 'cmto0q80',
  headline: 'Pabst Blue Ribbon offers $20,000 reward for recovery of stolen beer',
  summary:
    'Pabst Blue Ribbon is turning a $70,000 cargo theft into a marketing campaign after thieves stole 34,000 cans of beer from a Southern California warehouse. The company is offering a $20,000 reward for information leading to the recovery of the stolen goods, following a similar strategy previously used by KitKat.',
  keyPoints: [
    'Thieves stole 1,500 cases of Pabst Blue Ribbon and Old Milwaukee beer worth approximately $70,000.',
    'Pabst is offering a $20,000 reward for information leading to the recovery of the stolen cargo.',
    'The theft occurred in Southern California, with one shipment intended for Arizona.',
  ],
  entities: [
    'Pabst Blue Ribbon',
    'Old Milwaukee',
    'Greig DeBow',
    'Southern California',
    'Arizona',
    'KitKat',
  ],
  category: 'business',
  importanceScore: 3,
  senderDomain: 'morningbrew.com',
});
const TRAVEL = insight({
  issueId: 'cmtot1c1',
  headline: 'The 10 best travel destinations for October 2026',
  summary:
    'October offers ideal travel conditions with shoulder-season pricing and unique cultural events across the globe. Featured destinations include Zürich, Asheville, Saga, Burlington, Vienna, and Aruba, each offering specific seasonal festivals, foliage, or culinary experiences.',
  keyPoints: [
    'Zürich hosts the Zurich Film Festival (Sept 24-Oct 4) and the Expovina Weinschiffe wine fair (Oct 29-Nov 12).',
    'Asheville, NC, features the Luminere at Biltmore (Oct 1-18) and the Craft Fair of the Southern Highlands (Oct 15-18).',
    'Saga, Japan, hosts the Saga International Balloon Fiesta from Oct 30 to Nov 3.',
    'Vienna offers the Long Night of Museums on Oct 3 and the Viennale film festival from Oct 22 to Nov 3.',
    'Aruba hosts the Autentico Aruba Culinary Festival from Oct 3 to 11.',
  ],
  entities: ['Zürich', 'Asheville', 'Saga', 'Burlington', 'Vienna', 'Aruba'],
  category: 'other',
  importanceScore: 4,
  senderDomain: 'thepointsguy.com',
});
const CARD = insight({
  issueId: 'cmtot1cp',
  headline:
    'Chase Ink Business Cash card offers $1,000 bonus and high rewards for business expenses',
  summary:
    "The Chase Ink Business Cash card features no annual fee and provides 5% cash back on office supplies, internet, and phone services. When paired with an eligible Chase Ultimate Rewards card, users can convert cash back into transferable points valued at approximately 2.05 cents each, significantly increasing the card's utility.",
  keyPoints: [
    'New cardholders can earn $1,000 bonus cash back after spending $8,000 in the first four months.',
    'The card offers 5% cash back on up to $25,000 in combined annual spending on office supplies, internet, cable, and phone services.',
    'It provides 2% cash back on up to $25,000 in combined annual spending at gas stations and restaurants.',
    'Cardholders receive primary auto rental collision damage waiver coverage and purchase protection up to $10,000 per claim.',
    "The card is subject to Chase's 5/24 rule, which may limit approval for frequent credit card applicants.",
  ],
  entities: [
    'Chase',
    'Ink Business Cash',
    'Ink Business Preferred',
    'Chase Sapphire Preferred',
    'Chase Sapphire Reserve',
    'World of Hyatt',
  ],
  category: 'finance',
  importanceScore: 5,
  senderDomain: 'thepointsguy.com',
});
const MURDER = insight({
  issueId: 'cmtoqg3p',
  headline: "Investigation launched following murder of former MP Raj Grewal's employee",
  summary:
    "Authorities are investigating a murder and a shooting at the residence of former Liberal MP Raj Grewal. These incidents have surfaced during ongoing litigation regarding fraud allegations against Grewal's former associate.",
  keyPoints: [
    'Raj Grewal is currently facing multiple lawsuits related to alleged financial misconduct.',
    "The Law Society of Ontario is investigating Grewal's law firm, RSG Law.",
  ],
  entities: ['Raj Grewal', 'Law Society of Ontario', 'RSG Law', 'Canada', 'Juno News'],
  category: 'news',
  importanceScore: 6,
  senderDomain: 'junonews.com',
});

describe('termsFor', () => {
  it('draws terms from headline, summary, key points and entities', () => {
    const terms = termsFor(
      insight({
        issueId: 'x',
        headline: 'Headline word',
        summary: 'Summary word',
        keyPoints: ['Keypoint word'],
        entities: ['Entity Name'],
      }),
    );
    for (const t of ['headline', 'summary', 'keypoint', 'entity', 'name']) {
      expect(terms.has(t)).toBe(true);
    }
  });

  it('drops stop terms and very short tokens', () => {
    const terms = termsFor(insight({ issueId: 'x', headline: 'The US and a big new plan' }));
    expect(terms.has('the')).toBe(false);
    expect(terms.has('and')).toBe(false);
    expect(terms.has('new')).toBe(false);
    expect(terms.has('big')).toBe(true);
  });
});

describe('similarity + idf', () => {
  /**
   * The property that stops roundup newsletters attaching to everything: a term
   * every edition mentions carries no weight, so only specifics can link two
   * stories.
   */
  it('gives a term present in every document no weight', () => {
    const sets = [new Set(['trump', 'rates']), new Set(['trump', 'beer'])];
    const idf = buildIdf(sets);
    expect(idf.get('trump')).toBeCloseTo(0, 5);
    expect(idf.get('rates')).toBeGreaterThan(0);
  });

  it('scores nothing for disjoint term sets', () => {
    const a = new Set(['alpha']);
    const b = new Set(['beta']);
    expect(similarity(a, b, buildIdf([a, b]))).toBe(0);
  });
});

/**
 * IDF needs a window to weigh terms against — over two or three documents every
 * term looks equally rare and nothing groups. The feed always clusters a whole
 * 36-hour window, so these distractors make the test corpus behave like the
 * real one rather than a degenerate special case.
 */
const DISTRACTORS = [TRAVEL, CARD, MURDER, FLAG];

describe('clusterInsights', () => {
  it('returns nothing for no input', () => {
    expect(clusterInsights([])).toEqual([]);
  });

  it('groups two write-ups of the same story across different categories', () => {
    const stories = clusterInsights([JOBS_A, JOBS_B, BEER, ...DISTRACTORS]);
    const grouped = stories.find((s) => s.members.length > 1);
    expect(grouped).toBeDefined();
    expect(grouped?.members.map((m) => m.issueId).sort()).toEqual(
      [JOBS_A.issueId, JOBS_B.issueId].sort(),
    );
    // Everything else stays its own card.
    expect(stories).toHaveLength(1 + 1 + DISTRACTORS.length);
  });

  /**
   * FLAG (girls' flag football) is the measured near-miss against the youth-
   * sports private-equity story: 0.223, the highest-scoring non-pair in the
   * whole snapshot. It must stay out while the genuine pairs at 0.451+ group.
   */
  it('keeps the closest non-pair in the snapshot apart', () => {
    const stories = clusterInsights([PE_A, FLAG, JOBS_A, BEER, TRAVEL, CARD, MURDER]);
    const grouped = stories.filter((st) => st.members.length > 1);
    expect(grouped).toHaveLength(0);
  });

  it('groups the second real pair too — youth-sports private equity', () => {
    const stories = clusterInsights([PE_A, PE_B, JOBS_A, BEER, TRAVEL, CARD, MURDER]);
    const grouped = stories.find((st) => st.members.length > 1);
    expect(grouped?.members.map((m) => m.issueId).sort()).toEqual(
      [PE_A.issueId, PE_B.issueId].sort(),
    );
  });

  it('leads with the highest-scoring member', () => {
    const weak = insight({ ...JOBS_B, issueId: 'weak', importanceScore: 2 });
    const [story] = clusterInsights([weak, JOBS_A, ...DISTRACTORS]);
    expect(story?.lead.issueId).toBe(JOBS_A.issueId);
    expect(story?.members[0]?.issueId).toBe(JOBS_A.issueId);
  });

  /**
   * One publication can own several NewsletterSender rows — Morning Brew has
   * two in production — so counting distinct sender *ids* would have claimed
   * "covered by 2 newsletters" for a story one newsletter ran twice.
   */
  it('counts newsletters by domain, not by sender row', () => {
    // Both real editions genuinely came from Morning Brew, which owns two
    // NewsletterSender rows in production — the exact case that would have
    // reported "2 newsletters" had this counted sender ids.
    expect(JOBS_A.senderDomain).toBe(JOBS_B.senderDomain);
    const [story] = clusterInsights([JOBS_A, JOBS_B, ...DISTRACTORS]);
    expect(story?.members).toHaveLength(2);
    expect(story?.senderCount).toBe(1);
  });

  it('counts a genuinely cross-newsletter story as more than one', () => {
    const [story] = clusterInsights([
      JOBS_A,
      { ...JOBS_B, senderDomain: 'another-newsletter.com' },
      ...DISTRACTORS,
    ]);
    expect(story?.senderCount).toBe(2);
  });

  it('never loses or duplicates an insight', () => {
    const items = [JOBS_A, JOBS_B, BEER, ...DISTRACTORS];
    const seen = clusterInsights(items).flatMap((s) => s.members.map((m) => m.issueId));
    expect(seen.sort()).toEqual(items.map((i) => i.issueId).sort());
  });

  it('puts everything in its own story when the threshold is unreachable', () => {
    expect(clusterInsights([JOBS_A, JOBS_B, BEER], 1.01)).toHaveLength(3);
  });

  // Insights can arrive with nothing extracted; grouping must not throw.
  it('tolerates empty text without grouping unrelated empties', () => {
    const a = insight({ issueId: 'a', headline: null });
    const b = insight({ issueId: 'b', headline: null });
    expect(clusterInsights([a, b])).toHaveLength(2);
  });

  it('exposes a threshold inside the measured gap', () => {
    expect(SIMILARITY_THRESHOLD).toBeGreaterThan(0.223);
    expect(SIMILARITY_THRESHOLD).toBeLessThan(0.451);
  });
});
