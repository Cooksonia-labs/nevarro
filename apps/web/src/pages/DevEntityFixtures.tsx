import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { EntitySearchResult } from '@nevarro/api-client';
import { setThemePreference } from '../lib/theme';
import { EntityResults } from '../components/inbox/EntityResults';
import type { DiscoverItem } from '../lib/discover/merge';
import { CreatorsRow } from '../components/discover/CreatorsRow';

/**
 * Deterministic fixture for the entity-first discovery results (EntityResults),
 * for visual review + regression. Public /dev route, no backend/auth.
 *   ?theme=light|dark
 */
// The `#` is written literally and left to encodeURIComponent. It used to be
// pre-escaped as `%23`, which encodeURIComponent then re-escaped to `%2523` —
// an invalid fill, so the fixture avatar rendered black and every visual review
// of this page checked the wrong colour.
const AVATAR =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#0052d9"/><text x="40" y="52" font-size="34" fill="white" text-anchor="middle" font-family="sans-serif">CS</text></svg>',
  );

const FIXTURES: EntitySearchResult[] = [
  {
    id: 'codie-sanchez',
    type: 'creator',
    name: 'Codie Sanchez',
    description:
      'Contrarian investor. I buy boring businesses and write about ownership, cash flow, and building wealth off Wall Street.',
    score: 1,
    topics: ['business', 'investing'],
    image: AVATAR,
    website: 'https://contrarianthinking.co',
    social: [
      { platform: 'twitter', url: 'https://x.com/Codie_Sanchez' },
      { platform: 'youtube', url: 'https://youtube.com/@codiesanchezofficial' },
      { platform: 'website', url: 'https://contrarianthinking.co' },
    ],
    publications: [
      {
        id: 'contrarianthinking.co',
        name: 'Contrarian Thinking',
        domain: 'contrarianthinking.co',
        signupUrl: 'https://contrarianthinking.co/',
        platform: 'beehiiv',
        subscribers: 380000,
      },
      {
        id: 'growgetters.substack.com',
        name: 'Grow Getters',
        domain: 'growgetters.substack.com',
        signupUrl: 'https://growgetters.substack.com/',
        platform: 'substack',
        subscribers: 42000,
      },
    ],
    related: [
      { id: 'naval-ravikant', type: 'creator', name: 'Naval Ravikant' },
      { id: 'lenny-rachitsky', type: 'creator', name: 'Lenny Rachitsky' },
      { id: 'packy-mccormick', type: 'creator', name: 'Packy McCormick' },
    ],
    domain: '',
    signupUrl: '',
    platform: '',
    category: '',
    subscribers: 0,
    creator: null,
    content: [
      {
        id: 'c1',
        title: 'The Secrets to Picking Your Newsletter Niche',
        summary: '',
        url: 'https://growgetters.substack.com/p/niche',
        publishedAt: '2026-07-15',
      },
      {
        id: 'c2',
        title: 'We tried to buy a newsletter — here’s what happened',
        summary: '',
        url: 'https://growgetters.substack.com/p/buy',
        publishedAt: '2026-06-30',
      },
    ],
  },
  {
    id: 'stratechery.com',
    type: 'publication',
    name: 'Stratechery',
    description:
      'Analysis of the strategy and business side of technology and media, and the impact of technology on society.',
    score: 0.8,
    topics: ['tech', 'business'],
    image: '',
    website: '',
    social: [],
    publications: [],
    related: [],
    domain: 'stratechery.com',
    signupUrl: 'https://stratechery.com/',
    platform: 'substack',
    category: 'tech',
    subscribers: 250000,
    creator: { id: 'ben-thompson', type: 'creator', name: 'Ben Thompson' },
    content: [
      {
        id: 'c3',
        title: 'The AI Unbundling',
        summary: '',
        url: 'https://stratechery.com/2026/the-ai-unbundling/',
        publishedAt: '2026-07-20',
      },
    ],
  },
];

/** The creators strip. Deliberately mostly image-less — a catalog creator carries
 *  no photo until enrichment runs, so the monogram is what ships today. */
const CREATOR_ROW_FIXTURES: EntitySearchResult[] = [
  { name: 'Codie Sanchez', image: AVATAR, pubs: [['Contrarian Thinking', 550_000]] },
  { name: 'Ben Thompson', image: '', pubs: [['Stratechery', 100_000]] },
  { name: 'Matt Levine', image: '', pubs: [['Money Stuff', 300_000]] },
  { name: 'Adam Stacoviak', image: '', pubs: [['Changelog News', 42_000]] },
  {
    name: 'Packy McCormick',
    image: '',
    pubs: [
      ['Not Boring', 230_000],
      ['Age of Miracles', 12_000],
    ],
  },
  { name: 'Lenny Rachitsky', image: '', pubs: [["Lenny's Newsletter", 900_000]] },
  { name: 'The Economist', image: '', pubs: [['Espresso', 0]] },
].map(({ name, image, pubs }) => ({
  id: name.toLowerCase().replace(/\s+/g, '-'),
  type: 'creator',
  name,
  description: '',
  score: pubs.reduce((n, [, subs]) => n + (subs as number), 0),
  topics: [],
  image,
  website: '',
  social: [],
  publications: pubs.map(([pubName, subscribers]) => ({
    id: `${pubName}`,
    name: pubName as string,
    domain: '',
    signupUrl: '',
    platform: 'substack',
    subscribers: subscribers as number,
  })),
  related: [],
  content: [],
  domain: '',
  signupUrl: '',
  platform: '',
  category: '',
  subscribers: 0,
  creator: null,
})) as EntitySearchResult[];

