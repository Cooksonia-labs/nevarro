import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '@nevarro/api-client';
import { ApiProvider } from '@nevarro/hooks';

/**
 * The public beta and the open-source release, asserted against the **real**
 * `BETA` and `PAYWALL` constants.
 *
 * Its mirror image lives in the paywall suites (`plan-gates-ui`, `HomeRail`,
 * `InboxHeader`, `HomeAccountMenu`, `marketing`), which mock `PAYWALL` on so
 * the dormant paid path stays covered. The pairing is the point: both states
 * have to keep working, and the real build has to ship with the paywall off.
 */
const { planState } = vi.hoisted(() => ({
  planState: { plan: 'FREE', isPro: false, isFree: true },
}));

vi.mock('@nevarro/hooks', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePlan: () => planState,
}));

import { BETA, BETA_BANNER_DISMISS_KEY } from '../src/lib/beta';
import { BetaChip } from '../src/components/BetaChip';
import { BetaBanner } from '../src/components/BetaBanner';
import { CsvExportButton } from '../src/components/stats/CsvExportButton';
import { SubscriptionRow } from '../src/components/cost/SubscriptionRow';
import { AuthShell } from '../src/components/public/AuthShell';
import { ShareReaderBar } from '../src/components/public/ShareReaderBar';
import { LandingPage } from '../src/pages/marketing/Landing';
import { PricingPage } from '../src/pages/marketing/Pricing';
import { PRICING_FAQ_INDEX } from '../src/pages/marketing/sections';
import { SECTIONS_COPY } from '../src/pages/marketing/sections.copy';
import { BETA_COPY } from '../src/pages/marketing/beta.copy';
import { OPEN_SOURCE_COPY } from '../src/pages/marketing/open-source.copy';
import { PAYWALL, SOURCE_REPO_URL } from '../src/lib/paywall';
import { FEATURE_GRID, FEATURE_KEYS, PLAN_PRICING } from '../src/pages/marketing/pricing.data';
import { READER_LISTEN_ENABLED } from '../src/lib/reader/listen-flag';
import { SUPPORTED_LANGS } from '../src/lib/i18n/language';

beforeEach(() => {
  localStorage.clear();
  planState.plan = 'FREE';
  planState.isPro = false;
  planState.isFree = true;
});

function renderMarketing(path: string, ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ApiProvider client={createApiClient({ baseUrl: 'http://api.test' })}>
        <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
      </ApiProvider>
    </QueryClientProvider>,
  );
}

describe('beta flag', () => {
  // If this ever fails, the beta shipped switched off and every assertion below
  // is testing nothing. Worth one line to find out loudly.
  it('is on', () => {
    expect(BETA).toBe(true);
  });
});

describe('BetaChip', () => {
  it('renders an accessible "Beta" label, not a shouted one', () => {
    render(<BetaChip />);
    // `uppercase` is text-transform, so the accessible name stays mixed-case.
    expect(screen.getByText('Beta')).toBeInTheDocument();
    expect(screen.queryByText('BETA')).toBeNull();
  });
});

describe('BetaBanner', () => {
  it('names the beta and offers a way to report a problem', () => {
    render(<BetaBanner onFeedback={vi.fn()} />);
    const banner = screen.getByTestId('beta-banner');
    expect(banner).toHaveAttribute('role', 'status');
    expect(within(banner).getByText(/public beta/i)).toBeInTheDocument();
  });

  it('opens feedback rather than navigating away', () => {
    const onFeedback = vi.fn();
    render(<BetaBanner onFeedback={onFeedback} />);
    fireEvent.click(screen.getByTestId('beta-banner-feedback'));
    expect(onFeedback).toHaveBeenCalledTimes(1);
  });

  it('stays dismissed across mounts', () => {
    const { unmount } = render(<BetaBanner onFeedback={vi.fn()} />);
    fireEvent.click(screen.getByTestId('beta-banner-dismiss'));
    expect(screen.queryByTestId('beta-banner')).toBeNull();
    expect(localStorage.getItem(BETA_BANNER_DISMISS_KEY)).toBe('1');

    unmount();
    render(<BetaBanner onFeedback={vi.fn()} />);
    expect(screen.queryByTestId('beta-banner')).toBeNull();
  });

  // Mirrors `guide-seen` / `intro-seen`: a browser that can't persist the flag
  // must not be nagged on every single visit. The chip still carries the fact.
  it('fails closed when storage is blocked', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    render(<BetaBanner onFeedback={vi.fn()} />);
    expect(screen.queryByTestId('beta-banner')).toBeNull();
    getItem.mockRestore();
  });
});

