import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { HomeGuide, STEPS } from '../src/components/home/HomeGuide';
import { hasSeenHomeGuide, markHomeGuideSeen } from '../src/lib/home/guide-seen';
import { ALL_SPACES } from '../src/components/home/spaces';

/**
 * The first-run quick guide. A new account lands on a reading Home whose whole
 * surface hides behind an icon-only rail, so this is the one thing that names
 * it — hence the assertion that every space label actually appears.
 */
describe('HomeGuide', () => {
  it('renders nothing when closed', () => {
    render(<HomeGuide open={false} onClose={vi.fn()} />);
    expect(screen.queryByTestId('home-guide')).not.toBeInTheDocument();
  });

  it('opens on the first beat with no Back action', () => {
    render(<HomeGuide open onClose={vi.fn()} />);
    expect(screen.getByText(`Quick guide · 1 of ${STEPS.length}`)).toBeInTheDocument();
    expect(screen.getByText('Everything you read, in one calm place')).toBeInTheDocument();
    expect(screen.queryByTestId('home-guide-back')).not.toBeInTheDocument();
  });

  // Walks the real `STEPS` rather than a hardcoded four: the public beta appends
  // a closing beat, and a fixed count would fail the moment the flag moves in
  // either direction.
  it('walks forward and back through every beat', () => {
    render(<HomeGuide open onClose={vi.fn()} />);
    const next = () => fireEvent.click(screen.getByTestId('home-guide-next'));

    for (let i = 1; i < STEPS.length; i += 1) {
      next();
      expect(screen.getByText(STEPS[i]!.title)).toBeInTheDocument();
    }
    expect(
      screen.getByText(`Quick guide · ${STEPS.length} of ${STEPS.length}`),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('home-guide-back'));
    expect(screen.getByText(STEPS[STEPS.length - 2]!.title)).toBeInTheDocument();
  });

  it('names every rail space, so the guide can’t drift from the rail', () => {
    render(<HomeGuide open onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId('home-guide-next'));

    for (const space of ALL_SPACES) {
      expect(screen.getByText(space.label)).toBeInTheDocument();
    }
  });

  it('closes from the final beat’s CTA', () => {
    const onClose = vi.fn();
    render(<HomeGuide open onClose={onClose} />);
    for (let i = 0; i < STEPS.length - 1; i += 1) {
      fireEvent.click(screen.getByTestId('home-guide-next'));
    }

    expect(screen.getByTestId('home-guide-next')).toHaveTextContent('Start reading');
    fireEvent.click(screen.getByTestId('home-guide-next'));
    expect(onClose).toHaveBeenCalled();
  });

  it('closes on Escape and on the close button', () => {
    const onClose = vi.fn();
    const { unmount } = render(<HomeGuide open onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('home-guide-close'));
    expect(onClose).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('is a labelled modal dialog', () => {
    render(<HomeGuide open onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'home-guide-title');
  });

  it('restarts at the first beat when reopened', () => {
    const { rerender } = render(<HomeGuide open onClose={vi.fn()} />);
    fireEvent.click(screen.getByTestId('home-guide-next'));
    expect(screen.getByText(`Quick guide · 2 of ${STEPS.length}`)).toBeInTheDocument();

    rerender(<HomeGuide open={false} onClose={vi.fn()} />);
    rerender(<HomeGuide open onClose={vi.fn()} />);
    expect(screen.getByText(`Quick guide · 1 of ${STEPS.length}`)).toBeInTheDocument();
  });
});

describe('the home guide seen-flag', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('is unseen on a fresh browser and sticks once marked', () => {
    expect(hasSeenHomeGuide()).toBe(false);
    markHomeGuideSeen();
    expect(hasSeenHomeGuide()).toBe(true);
  });

  it('fails closed when storage is unavailable, so it never nags', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(hasSeenHomeGuide()).toBe(true);
    getItem.mockRestore();
  });

  it('swallows a write failure rather than crashing the shell', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => markHomeGuideSeen()).not.toThrow();
    setItem.mockRestore();
  });

  it('does not collide with the stacks intro flag', () => {
    markHomeGuideSeen();
    expect(localStorage.getItem('nevarro:stacks:intro-seen')).toBeNull();
  });
});
