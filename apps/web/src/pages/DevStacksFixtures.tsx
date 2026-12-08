import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { newsletterSearchQueryKey } from '@nevarro/hooks';
import type { AddStackItemInput, NewsletterSearchResult } from '@nevarro/api-client';
import { setThemePreference } from '../lib/theme';
import { StacksIntro } from '../components/stacks/StacksIntro';
import { StackSuggestions } from '../components/stacks/StackSuggestions';

/**
 * Deterministic fixture for the two Stacks growth surfaces — the first-run
 * walkthrough and the "go deeper on <category>" suggestions — so both can be
 * eyeballed and screenshotted without an API, a session, or the search service.
 * Public /dev route, same idiom as the other `/dev/*-fixtures` pages.
 *
 *   ?theme=light|dark    theme to render
 *   ?surface=intro       show the walkthrough dialog instead of the panel
 *
 * `StackSuggestions` reads through `useNewsletterSearch`, which normally hits
 * the Python search service. Rather than reach for a live service (or thread a
 * test-only prop through the component), the fixture seeds React Query's cache
 * under the hook's own key — the component takes its ordinary path and the
 * rows are identical every run.
 */
const NEWSLETTER: AddStackItemInput = {
  domain: 'stratechery.com',
  name: 'Stratechery',
  category: 'technology',
};

function hit(over: Partial<NewsletterSearchResult>): NewsletterSearchResult {
  return {
    id: over.domain ?? 'id',
    name: 'A newsletter',
    domain: 'example.com',
    signupUrl: 'https://example.com/subscribe',
    provider: 'substack',
    category: 'technology',
    description: '',
    region: 'Global',
    subscribers: 10_000,
    hot: false,
    score: 1,
    subscribed: false,
    paid: false,
    plans: [],
    ...over,
  };
}

const CATALOG: NewsletterSearchResult[] = [
  hit({
    domain: 'bigtechnology.com',
    name: 'Big Technology',
    description: 'Tech coverage without the hype cycle, by Alex Kantrowitz.',
  }),
  hit({
    domain: 'platformer.news',
    name: 'Platformer',
    description: 'What the platforms are doing to us, and what we can do about it.',
  }),
  hit({
    domain: 'newcomer.co',
    name: 'Newcomer',
    description: 'Reporting on venture capital and the startups it funds.',
  }),
  // Filtered out — the reader already has this one in the stack.
  hit({ domain: 'stratechery.com', name: 'Stratechery' }),
  // Filtered out — wrong category.
  hit({ domain: 'moneystuff.com', name: 'Money Stuff', category: 'finance' }),
];

export function DevStacksFixturesPage() {
  const [params] = useSearchParams();
  const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
  const surface = params.get('surface') === 'intro' ? 'intro' : 'suggestions';
  const [added, setAdded] = useState<Set<string>>(new Set());
  const queryClient = useQueryClient();
  const [seeded, setSeeded] = useState(false);

  useEffect(() => {
    setThemePreference(theme);
  }, [theme]);

  // Seed before the panel mounts so it never flashes a loading skeleton.
  useEffect(() => {
    queryClient.setQueryData(newsletterSearchQueryKey('technology'), CATALOG);
    setSeeded(true);
  }, [queryClient]);

  if (surface === 'intro') {
    return (
      <div className="min-h-screen bg-[color:var(--n-50)]">
        <StacksIntro open onClose={() => undefined} />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[color:var(--n-50)] p-8">
      <div className="material-strong mx-auto w-full max-w-md rounded-2xl border border-[color:var(--material-border)] p-6 shadow-xl">
        <h2 className="text-base font-semibold text-[color:var(--n-900)]">
          Add “{NEWSLETTER.name}”
        </h2>
        <p className="text-sm text-[color:var(--text-muted)]">to a stack</p>
        {seeded ? (
          <StackSuggestions
            category={NEWSLETTER.category}
            excludeDomains={[NEWSLETTER.domain]}
            addedDomains={added}
            onAdd={(input) => setAdded((prev) => new Set(prev).add(input.domain.toLowerCase()))}
            stackTitle="Monday tech reads"
          />
        ) : null}
      </div>
    </div>
  );
}
