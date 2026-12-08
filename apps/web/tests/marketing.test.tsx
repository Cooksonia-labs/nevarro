import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '@nevarro/api-client';
import { ApiProvider } from '@nevarro/hooks';
import { LandingPage } from '../src/pages/marketing/Landing';
import { PricingPage } from '../src/pages/marketing/Pricing';
import {
  FEATURE_KEYS,
  MAX_ANNUAL_DISCOUNT_PCT,
  PLAN_PRICING,
  annualDiscountPct,
} from '../src/pages/marketing/pricing.data';
import { PrivacyPage } from '../src/pages/marketing/Privacy';
import { TermsPage } from '../src/pages/marketing/Terms';

// The plan-card assertions below describe life *after* the public beta: real
// prices, a Pro CTA that starts checkout. `BETA` is a module constant, so it's
// mocked off here; the beta-on behaviour is pinned in `tests/beta.test.tsx`.
vi.mock('../src/lib/beta', () => ({
  BETA: false,
  BETA_BANNER_DISMISS_KEY: 'nevarro:beta-banner-seen',
}));

// The paid path is dormant behind `PAYWALL` (off in the open-source build), so
// this suite switches it on to keep that path covered.
vi.mock('../src/lib/paywall', () => ({
  PAYWALL: true,
  SOURCE_REPO_URL: 'https://github.com/Cooksonia-labs/nevarro',
}));

