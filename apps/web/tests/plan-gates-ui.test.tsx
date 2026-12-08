import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ApiError } from '@nevarro/api-client';

/**
 * The soft upgrade surfaces.
 *
 * `PLAN_ENFORCEMENT` ships OFF, so the server never actually returns
 * `upgrade_required` today and these branches are unreachable in normal
 * running. That is exactly why they are tested by fabricating the 403: the day
 * the flag is flipped must not be the day anyone finds out whether the UI
 * handles it, or whether it throws to the page error boundary instead.
 */
const { checkoutMutate, shownToasts, planState } = vi.hoisted(() => ({
  checkoutMutate: vi.fn(),
  shownToasts: [] as Array<{ variant?: string; message: string }>,
  planState: { isFree: true, isPro: false },
}));

vi.mock('@nevarro/hooks', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCheckout: () => ({ mutate: checkoutMutate, isPending: false }),
  usePlan: () => planState,
}));

vi.mock('../src/lib/toast', () => ({
  useToast: () => ({
    showToast: (input: { variant?: string; message: string }) => {
      shownToasts.push(input);
      return 'id';
    },
    toasts: [],
    dismissToast: vi.fn(),
  }),
}));

import { UpgradePanel } from '../src/components/plan/UpgradePanel';
import { CsvExportButton } from '../src/components/stats/CsvExportButton';
import { SubscriptionRow } from '../src/components/cost/SubscriptionRow';
import { isUpgradeRequired, planLimitFromError } from '../src/lib/plan';

// The paywall assertions below describe life *after* the public beta. `BETA` is
// a module constant, so it's mocked off here; the beta-on behaviour is pinned
// separately in `tests/beta.test.tsx` against the real flag.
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

function upgradeRequiredError() {
  return new ApiError(403, 'Forbidden', { error: 'upgrade_required', requiredPlan: 'PAID' });
}

beforeEach(() => {
  checkoutMutate.mockReset();
  shownToasts.length = 0;
  planState.isFree = true;
  planState.isPro = false;
});

describe('isUpgradeRequired', () => {
  it('recognises the server refusal', () => {
    expect(isUpgradeRequired(upgradeRequiredError())).toBe(true);
  });

  // A 403 for some other reason must not be dressed up as a paywall.
  it('ignores other errors', () => {
    expect(isUpgradeRequired(new ApiError(403, 'Forbidden', { error: 'not_your_issue' }))).toBe(
      false,
    );
    expect(isUpgradeRequired(new ApiError(500, 'Server Error', {}))).toBe(false);
    expect(isUpgradeRequired(new Error('offline'))).toBe(false);
    expect(isUpgradeRequired(null)).toBe(false);
  });
});

describe('UpgradePanel', () => {
  function renderPanel() {
    return render(
      <MemoryRouter>
        <UpgradePanel feature="The reading heatmap" />
      </MemoryRouter>,
    );
  }

  it('names the locked feature and points at the pricing page', () => {
    renderPanel();
    expect(screen.getByText(/The reading heatmap is a Pro feature/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /See what's included/ })).toHaveAttribute(
      'href',
      '/pricing',
    );
  });

  // No payment provider is wired up, so a buy button could only ever fail — and
  // a failed purchase attempt reads to the user as a payment that went wrong.
  it('offers no purchase action and promises no price', () => {
    renderPanel();
    expect(screen.queryByRole('button', { name: /upgrade/i })).toBeNull();
    expect(screen.queryByText(/\$16/)).toBeNull();
    expect(screen.getByText(/free while we test/i)).toBeInTheDocument();
  });
});

/**
 * The two rows the matrix has sold as Pro since the tier existed, with nothing
 * anywhere enforcing them.
 *
 * Neither can be guarded server-side. `GET /subscriptions` backs the Free spend
 * overview and has to keep answering; the CSV is built in the browser from data
 * the page already holds, so there is no request to refuse. That makes these
 * client checks the only enforcement point, and the only thing standing between
 * the pricing page and a paywall that isn't there.
 */
describe('client-side Pro gates', () => {
  describe('CSV export', () => {
    it('offers the download to Pro', () => {
      planState.isFree = false;
      planState.isPro = true;
      const onExport = vi.fn();
      render(
        <MemoryRouter>
          <CsvExportButton onExport={onExport} />
        </MemoryRouter>,
      );
      fireEvent.click(screen.getByTestId('csv-export'));
      expect(onExport).toHaveBeenCalledOnce();
    });

    it('shows Free a route to pricing instead of a download', () => {
      const onExport = vi.fn();
      render(
        <MemoryRouter>
          <CsvExportButton onExport={onExport} />
        </MemoryRouter>,
      );
      expect(screen.queryByTestId('csv-export')).toBeNull();
      const locked = screen.getByTestId('csv-export-locked');
      expect(locked).toHaveAttribute('href', '/pricing');
      fireEvent.click(locked);
      expect(onExport).not.toHaveBeenCalled();
    });
  });

  describe('cost-per-read', () => {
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

    function renderRow() {
      return render(
        <MemoryRouter>
          <ul>
            <SubscriptionRow sub={sub} costPerReadQuartile={4} />
          </ul>
        </MemoryRouter>,
      );
    }

    it('shows the figure to Pro', () => {
      planState.isFree = false;
      planState.isPro = true;
      renderRow();
      expect(screen.getByText(/per read/)).toBeInTheDocument();
      expect(screen.queryByTestId('cpr-locked')).toBeNull();
    });

    // The number itself is the product here — leaving it on screen for Free
    // accounts is what made the Pro column on /pricing a lie.
    it('withholds the figure from Free', () => {
      renderRow();
      expect(screen.queryByText(/per read/)).toBeNull();
      expect(screen.getByTestId('cpr-locked')).toHaveAttribute('href', '/pricing');
    });

    // Read rate is a Free-tier stat and rides in the same column block; gating
    // cost-per-read must not take it away too.
    it('still shows the read rate to Free', () => {
      renderRow();
      expect(screen.getByText(/read rate/)).toBeInTheDocument();
    });
  });
});

describe('planLimitFromError', () => {
  it('reads the allowance off a metered refusal', () => {
    const err = new ApiError(403, 'Forbidden', {
      error: 'upgrade_required',
      requiredPlan: 'PAID',
      limit: 1,
    });
    expect(planLimitFromError(err)).toBe(1);
  });

  // An all-or-nothing gate sends no `limit`; the caller must fall back to its
  // generic copy rather than rendering "undefined".
  it('returns null for a plain upgrade_required', () => {
    expect(planLimitFromError(upgradeRequiredError())).toBeNull();
    expect(planLimitFromError(new Error('offline'))).toBeNull();
  });
});
