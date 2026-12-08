import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { UnsubscribeCascadeResponse } from '@nevarro/api-client';

const { mocks, state } = vi.hoisted(() => {
  const mocks = {
    recordOutcome: vi.fn(),
    swap: vi.fn(),
    cascadeMutate: vi.fn(),
    cascadeReset: vi.fn(),
    finishWithBrowser: vi.fn(),
  };
  const state = {
    subscriptions: [] as Array<{ id: string; senderId: string; senderDomain?: string }>,
    subsLoading: false,
    cascade: {
      isPending: false,
      isSuccess: false,
      isError: false,
      data: null as UnsubscribeCascadeResponse | null,
    },
    finish: { isPending: false, isSuccess: false, isError: false },
  };
  return { mocks, state };
});

vi.mock('@nevarro/hooks', () => ({
  useAlternatives: () => ({
    data: { alternatives: [], fromSender: { fromName: 'Morning Brew' } },
    isLoading: false,
  }),
  useSwapAlternative: () => ({ mutate: mocks.swap, isPending: false }),
  useRecordAlternativeOutcome: () => ({ mutate: mocks.recordOutcome }),
  useSubscriptions: () => ({
    data: { subscriptions: state.subscriptions },
    isLoading: state.subsLoading,
  }),
  useUnsubscribeSubscription: () => ({
    mutate: mocks.cascadeMutate,
    reset: mocks.cascadeReset,
    ...state.cascade,
  }),
  useFinishUnsubscribeWithBrowser: () => ({
    mutate: mocks.finishWithBrowser,
    ...state.finish,
  }),
}));

import { UnsubscribeDialog } from '../src/components/UnsubscribeDialog';

function cascadeResult(partial: Partial<UnsubscribeCascadeResponse>): UnsubscribeCascadeResponse {
  return {
    subscriptionId: 'sub-1',
    status: 'ACTIVE',
    unsubState: 'NONE',
    tier: 1,
    listUnsubscribeHttp: null,
    ...partial,
  };
}

function renderDialog(overrides: Partial<Parameters<typeof UnsubscribeDialog>[0]> = {}) {
  const onUnsubscribe = vi.fn();
  const onClose = vi.fn();
  render(
    <UnsubscribeDialog
      open
      senderId="sender-1"
      senderName="Morning Brew"
      onUnsubscribe={onUnsubscribe}
      onClose={onClose}
      {...overrides}
    />,
  );
  return { onUnsubscribe, onClose };
}