// The landing's TrySearch demo uses React Query (idle until a visitor types,
// but the hook still needs a client), and the plan cards' CTAs can fire a
// checkout, so they need an ApiClient. Both providers wrap RouterProvider in
// `main.tsx`, so this mirrors the real tree.
//
// There is deliberately NO AuthProvider: the cards call `useOptionalAuth`, so
// its absence is the signed-out state, which is what these assertions are
// about — and it avoids mocking a `/auth/me` fetch to test marketing copy.
function renderAt(path: string, ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const client = createApiClient({
    baseUrl: 'http://test',
    fetch: (async () => {
      throw new Error('no network in marketing tests');
    }) as unknown as typeof fetch,
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ApiProvider client={client}>
        <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

describe('Marketing surface', () => {
  describe('Landing', () => {
    it('leads with the single-sentence hero + a single primary CTA', () => {
      renderAt('/', <LandingPage />);
      const h1 = screen.getByRole('heading', { level: 1 });
      // Nevarro is a reader AND a discovery app, so the hero has to promise
      // both — a reader-only headline is what this replaced.
      expect(h1).toHaveTextContent(/discover and read/i);
      // The positioning guard, not decoration: the hero must not go back to
      // selling paid-subscription management. Paid newsletters are a subset of
      // what Nevarro handles, not the pitch, and the spend feature living on in
      // the app (CLAUDE.md pillar 2) makes it easy to drift back here.
      expect(h1.textContent ?? '').not.toMatch(/paid|spend|cost/i);
      // The "Get Nevarro free" CTA is the primary action; the public
      // chrome header also has a "Get Nevarro" CTA, so 2 total.
      expect(screen.getAllByRole('link', { name: /get nevarro/i }).length).toBeGreaterThanOrEqual(
        1,
      );
    });

    it('showcases the product pillars as feature blocks', () => {
      renderAt('/', <LandingPage />);
      const features = screen
        .getByRole('heading', { name: /everything your inbox has been missing/i })
        .closest('section');
      expect(features).not.toBeNull();
      const items = within(features as HTMLElement).getAllByRole('listitem');
      expect(items).toHaveLength(6);
    });

    it('renders the reading-inbox preview, not a spend dashboard', () => {
      renderAt('/', <LandingPage />);
      expect(screen.getByRole('img', { name: /reading inbox/i })).toBeInTheDocument();
      expect(screen.queryByRole('img', { name: /spend dashboard/i })).toBeNull();
    });

    // The landing sells discovery and reading; the discovery section is the
    // reason to stay once you're in, not the opening argument. Locking the order
    // stops it drifting above the fold on the next copy pass.
    //
    // This slot used to hold `CostIntelligence` and this test used to assert on
    // its "what the habit costs" heading. The spend feature still exists in the
    // app (CLAUDE.md pillar 2); it is no longer what the page sells.
    it('keeps the discovery section below the feature showcase', () => {
      renderAt('/', <LandingPage />);
      const features = screen
        .getByRole('heading', { name: /everything your inbox has been missing/i })
        .closest('section');
      const discover = screen
        .getByRole('heading', { name: /keep finding writing/i })
        .closest('section');
      expect(features).not.toBeNull();
      expect(discover).not.toBeNull();
      const relation = features!.compareDocumentPosition(discover!);
      expect(relation & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    // The section that replaced the cost pitch must argue discovery, and must
    // not quietly grow the old argument back. A heading swap with cost-per-read
    // still in the cards beneath it would read as a rename, not a reposition.
    it('argues discovery in that section, not subscription cost', () => {
      renderAt('/', <LandingPage />);
      const discover = screen
        .getByRole('heading', { name: /keep finding writing/i })
        .closest('section') as HTMLElement;
      const text = discover.textContent ?? '';
      expect(text).toMatch(/catalog/i);
      expect(text).not.toMatch(/cost-per-read|cancel candidate|\$\d/i);
    });

    // Two footnotes once sat in SOURCES with nothing pointing at them. A
    // listed-but-uncited source reads as sloppy sourcing, so assert the link.
    it('cites every source it lists', () => {
      renderAt('/', <LandingPage />);
      const sources = document.querySelector('section[aria-label="Sources"]');
      expect(sources).not.toBeNull();
      const ids = Array.from(sources!.querySelectorAll('li[id^="source-"]')).map((li) => li.id);
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        expect(document.querySelector(`sup a[href="#${id}"]`)).not.toBeNull();
      }
    });

    // The Fazier badge is a third-party launch backlink. `target="_blank"`
    // without `rel="noopener"` is reverse tabnabbing, and the `<img>` alt is
    // the link's only discernible name — both are easy to drop in a copy-paste
    // of the vendor's snippet, so pin them.
    it('links out to Fazier with a safe, named launch badge', () => {
      renderAt('/', <LandingPage />);
      const link = screen.getByRole('link', { name: 'Launched on Fazier' });
      expect(link).toHaveAttribute('href', 'https://fazier.com');
      expect(link.getAttribute('rel')).toContain('noopener');
      const img = within(link).getByRole('img');
      expect(img.getAttribute('src')).toContain('badge_type=launched');
      // Both dimensions, or the cross-origin fetch shifts the hero on arrival.
      expect(img).toHaveAttribute('width', '120');
      expect(img).toHaveAttribute('height', '51');
    });

    // The landing used to sell the product without ever showing a price: the
    // pricing section was two sentences and two links, no cards and no numbers.
    //
    // These moved from the landing to `/pricing` when the public beta replaced
    // the landing's pricing teaser with a "free during the beta" band. They're
    // the same assertions against the same components — `/pricing` is simply
    // where the cards still render — so the plan-card contract stays covered
    // for the day the beta ends.
    describe('plan blocks', () => {
      it('shows two plan cards with real prices on the page', () => {
        renderAt('/pricing', <PricingPage />);
        const cards = document.querySelectorAll('[data-plan]');
        expect(cards).toHaveLength(2);
        const text = Array.from(cards)
          .map((c) => c.textContent)
          .join(' ');
        // Annual is the default cadence, so $16 is what's on screen; the
        // monthly figure rides along in the "billed yearly" line.
        expect(text).toContain(`$${PLAN_PRICING.paid.annual}`);
        expect(text).toContain(`$${PLAN_PRICING.paid.annual * 12}`);
        expect(text).toContain('$0');
      });

      // The card heading has to sit exactly one level under whatever it's
      // nested in, or axe's heading-order rule fails the a11y gate. On
      // `/pricing` the cards hang off the page h1, so h2 is the correct level;
      // the landing teaser passes `headingLevel={3}` because there they sit
      // under the teaser's own h2. Both levels come from the same prop.
      it('renders the plan names one level under the page heading', () => {
        renderAt('/pricing', <PricingPage />);
        for (const id of ['free', 'paid'] as const) {
          const card = document.querySelector(`[data-plan="${id}"]`)!;
          expect(card.querySelector('h2')).not.toBeNull();
          expect(card.querySelector('h1')).toBeNull();
        }
      });

      // Both cards point at a plain signup: there is no paid tier to preselect
      // while no payment provider is wired up.
      it('sends a signed-out visitor to plain signup from either card', () => {
        renderAt('/pricing', <PricingPage />);
        const paid = within(document.querySelector('[data-plan="paid"]') as HTMLElement);
        expect(paid.getByRole('link')).toHaveAttribute('href', '/signup');
        const free = within(document.querySelector('[data-plan="free"]') as HTMLElement);
        expect(free.getByRole('link')).toHaveAttribute('href', '/signup');
      });
    });

    // Stacks shipped fully built and promoted nowhere public. It's the only
    // feature that travels (a shared stack opens without an account), so the
    // landing has to actually name it.
    it('promotes Stacks with its own section and a signup CTA', () => {
      renderAt('/', <LandingPage />);
      const heading = screen.getByRole('heading', { name: /reading list that actually teaches/i });
      const section = heading.closest('section');
      expect(section).not.toBeNull();

      const stacks = within(section as HTMLElement);
      expect(stacks.getByText(/^Stacks$/)).toBeInTheDocument();
      expect(stacks.getByText(/Curate by subject, not by sender/)).toBeInTheDocument();
      expect(stacks.getByText(/Get pointed past what you already read/)).toBeInTheDocument();
      expect(stacks.getByText(/Share it, or borrow one/)).toBeInTheDocument();
      expect(stacks.getByRole('link', { name: /start your first stack/i })).toHaveAttribute(
        'href',
        '/signup',
      );
    });
  });

  describe('Pricing', () => {
    // Two tiers, not three. The per-seat tier was cut; a stray card, column or
    // mention of it would be advertising a plan that cannot be bought.
    it('renders exactly two plan cards, Free and Pro', () => {
      renderAt('/pricing', <PricingPage />);
      expect(document.querySelector('[data-plan="free"]')).toBeInTheDocument();
      expect(document.querySelector('[data-plan="paid"]')).toBeInTheDocument();
      expect(document.querySelectorAll('[data-plan]')).toHaveLength(2);
      expect(document.querySelector('[data-plan="group"]')).toBeNull();
      expect(screen.queryByText(/\bgroup\b/i)).toBeNull();
      expect(screen.queryByText(/per seat|per-seat/i)).toBeNull();
      // The paid tier is called Pro everywhere a reader can see it.
      expect(screen.getAllByText('Pro').length).toBeGreaterThan(0);
    });

    it('defaults to the annual cadence with a savings badge derived from prices', () => {
      renderAt('/pricing', <PricingPage />);
      const annualBtn = screen.getByRole('button', { name: /Annual/i });
      expect(annualBtn).toHaveAttribute('aria-pressed', 'true');
      expect(annualBtn.textContent).toContain(`−${MAX_ANNUAL_DISCOUNT_PCT}%`);
    });

    it('shows each plan’s own annual discount, derived from its prices', () => {
      renderAt('/pricing', <PricingPage />);
      for (const id of ['paid'] as const) {
        const pct = annualDiscountPct(PLAN_PRICING[id]);
        const card = document.querySelector(`[data-plan="${id}"]`)!;
        expect(card.textContent).toContain(
          `Billed yearly at $${PLAN_PRICING[id].annual * 12} — ${pct}% off.`,
        );
      }
      // Sanity-pin today's prices so a copy regression can't hide behind the derivation.
      expect(annualDiscountPct(PLAN_PRICING.paid)).toBe(16);
    });

    it('renders a feature matrix with at least the cost-per-read row', () => {
      renderAt('/pricing', <PricingPage />);
      const matrix = screen.getByRole('table');
      expect(within(matrix).getByText('Cost-per-read')).toBeInTheDocument();
      // One row per FEATURE_KEYS entry, plus the header row. Derived rather
      // than hard-coded so adding a row means editing one list, not three.
      expect(within(matrix).getAllByRole('row')).toHaveLength(FEATURE_KEYS.length + 1);
      expect(within(matrix).getAllByRole('columnheader')).toHaveLength(3);
    });

    // Discovery is not gated — no `requirePlan` guards the search catalog or
    // recommendations, and onboarding is built on it, so a Free user meets
    // discovery before they ever reach this table. The matrix has to say so:
    // a dash in the Free column would be the site contradicting the product.
    it('lists discovery as included in both plans', () => {
      renderAt('/pricing', <PricingPage />);
      const matrix = screen.getByRole('table');
      const row = within(matrix).getByRole('row', { name: /Newsletter discovery/i });
      const cells = within(row).getAllByRole('cell');
      expect(cells).toHaveLength(2);
      for (const cell of cells) {
        expect(within(cell).getByLabelText('Included')).toBeInTheDocument();
      }
    });

    // Stacks is the one metered row: the landing's "Start your first stack —
    // free" CTA is only honest if Free genuinely gets real ones, and Pro has to
    // read as lifting a cap rather than unlocking a feature.
    it('meters stacks rather than locking them', () => {
      renderAt('/pricing', <PricingPage />);
      const matrix = screen.getByRole('table');
      const row = within(matrix).getByRole('row', { name: /Newsletter stacks/i });
      const cells = within(row).getAllByRole('cell');
      expect(within(cells[0]!).getByText('2')).toBeInTheDocument();
      expect(within(cells[1]!).getByText('Unlimited')).toBeInTheDocument();
    });

    // The digest has never sent — there is no worker, queue or cron for it —
    // and the three AI surfaces render nothing without ANTHROPIC_API_KEY.
    // Selling any of them as working would be the page writing a cheque the
    // product can't cash.
    it('marks unshipped features "Coming soon" instead of claiming them', () => {
      renderAt('/pricing', <PricingPage />);
      const matrix = screen.getByRole('table');
      for (const label of [/Daily digest/i, /Ask your library/i, /AI summaries/i]) {
        const cells = within(within(matrix).getByRole('row', { name: label })).getAllByRole('cell');
        expect(within(cells[0]!).getByText('Coming soon')).toBeInTheDocument();
        expect(within(cells[1]!).getByText('Coming soon')).toBeInTheDocument();
      }
      // Pro-only and still unshipped: dash on Free, "Coming soon" on Pro.
      const insights = within(matrix).getByRole('row', { name: /AI edition insights/i });
      expect(
        within(within(insights).getAllByRole('cell')[1]!).getByText('Coming soon'),
      ).toBeInTheDocument();
    });
  });

  it('Privacy page renders the policy heading', () => {
    renderAt('/privacy', <PrivacyPage />);
    expect(screen.getByRole('heading', { level: 1, name: /privacy/i })).toBeInTheDocument();
  });

  it('Terms page renders the policy heading', () => {
    renderAt('/terms', <TermsPage />);
    expect(screen.getByRole('heading', { level: 1, name: /terms/i })).toBeInTheDocument();
  });
});
