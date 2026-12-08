import { describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RecentlySavedItem } from '@nevarro/api-client';
import { RecentlySavedRailView } from '../src/components/home/RecentlySavedRail';

/**
 * The Recently saved rail.
 *
 * Driven through the presentational view rather than the connected component:
 * the wiring is a single `useRecentlySaved` call, and mocking the hooks module
 * means re-stubbing it every time the component reaches for another hook —
 * which is exactly how an earlier version of this file broke when the Keep
 * control landed.
 *
 * The cases worth holding are the ones that would otherwise tell the reader
 * something false about their own library — a failed fetch reading as "nothing
 * saved" — plus the ones that make the strip legible: it labels *when*
 * something was saved (not when it arrived), it reserves its height while
 * loading, and filing is reachable by pointer and keyboard alike.
 */
function item(over: Partial<RecentlySavedItem> = {}): RecentlySavedItem {
  return {
    id: 'i1',
    subject: 'The macro frame after a noisy CPI print',
    snippet: null,
    receivedAt: '2026-01-05T09:00:00.000Z',
    savedAt: '2026-03-11T10:30:00.000Z',
    kept: false,
    state: 'saved',
    kind: 'newsletter',
    sourceUrl: null,
    author: null,
    publishedAt: null,
    folder: null,
    tags: [],
    costCents: null,
    costPerRead: null,
    readTimeSeconds: 360,
    sender: {
      id: 's1',
      fromName: 'Money Stuff',
      fromEmail: 'ms@bloomberg.test',
      domain: 'bloomberg.test',
      category: null,
    },
    ...over,
  } as RecentlySavedItem;
}

function renderRail(props: Partial<ComponentProps<typeof RecentlySavedRailView>> = {}) {
  return render(
    <RecentlySavedRailView items={[]} onOpen={vi.fn()} onOpenLibrary={vi.fn()} {...props} />,
  );
}

describe('RecentlySavedRail', () => {
  it('renders saved editions on the shared Rail', () => {
    renderRail({ items: [item()] });
    // Same primitive as Up next and Discover — so the same list role and the
    // same per-rail arrow labels come for free.
    expect(screen.getByRole('list', { name: 'Recently saved' })).toBeInTheDocument();
    expect(screen.getByText('The macro frame after a noisy CPI print')).toBeInTheDocument();
    expect(screen.getByText('Money Stuff')).toBeInTheDocument();
  });

  it('dates the card by when it was SAVED, not when it arrived', () => {
    // Received in January, saved in March; both old enough that `rowTimeLabel`
    // formats them as month+day rather than a weekday, so they differ visibly.
    renderRail({ items: [item()] });
    const label = screen.getByText(/^Saved /);
    expect(label.textContent).toContain('Mar');
    expect(label.textContent).not.toContain('Jan');
  });

  it('explains what the rail is for when nothing is saved', () => {
    renderRail({ items: [] });
    const empty = screen.getByTestId('empty-state');
    expect(empty).toHaveAttribute('data-variant', 'first-run');
    expect(screen.getByText('Nothing saved yet')).toBeInTheDocument();
    expect(screen.getByText('Recently saved')).toBeInTheDocument();
  });

  it('renders nothing at all when the request failed', () => {
    // The critical case: an error must NOT fall through to the empty state,
    // which would tell the reader their library is empty when it may not be.
    const { container } = renderRail({ error: true, items: [] });
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByTestId('empty-state')).not.toBeInTheDocument();
  });

  it('reserves the loaded height while loading so nothing shifts', () => {
    renderRail({ loading: true });
    const cards = screen
      .getByRole('status', { name: 'Loading recently saved' })
      .querySelectorAll('.min-h-\\[183px\\]');
    expect(cards.length).toBeGreaterThan(0);
    expect(cards[0]!.className).toContain('basis-[250px]');
  });

  it('opens the edition it was asked to open', async () => {
    const onOpen = vi.fn();
    renderRail({ items: [item()], onOpen });
    await userEvent.click(screen.getByRole('button', { name: /^Open “The macro frame/ }));
    expect(onOpen).toHaveBeenCalledWith('i1');
  });

  it('offers a way through to the full library', async () => {
    const onOpenLibrary = vi.fn();
    renderRail({ items: [item()], onOpenLibrary });
    // The rail is capped, so it must not be the only route to the saved set.
    await userEvent.click(screen.getByRole('button', { name: /See all/ }));
    expect(onOpenLibrary).toHaveBeenCalled();
  });

  it('renders the subject as text, never as publisher HTML', () => {
    const hostile = '<img src=x onerror=alert(1)>Hostile';
    const { container } = renderRail({ items: [item({ subject: hostile })] });
    // Scoped to the subject node: the card also renders SenderAvatar, which
    // legitimately emits an <img>, so a container-wide query would pass or fail
    // for the wrong reason.
    const subject = screen.getByText(hostile);
    expect(subject.querySelector('img')).toBeNull();
    expect(subject.textContent).toBe(hostile);
    expect(container.querySelector('[onerror]')).toBeNull();
  });

  describe('the Keep control', () => {
    it('files an edition from the card by pointer', async () => {
      const onKeep = vi.fn();
      renderRail({ items: [item()], onKeep });
      await userEvent.click(screen.getByRole('button', { name: /^Keep .* in library$/ }));
      expect(onKeep).toHaveBeenCalledWith('i1', 'The macro frame after a noisy CPI print');
    });

    it('is reachable and operable by keyboard, not just pointer', async () => {
      const onKeep = vi.fn();
      renderRail({ items: [item()], onKeep });
      const keepButton = screen.getByRole('button', { name: /^Keep .* in library$/ });
      keepButton.focus();
      expect(keepButton).toHaveFocus();
      // A real <button>, so Enter activates it — never a drag-only affordance.
      await userEvent.keyboard('{Enter}');
      expect(onKeep).toHaveBeenCalledTimes(1);
    });

    it('is a sibling of the card, never nested inside it', () => {
      renderRail({ items: [item()] });
      const card = screen.getByRole('button', { name: /^Open “The macro frame/ });
      const keepButton = screen.getByRole('button', { name: /^Keep .* in library$/ });
      // A <button> inside a <button> is invalid HTML and browsers disagree
      // about which one a click reaches — the rule PinnedStackCard follows.
      expect(card.contains(keepButton)).toBe(false);
    });

    it('names itself with the subject so two cards are distinguishable', () => {
      renderRail({ items: [item(), item({ id: 'i2', subject: 'A second edition' })] });
      // Two bare "Keep" buttons would be ambiguous the moment a screen reader
      // lists the controls on the page.
      expect(
        screen.getByRole('button', { name: /^Keep “A second edition” in library$/ }),
      ).toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: /in library$/ })).toHaveLength(2);
    });

    it('shows an already-kept edition as filed, and offers removal instead', async () => {
      const onUnkeep = vi.fn();
      const onKeep = vi.fn();
      renderRail({ items: [item({ kept: true })], onKeep, onUnkeep });
      const control = screen.getByRole('button', { name: /^Remove .* from library$/ });
      expect(control).toHaveAttribute('aria-pressed', 'true');
      await userEvent.click(control);
      // Pressing a filed card un-files it rather than filing it twice.
      expect(onUnkeep).toHaveBeenCalledWith('i1');
      expect(onKeep).not.toHaveBeenCalled();
    });
  });
});