describe('UnsubscribeDialog cascade status flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.subscriptions = [{ id: 'sub-1', senderId: 'sender-1' }];
    state.subsLoading = false;
    state.cascade = { isPending: false, isSuccess: false, isError: false, data: null };
    state.finish = { isPending: false, isSuccess: false, isError: false };
  });

  it('fires the cascade with the matching subscription id and stays open', () => {
    const { onUnsubscribe, onClose } = renderDialog();

    fireEvent.click(screen.getByTestId('unsubscribe-dialog-unsub'));

    expect(mocks.recordOutcome).toHaveBeenCalledWith({
      fromSenderId: 'sender-1',
      outcome: 'UNSUBSCRIBED',
    });
    expect(mocks.cascadeMutate).toHaveBeenCalledWith('sub-1');
    expect(onUnsubscribe).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('falls back to closing when the sender has no subscription record', () => {
    state.subscriptions = [];
    const { onUnsubscribe, onClose } = renderDialog();

    fireEvent.click(screen.getByTestId('unsubscribe-dialog-unsub'));

    expect(mocks.cascadeMutate).not.toHaveBeenCalled();
    expect(onUnsubscribe).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('shows a spinner while the cascade runs', () => {
    state.cascade = { isPending: true, isSuccess: false, isError: false, data: null };
    renderDialog();

    expect(screen.getByTestId('unsubscribe-status-pending')).toBeInTheDocument();
    expect(screen.getByTestId('unsubscribe-dialog-done')).toBeDisabled();
  });

  it('shows the success message for UNSUBSCRIBED', () => {
    state.cascade = {
      isPending: false,
      isSuccess: true,
      isError: false,
      data: cascadeResult({ status: 'UNSUBSCRIBED', unsubState: 'UNSUBSCRIBED' }),
    };
    renderDialog();

    // The one state that may claim the publisher accepted.
    expect(screen.getByText('Unsubscribed')).toBeInTheDocument();
    expect(screen.getByText(/sender accepted/)).toBeInTheDocument();
  });

  it('shows the mailto message for EMAIL_SENT', () => {
    state.cascade = {
      isPending: false,
      isSuccess: true,
      isError: false,
      data: cascadeResult({ unsubState: 'EMAIL_SENT', tier: 2 }),
    };
    renderDialog();

    expect(screen.getByText(/unsubscribe email sent/i)).toBeInTheDocument();
    expect(screen.getByText(/a day or two/)).toBeInTheDocument();
  });

  it('shows the background message while tier 3 is queued', () => {
    state.cascade = {
      isPending: false,
      isSuccess: true,
      isError: false,
      data: cascadeResult({ unsubState: 'PENDING', tier: 3 }),
    };
    renderDialog();

    expect(screen.getByText(/still finishing with the sender/i)).toBeInTheDocument();
  });

  // Every non-UNSUBSCRIBED state must say plainly that delivery stopped here —
  // the cascade parks the subscription at PAUSED, so this is true in all of
  // them, and the old copy either promised an archive that never happened or
  // pointed at a link that did not exist.
  it.each([['EMAIL_SENT'], ['PENDING'], ['BROWSER_ATTEMPTED'], ['MANUAL_REQUIRED']] as const)(
    'promises no new issues for %s',
    (unsubState) => {
      state.cascade = {
        isPending: false,
        isSuccess: true,
        isError: false,
        data: cascadeResult({ unsubState, tier: 3 }),
      };
      renderDialog();

      expect(screen.getByText(/won.t see new issues from this sender/i)).toBeInTheDocument();
    },
  );

  it('falls back to the sender site when MANUAL_REQUIRED has no unsubscribe URL', () => {
    // The common case: no email from this sender has ever been parsed, so there
    // is no List-Unsubscribe header to offer. Previously this rendered copy
    // saying "use the link below" with no link below it.
    state.subscriptions = [{ id: 'sub-1', senderId: 'sender-1', senderDomain: 'sender.example' }];
    state.cascade = {
      isPending: false,
      isSuccess: true,
      isError: false,
      data: cascadeResult({ unsubState: 'MANUAL_REQUIRED', tier: 3, listUnsubscribeHttp: null }),
    };
    renderDialog();

    const link = screen.getByTestId('unsubscribe-manual-link');
    expect(link).toHaveAttribute('href', 'https://sender.example');
    expect(link).toHaveTextContent('Open sender.example');
  });

  it('links to the unsubscribe page for MANUAL_REQUIRED', () => {
    state.cascade = {
      isPending: false,
      isSuccess: true,
      isError: false,
      data: cascadeResult({
        unsubState: 'MANUAL_REQUIRED',
        tier: 3,
        listUnsubscribeHttp: 'https://sender.example/unsub?u=1',
      }),
    };
    renderDialog();

    const link = screen.getByTestId('unsubscribe-manual-link');
    expect(link).toHaveAttribute('href', 'https://sender.example/unsub?u=1');
    expect(link).toHaveAttribute('target', '_blank');
  });

  it('does not record a DISMISSED outcome when closing the status view', () => {
    state.cascade = {
      isPending: false,
      isSuccess: true,
      isError: false,
      data: cascadeResult({ unsubState: 'UNSUBSCRIBED' }),
    };
    const { onClose } = renderDialog();

    fireEvent.click(screen.getByTestId('unsubscribe-dialog-done'));

    expect(mocks.recordOutcome).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('shows an error message when the cascade request fails', () => {
    state.cascade = { isPending: false, isSuccess: false, isError: true, data: null };
    renderDialog();

    expect(screen.getByTestId('unsubscribe-status-error')).toBeInTheDocument();
  });

  /**
   * Tier 3 — the headless browser — must never start on its own.
   *
   * It used to: when the one-click and email tiers both failed, the cascade
   * queued a real Chromium against the publisher's unsubscribe page, and a
   * background sweep did it again 48 hours later. Nobody consented to either,
   * and it is a third party's site being driven by a bot. These pin that the
   * only way there is a reader pressing a button.
   */
  describe('browser attempt is opt-in', () => {
    function manualRequired(listUnsubscribeHttp: string | null) {
      state.cascade = {
        isPending: false,
        isSuccess: true,
        isError: false,
        data: cascadeResult({ unsubState: 'MANUAL_REQUIRED', tier: 2, listUnsubscribeHttp }),
      };
    }

    it('never fires on its own when the cascade stalls', () => {
      manualRequired('https://sender.example/unsub?u=1');
      renderDialog();

      expect(screen.getByTestId('unsubscribe-finish-for-me')).toBeInTheDocument();
      expect(mocks.finishWithBrowser).not.toHaveBeenCalled();
    });

    it('says what it will do before it does it', () => {
      manualRequired('https://sender.example/unsub?u=1');
      renderDialog();

      // The reader has to be able to tell that we are going to operate a
      // browser against someone else's site on their behalf.
      expect(screen.getByText(/open .* unsubscribe page in a browser/i)).toBeInTheDocument();
      expect(screen.getByText(/Nothing happens unless you ask/i)).toBeInTheDocument();
    });

    it('asks only when the reader presses it', () => {
      manualRequired('https://sender.example/unsub?u=1');
      renderDialog();

      fireEvent.click(screen.getByTestId('unsubscribe-finish-for-me'));

      expect(mocks.finishWithBrowser).toHaveBeenCalledWith('sub-1');
    });

    /**
     * No publisher page means tier 3 has no target, so offering it would be
     * offering something that cannot work. The manual fallback link still
     * appears — it points at the sender's own site.
     */
    it('is not offered when there is no publisher page to drive', () => {
      manualRequired(null);
      state.subscriptions = [{ id: 'sub-1', senderId: 'sender-1', senderDomain: 'sender.example' }];
      renderDialog();

      expect(screen.queryByTestId('unsubscribe-finish-for-me')).toBeNull();
      expect(screen.getByTestId('unsubscribe-manual-link')).toBeInTheDocument();
    });

    it('confirms once queued, without claiming it succeeded', () => {
      manualRequired('https://sender.example/unsub?u=1');
      state.finish = { isPending: false, isSuccess: true, isError: false };
      renderDialog();

      expect(screen.getByTestId('unsubscribe-browser-queued')).toBeInTheDocument();
      expect(screen.queryByTestId('unsubscribe-finish-for-me')).toBeNull();
    });

    it('points back at the manual link when the request fails', () => {
      manualRequired('https://sender.example/unsub?u=1');
      state.finish = { isPending: false, isSuccess: false, isError: true };
      renderDialog();

      expect(screen.getByTestId('unsubscribe-finish-error')).toBeInTheDocument();
      expect(screen.getByTestId('unsubscribe-manual-link')).toBeInTheDocument();
    });
  });
});
