import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type {
  AlternativeSender,
  SubscriptionListItem,
  SubscriptionsListResponse,
} from '@nevarro/api-client';

/**
 * The Money ("Newsletters & spend") space must show each newsletter's real logo
 * on every subscription surface — the value ranking, the "Worth pruning" list,
 * and the cheaper-alternatives cards. This is a regression guard: those rows
 * shipped with an initials-only score chip and no logo, which read to users as
 * "the spend page has no newsletter logos". Logos are served from our own
 * `/logo` proxy (never a third-party favicon service directly), so each `src`
 * points at the API origin and is keyed on the sender domain.
 */

function sub(
  over: Partial<SubscriptionListItem> &
    Pick<SubscriptionListItem, 'id' | 'senderId' | 'senderName' | 'senderDomain'>,
): SubscriptionListItem {
  return {
    category: null,
    status: 'ACTIVE',
    deliverySource: 'UNKNOWN',
    deliverySourceInferred: false,
    publisherSignupUrl: null,
    monthlyCostCents: 0,
    issuesReceivedLast90Days: 10,
    issuesReadLast90Days: 9,
    issuesUnreadLast30Days: 1,
    readRate: 0.9,
    costPerReadCents: null,
    ...over,
  };
}

// score 90 → "Keep" (free, read often): a value-ranking row.
const KEEP = sub({
  id: 'k',
  senderId: 'sk',
  senderName: 'Stratechery',
  senderDomain: 'stratechery.com',
});
// score 0 → "Cancel" (paid, barely read, dear per read): appears in the value
// ranking AND the "Worth pruning" list, so its domain renders a logo twice.
const CANCEL = sub({
  id: 'c',
  senderId: 'sc',
  senderName: 'Pricey Weekly',
  senderDomain: 'priceyweekly.com',
  monthlyCostCents: 1500,
  readRate: 0.1,
  costPerReadCents: 300,
  issuesReceivedLast90Days: 8,
  issuesReadLast90Days: 1,
  issuesUnreadLast30Days: 4,
});

const SUBS: SubscriptionsListResponse = {
  totalMonthlyCostCents: 1500,
  paidCount: 1,
  freeCount: 1,
  monthlySpendHistory: [],
  subscriptions: [KEEP, CANCEL],
  categories: [],
};

const ALTS: AlternativeSender[] = [
  {
    id: 'a1',
    fromName: 'Cheap Weekly',
    fromEmail: 'hi@cheapweekly.com',
    domain: 'cheapweekly.com',
    category: null,
    costCents: 0,
    avgReadSeconds: 120,
    similarityScore: 0.8,
  },
  {
    id: 'a2',
    fromName: 'Budget Brief',
    fromEmail: 'hi@budgetbrief.co',
    domain: 'budgetbrief.co',
    category: null,
    costCents: 500,
    avgReadSeconds: 90,
    similarityScore: 0.7,
  },
];

const { subsState, altState } = vi.hoisted(() => ({
  subsState: { data: undefined as SubscriptionsListResponse | undefined, isLoading: false },
  altState: { data: undefined as { alternatives: AlternativeSender[] } | undefined },
}));

vi.mock('@nevarro/hooks', () => ({
  useSubscriptions: () => ({ ...subsState }),
  useSubscriptionSummary: () => ({ data: undefined }),
  useSavings: () => ({ data: undefined }),
  useAlternatives: () => ({ ...altState }),
}));

vi.mock('../src/lib/toast', () => ({ useToast: () => ({ showToast: vi.fn() }) }));

import { MoneySpace } from '../src/components/home/MoneySpace';

function renderMoney() {
  return render(
    <MemoryRouter>
      <MoneySpace />
    </MemoryRouter>,
  );
}

// Every logo is proxied through our own origin at the retina-clamped size the
// Money rows render at (36–44px → sz=128).
const proxy = (domain: string) => `http://localhost:3000/logo?domain=${domain}&sz=128`;

function logoSrcs(container: HTMLElement): (string | null)[] {
  return Array.from(container.querySelectorAll('img')).map((i) => i.getAttribute('src'));
}

describe('MoneySpace logos', () => {
  it("renders each subscription's real logo in the value ranking and the prune list", () => {
    subsState.data = SUBS;
    altState.data = undefined; // no alternatives → CheaperAlternatives self-omits
    const { container } = renderMoney();

    const srcs = logoSrcs(container);
    // Both subs get a logo in the ranking; the cancel sub also appears in the
    // "Worth pruning" list, so its domain renders a logo twice.
    expect(srcs).toContain(proxy('stratechery.com'));
    expect(srcs.filter((s) => s === proxy('priceyweekly.com'))).toHaveLength(2);
    expect(srcs).toHaveLength(3);
  });

  it("renders the alternative newsletter's real logo in Cheaper alternatives", () => {
    subsState.data = SUBS;
    altState.data = { alternatives: ALTS };
    const { container } = renderMoney();

    const srcs = logoSrcs(container);
    expect(srcs).toContain(proxy('cheapweekly.com'));
    expect(srcs).toContain(proxy('budgetbrief.co'));
  });
});
