import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { IntelligenceItem, IntelligenceStory } from '@nevarro/api-client';
import { IntelligenceCard } from '../components/intelligence/IntelligenceCard';

/**
 * Static render of the Intelligence card, for eyeballing density and for visual
 * baselines. No API, no auth — the authed space needs a session fixture, and the
 * thing worth looking at here is the card, not the data fetch.
 *
 * The insights are **verbatim production text**. Invented copy is uniformly
 * tidy, and card density is exactly what real summaries and key points stress:
 * these run to four key points and 250-character summaries because that is what
 * the model actually returns.
 *
 * `?expanded=1` renders the disclosure open, which is what the card looked like
 * before — useful for a side-by-side.
 */
const ITEMS: IntelligenceItem[] = [
  {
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
    entities: ['Federal Reserve', 'Lululemon', 'Donald Trump', 'Pabst Blue Ribbon'],
    actionItems: [],
    category: 'news',
    importanceScore: 8,
    subject: 'US job growth exceeds expectations in August as Fed weighs i',
    senderName: 'Morning Brew',
    senderDomain: 'morningbrew.com',
    receivedAt: '2026-09-05T09:19:59.000Z',
    readTimeSeconds: 300,
  },
  {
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
    entities: ['Dow Jones', 'US', 'Fed', 'EU'],
    actionItems: [],
    category: 'finance',
    importanceScore: 8,
    subject: 'US job growth surges to 162,000 in August, far exceeding eco',
    senderName: 'Morning Brew',
    senderDomain: 'morningbrew.com',
    receivedAt: '2026-09-05T05:01:00.000Z',
    readTimeSeconds: 300,
  },
  {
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
    entities: ['Kim Kardashian', 'Aspen Institute', 'Black Bear Sports Group', 'Varsity Brands'],
    actionItems: [],
    category: 'business',
    importanceScore: 7,
    subject: 'Private equity is transforming youth sports into a $40 billi',
    senderName: 'Morning Brew',
    senderDomain: 'morningbrew.com',
    receivedAt: '2026-09-06T10:05:36.000Z',
    readTimeSeconds: 300,
  },
  {
    issueId: 'cmtodl5g',
    headline:
      "Ottawa discloses sexual-assault charges against two trans inmates in women's prisons",
    summary:
      "The Canadian government confirmed that two transgender inmates housed in women's prisons have faced sexual-assault charges, one in 2020 and another in 2024. This disclosure comes as the government defends its current policy regarding inmate placement based on gender identity.",
    keyPoints: [
      "Two transgender inmates in women's prisons faced sexual-assault charges in 2020 and 2024.",
      "Premier Doug Ford spent $25,000 on a sign asserting 'Lake Ontario' after Donald Trump referred to it as 'Lake America'.",
      'Mark Carney appointed former Google executive Patrick Pichette to lead the new Digital Transformation Canada agency.',
      'Five former B.C. Conservative MLAs formed a new political party following caucus defections.',
      'The U.S. F-16 Demonstration Team withdrew from the 2026 Canadian International Air Show due to trade tensions.',
    ],
    entities: ['Doug Ford', 'Donald Trump', 'Mark Carney', 'Patrick Pichette'],
    actionItems: [],
    category: 'news',
    importanceScore: 7,
    subject: 'Ottawa discloses sexual-assault charges against two trans in',
    senderName: 'Juno News',
    senderDomain: 'junonews.com',
    receivedAt: '2026-09-05T11:02:37.000Z',
    readTimeSeconds: 300,
  },
  {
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
    entities: ['Kim Kardashian', 'Washington Post', 'Aspen Institute', 'NFL'],
    actionItems: [],
    category: 'business',
    importanceScore: 6,
    subject: "Private equity's $40 billion takeover of youth sports faces ",
    senderName: 'Morning Brew',
    senderDomain: 'morningbrew.com',
    receivedAt: '2026-09-06T05:01:00.000Z',
    readTimeSeconds: 300,
  },
  {
    issueId: 'cmtoqg3p',
    headline: "Investigation launched following murder of former MP Raj Grewal's employee",
    summary:
      "Authorities are investigating a murder and a shooting at the residence of former Liberal MP Raj Grewal. These incidents have surfaced during ongoing litigation regarding fraud allegations against Grewal's former associate.",
    keyPoints: [
      'Raj Grewal is currently facing multiple lawsuits related to alleged financial misconduct.',
      "The Law Society of Ontario is investigating Grewal's law firm, RSG Law.",
    ],
    entities: ['Raj Grewal', 'Law Society of Ontario', 'RSG Law', 'Canada'],
    actionItems: [],
    category: 'news',
    importanceScore: 6,
    subject: 'Investigation launched following murder of former MP Raj Gre',
    senderName: 'Juno News',
    senderDomain: 'junonews.com',
    receivedAt: '2026-09-05T13:08:28.000Z',
    readTimeSeconds: 300,
  },
];

export function DevIntelligenceFixturesPage() {
  const [params] = useSearchParams();
  const theme = params.get('theme');
  const expanded = params.get('expanded') === '1';

  useEffect(() => {
    if (theme !== 'light' && theme !== 'dark') return;
    const root = document.documentElement;
    root.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  // Mirrors what the clusterer actually produces on this data: the two
  // youth-sports private-equity editions group, and they are both Morning Brew,
  // so the card says "2 editions" rather than claiming two newsletters.
  //
  // The multi-newsletter branch needs a second publication to be worth looking
  // at, and no two editions in this snapshot genuinely covered one story, so
  // the last story below re-attributes a real edition to a second sender. It is
  // the one deliberately synthetic thing on this page — every other field is
  // production text.
  // ITEMS is ordered by importance, which is the order the feed uses:
  // [0] jobs A, [1] jobs B, [2] PE A, [3] Ottawa, [4] PE B, [5] murder.
  const [jobsA, jobsB, peA, ottawa, peB, murder] = ITEMS;
  const stories: IntelligenceStory[] = [
    // Both real pairs the clusterer finds. Each ran twice in one newsletter, so
    // the card says "2 editions" — claiming "2 newsletters" would be a lie.
    { lead: jobsA!, alsoIn: [jobsB!], senderCount: 1 },
    { lead: peA!, alsoIn: [peB!], senderCount: 1 },
    { lead: ottawa!, alsoIn: [], senderCount: 1 },
    // The multi-newsletter branch needs a second publication, and no two
    // editions in this snapshot genuinely covered one story. This one
    // re-attributes a real edition to a second sender — the only deliberately
    // synthetic thing on the page.
    {
      lead: murder!,
      alsoIn: [
        {
          ...murder!,
          issueId: 'synthetic-second-source',
          senderName: 'Morning Brew',
          senderDomain: 'morningbrew.com',
        },
      ],
      senderCount: 2,
    },
  ];

  return (
    <div className="min-h-screen bg-[color:var(--n-50)]">
      <div className="mx-auto max-w-[860px] px-6 py-10">
        <div className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
          Intelligence
        </div>
        <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-[color:var(--n-900)]">
          Today’s intelligence
        </h1>
        <p className="mt-2 text-sm text-[color:var(--text-muted)]">
          {stories.length} stories, most important first.
        </p>
        <section className="mt-9 space-y-3" data-testid="intelligence-feed">
          {stories.map((story) => (
            <IntelligenceCard
              key={story.lead.issueId + String(expanded)}
              story={story}
              onOpenReader={() => {}}
            />
          ))}
        </section>
      </div>
    </div>
  );
}
