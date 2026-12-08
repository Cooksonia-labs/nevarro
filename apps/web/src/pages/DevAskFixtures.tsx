import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { AskCitation, CitationNewsletter } from '@nevarro/api-client';
import { setThemePreference } from '../lib/theme';
import { AskCitations } from '../components/ask/AskCitations';

/**
 * Ask's Discover results, at the width they actually render at.
 *
 * The Ask panel is a `max-w-md` dock, and the newsletter cards were only ever
 * eyeballed inside the running app against a live catalog. This route renders
 * the real `AskCitations` from seeded citations, so the cards can be checked —
 * and screenshotted — without an API, a catalog service or an AI credential.
 *
 * Query params:
 *   ?theme=light|dark   — page theme
 *
 * The column is `max-w-md` on purpose: it is the dock's width, and the whole
 * point is to see these cards where they are cramped rather than on a page that
 * gives them room they never get.
 */
function newsletter(over: Partial<CitationNewsletter>): CitationNewsletter {
  return {
    id: 'x',
    name: 'A Newsletter',
    domain: 'example.test',
    description: '',
    signupUrl: 'https://example.test/subscribe',
    subscribed: false,
    paid: false,
    plans: [],
    source: 'catalog',
    ...over,
  };
}

function citation(n: CitationNewsletter): AskCitation {
  return {
    issueId: '',
    subject: n.name,
    senderId: n.id,
    senderName: n.domain,
    snippet: n.description,
    kind: 'newsletter',
    url: n.signupUrl,
    newsletter: n,
  };
}

/** One of each state a card can be in, so nothing is checked in isolation. */
const CITATIONS: AskCitation[] = [
  citation(
    newsletter({
      id: 'heated',
      name: 'Heated',
      domain: 'heated.world',
      description: 'Mark Bittman on food, cooking, and the politics of what we eat.',
      signupUrl: 'https://heated.world/',
      category: 'food',
      subscribers: 60_000,
    }),
  ),
  citation(
    newsletter({
      id: 'stratechery',
      name: 'Stratechery',
      domain: 'stratechery.com',
      description: 'Analysis of the strategy and business of technology.',
      signupUrl: 'https://stratechery.com/membership/',
      category: 'tech',
      subscribers: 300_000,
      // The case the follow-up flagged as unchecked: a paid card in the dock,
      // whose Subscribe opens the price portal rather than subscribing.
      paid: true,
      hot: true,
      plans: [
        { label: 'Monthly', priceCents: 1500, period: 'month', url: null },
        { label: 'Annual', priceCents: 12_000, period: 'year', url: null },
      ],
    }),
  ),
  citation(
    newsletter({
      id: 'vittles',
      name: 'Vittles',
      domain: 'vittlesmagazine.com',
      description: 'Food writing from Britain and beyond.',
      signupUrl: 'https://www.vittlesmagazine.com/',
      category: 'food',
      subscribers: 40_000,
      subscribed: true,
    }),
  ),
  citation(
    newsletter({
      id: 'web-hit',
      name: 'A Web Result',
      domain: 'somewhere.test',
      description: 'Found live rather than in the catalog — no readership, no category.',
      signupUrl: 'https://somewhere.test/',
      source: 'web',
    }),
  ),
];

export function DevAskFixturesPage() {
  const [params] = useSearchParams();
  const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
  useEffect(() => {
    setThemePreference(theme);
  }, [theme]);

  return (
    <div className="min-h-screen bg-[color:var(--n-50)] p-6">
      <h1 className="mb-1 text-sm font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
        Ask · Discover results
      </h1>
      <p className="mb-5 text-xs text-[color:var(--text-muted)]">
        Rendered at the Ask dock&rsquo;s width (<code>max-w-md</code>).
      </p>
      {/* Mirrors the dock: same max width, same surface the panel sits on. */}
      <div className="material-strong max-w-md rounded-2xl border border-[color:var(--material-border)] p-3.5">
        <p className="mb-2 text-sm italic text-[color:var(--text-muted)]">
          Newsletters you could subscribe to:
        </p>
        <AskCitations citations={CITATIONS} />
      </div>
    </div>
  );
}