/**
 * Extra publications so the Publications rail actually overflows. With one card
 * the scroller, its arrows and the right-edge fade are all dead code on screen —
 * the same reason the creator row above carries a long list.
 */
const EXTRA_PUBLICATIONS: EntitySearchResult[] = [
  [
    'money-stuff.bloomberg.com',
    'Money Stuff',
    'Matt Levine on finance, market structure and the occasional legal caper.',
    300000,
  ],
  [
    'newsletter.pragmaticengineer.com',
    'The Pragmatic Engineer',
    'Big Tech and startups, from the inside — engineering practice and hiring.',
    210000,
  ],
  [
    'changelog.com',
    'Changelog News',
    'A weekly tour of what changed in open source, delivered in five minutes.',
    42000,
  ],
  [
    'newcomer.co',
    'Newcomer',
    'Reporting on venture capital and the people funding the next platform.',
    60000,
  ],
  ['thediff.co', 'The Diff', 'Inflections in finance and technology, five times a week.', 55000],
].map(([domain, name, description, subscribers]) => ({
  id: domain as string,
  type: 'publication' as const,
  name: name as string,
  description: description as string,
  score: 0.5,
  topics: ['tech'],
  image: '',
  website: '',
  social: [],
  publications: [],
  related: [],
  domain: domain as string,
  signupUrl: `https://${domain as string}/`,
  platform: 'substack',
  category: 'tech',
  subscribers: subscribers as number,
  creator: null,
  content: [],
}));

/** Mirrors what `mergeDiscoverResults` would supply for these same domains. */
const FIXTURE_CATALOG = new Map<string, DiscoverItem>([
  [
    'money-stuff.bloomberg.com',
    {
      id: 'money-stuff.bloomberg.com',
      name: 'Money Stuff',
      domain: 'money-stuff.bloomberg.com',
      description: '',
      source: 'catalog',
      signupUrl: 'https://money-stuff.bloomberg.com/',
      subscribed: true,
      paid: false,
      plans: [],
    },
  ],
  [
    'stratechery.com',
    {
      id: 'stratechery.com',
      name: 'Stratechery',
      domain: 'stratechery.com',
      description: '',
      source: 'catalog',
      signupUrl: 'https://stratechery.com/',
      subscribed: false,
      paid: true,
      plans: [
        { label: 'Monthly', priceCents: 1500, period: 'month', url: 'https://stratechery.com/' },
      ],
    },
  ],
]);

export function DevEntityFixturesPage() {
  const [params] = useSearchParams();
  const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
  useEffect(() => {
    setThemePreference(theme);
  }, [theme]);

  /**
   * The fixture subscribes for real, locally.
   *
   * This used to be `onSubscribe={() => {}}`. That made the one control on the
   * page a dead button — enabled, clickable, and doing nothing — on the only
   * route where the Publications rail is guaranteed to overflow, which is
   * exactly where someone debugging "subscribe doesn't work" lands. A fixture
   * that cannot demonstrate the state change is worse than no fixture.
   */
  const [subscribed, setSubscribed] = useState<ReadonlySet<string>>(new Set());
  // Catalog-backed cards read `subscribed` off the catalog row, not off
  // `subscribedDomains`, so the fixture has to move both to stay honest.
  const catalogByDomain = useMemo(
    () =>
      new Map(
        [...FIXTURE_CATALOG].map(([domain, item]) => [
          domain,
          subscribed.has(item.id) ? { ...item, subscribed: true } : item,
        ]),
      ),
    [subscribed],
  );

  return (
    <div className="min-h-screen bg-[color:var(--n-50)]">
      <div className="mx-auto max-w-[860px] px-4 py-8">
        {/* Enough cards to overflow, so the scroller and its right-edge fade are
            actually exercised rather than fitting on one screen. Most carry no
            image, which is the real catalog shape. */}
        <CreatorsRow creators={CREATOR_ROW_FIXTURES} />
        {/* The subscribe props the real owner (NewsletterDiscover) passes, so the
            rail renders its actual states rather than a row of disabled buttons.
            Stratechery is genuinely paid in the catalog, so it shows the price-
            portal label; one extra publication is marked subscribed. */}
        <EntityResults
          query="Codie Sanchez"
          results={[...FIXTURES, ...EXTRA_PUBLICATIONS]}
          catalogByDomain={catalogByDomain}
          subscribedDomains={subscribed}
          onSubscribe={(item) =>
            setSubscribed((prev) => {
              const next = new Set(prev);
              next.add(item.id);
              return next;
            })
          }
        />
      </div>
    </div>
  );
}