describe('paywall is off', () => {
  // The open-source build must ship with every feature open. If this fails,
  // every assertion below is testing a build nobody should release.
  it('ships off', () => {
    expect(PAYWALL).toBe(false);
  });

  it('gives a free account the real CSV download', () => {
    const onExport = vi.fn();
    render(
      <MemoryRouter>
        <CsvExportButton onExport={onExport} />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('csv-export-locked')).toBeNull();
    fireEvent.click(screen.getByTestId('csv-export'));
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it('shows a free account its cost-per-read', () => {
    const sub = {
      id: 's1',
      senderId: 'n1',
      senderName: 'Stratechery',
      senderDomain: 'stratechery.com',
      category: 'tech',
      status: 'ACTIVE' as const,
      monthlyCostCents: 1500,
      issuesReceivedLast90Days: 30,
      issuesReadLast90Days: 2,
      issuesUnreadLast30Days: 9,
      readRate: 0.0667,
      costPerReadCents: 750,
    };
    render(
      <MemoryRouter>
        <ul>
          <SubscriptionRow sub={sub} costPerReadQuartile={4} />
        </ul>
      </MemoryRouter>,
    );
    expect(screen.getByText(/per read/)).toBeInTheDocument();
    expect(screen.queryByTestId('cpr-locked')).toBeNull();
  });
});

describe('landing', () => {
  it('leads with the beta and quotes no price', () => {
    renderMarketing('/', <LandingPage />);
    expect(screen.getAllByText(/public beta/i).length).toBeGreaterThan(0);
    // The band replaced the plan cards, so Nevarro's own price is gone. Scoped
    // to the plan figures on purpose: the page legitimately quotes money
    // elsewhere — a cited Substack revenue stat, and a worked "$40/month
    // newsletter you open twice" example — and a blanket /\$\d/ ban would
    // fail on those while catching nothing extra.
    expect(document.querySelectorAll('[data-plan]')).toHaveLength(0);
    const text = document.body.textContent ?? '';
    expect(text).not.toContain(`$${PLAN_PRICING.paid.monthly}`);
    expect(text).not.toContain(`$${PLAN_PRICING.paid.annual}`);
  });

  it('does not link pricing from the public nav', () => {
    renderMarketing('/', <LandingPage />);
    const links = Array.from(document.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(links).not.toContain('/pricing');
  });

  it('answers the cost question with free and open source, not a monthly figure', () => {
    renderMarketing('/', <LandingPage />);
    expect(screen.getByText(OPEN_SOURCE_COPY.en.faqA)).toBeInTheDocument();
  });

  it('links the source code from the pricing band and the footer', () => {
    renderMarketing('/', <LandingPage />);
    expect(screen.getByTestId('landing-source-link')).toHaveAttribute('href', SOURCE_REPO_URL);
    expect(screen.getByTestId('footer-source-code')).toHaveAttribute('href', SOURCE_REPO_URL);
  });
});

describe('pricing page', () => {
  // Unlinked but still routable, so an old link or a search result lands on a
  // page that says what's true: everything is free, and here is the source.
  it('says everything is free and shows no plans', () => {
    renderMarketing('/pricing', <PricingPage />);
    expect(
      screen.getByRole('heading', { level: 1, name: OPEN_SOURCE_COPY.en.pricingH1 }),
    ).toBeInTheDocument();
    expect(document.querySelectorAll('[data-plan]')).toHaveLength(0);
    const text = document.body.textContent ?? '';
    expect(text).not.toContain(`$${PLAN_PRICING.paid.monthly}`);
    expect(text).not.toMatch(/14 days/i);
  });

  it('lists every feature and links the source', () => {
    renderMarketing('/pricing', <PricingPage />);
    const list = screen.getByTestId('pricing-included-list');
    expect(list.querySelectorAll('li')).toHaveLength(FEATURE_KEYS.length);
    expect(screen.getByTestId('pricing-source-link')).toHaveAttribute('href', SOURCE_REPO_URL);
  });

  /**
   * A row may only be sold as a paid feature if someone can actually use it.
   *
   * `listen` was `{ free: false, paid: true }` while every entry point for
   * reading aloud sat behind `READER_LISTEN_ENABLED`, which is false — so
   * `/pricing` priced a capability no account of any tier could reach, and the
   * compare pages blamed Pro-gating for it twice. Tie the cell to the flag so
   * the two cannot drift apart again.
   */
  it('does not price a feature that is flagged off', () => {
    if (!READER_LISTEN_ENABLED) {
      expect(FEATURE_GRID.listen).toEqual({ free: 'soon', paid: 'soon' });
    } else {
      expect(FEATURE_GRID.listen.paid).toBe(true);
    }
  });
});

describe('beta copy', () => {
  it('covers every supported language', () => {
    for (const lang of SUPPORTED_LANGS) {
      const entry = BETA_COPY[lang];
      expect(entry, `missing ${lang}`).toBeDefined();
      for (const [key, value] of Object.entries(entry!)) {
        expect(value.trim(), `${lang}.${key} is empty`).not.toBe('');
      }
    }
  });

  it('is actually translated, not English copied around', () => {
    for (const lang of SUPPORTED_LANGS) {
      if (lang === 'en') continue;
      expect(BETA_COPY[lang]!.eyebrow, `${lang} reuses the English eyebrow`).not.toBe(
        BETA_COPY.en.eyebrow,
      );
    }
  });
});

describe('open-source copy', () => {
  it('covers every supported language', () => {
    for (const lang of SUPPORTED_LANGS) {
      const entry = OPEN_SOURCE_COPY[lang];
      expect(entry, `missing ${lang}`).toBeDefined();
      for (const [key, value] of Object.entries(entry!)) {
        expect(value.trim(), `${lang}.${key} is empty`).not.toBe('');
      }
    }
  });

  it('is actually translated, not English copied around', () => {
    for (const lang of SUPPORTED_LANGS) {
      if (lang === 'en') continue;
      expect(OPEN_SOURCE_COPY[lang]!.bandH2, `${lang} reuses the English band heading`).not.toBe(
        OPEN_SOURCE_COPY.en.bandH2,
      );
    }
  });

  it('names the licence in every language', () => {
    for (const lang of SUPPORTED_LANGS) {
      expect(OPEN_SOURCE_COPY[lang]!.faqA, `${lang} FAQ answer omits the licence`).toContain(
        'AGPL-3.0',
      );
    }
  });

  // `PRICING_FAQ_INDEX` is a positional override into a 20-locale table. If the
  // FAQ is reordered, the swap would replace the wrong answer and leave a
  // monthly price on a free product — so pin that the targeted entry is the one
  // that talks about money.
  it('overrides the FAQ entry that quotes a price', () => {
    const item = SECTIONS_COPY.en.faq.items[PRICING_FAQ_INDEX];
    expect(item).toBeDefined();
    expect(`${item!.q} ${item!.a}`).toMatch(/\$\d/);
  });
});

/**
 * Every surface that shows the logo shows the beta mark beside it.
 *
 * The point is coverage, not any one component: a tester who lands on a share
 * link, a shared stack, the quiz, or the waitlist should learn this is a beta
 * from the same place they learn whose product it is. `PublicChrome` covers the
 * marketing pages and the 404; the rest render their own header and were each
 * missing the chip until now.
 *
 * `getAllByText` rather than `getByText` because AuthShell renders two marks —
 * one in the desktop brand panel, one for the `md:hidden` mobile column — and
 * only one is visible at a given width.
 */
describe('the beta mark rides with the logo', () => {
  it('AuthShell (login / signup)', () => {
    render(
      <MemoryRouter>
        <AuthShell title="Log in to Nevarro">
          <div />
        </AuthShell>
      </MemoryRouter>,
    );
    expect(screen.getAllByText('Beta').length).toBeGreaterThan(0);
  });

  it('ShareReaderBar (under every shared read)', () => {
    render(
      <MemoryRouter>
        <ShareReaderBar />
      </MemoryRouter>,
    );
    expect(screen.getAllByText('Beta').length).toBeGreaterThan(0);
  });

  /**
   * The chip must sit *outside* the home link, or it joins the mark's
   * accessible name and screen readers announce "Nevarro home Beta".
   */
  it('never inside the logo link', () => {
    const { container } = render(
      <MemoryRouter>
        <AuthShell title="Log in">
          <div />
        </AuthShell>
      </MemoryRouter>,
    );
    for (const link of container.querySelectorAll('a')) {
      expect(link.textContent ?? '').not.toMatch(/beta/i);
    }
  });
});
