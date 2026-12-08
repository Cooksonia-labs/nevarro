import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { StacksIntro } from '../src/components/stacks/StacksIntro';
import { hasSeenStacksIntro, markStacksIntroSeen } from '../src/lib/stacks/intro-seen';

/**
 * The first-run walkthrough for Stacks. Three empty shelves don't explain what
 * a stack is for, so the demo does — once per browser, and replayable after.
 */
describe('StacksIntro', () => {
  it('renders nothing when closed', () => {
    render(<StacksIntro open={false} onClose={vi.fn()} />);
    expect(screen.queryByTestId('stacks-intro')).not.toBeInTheDocument();
  });

  it('opens on the first beat with no Back action', () => {
    render(<StacksIntro open onClose={vi.fn()} />);
    expect(screen.getByText(/How stacks work · 1 of 3/)).toBeInTheDocument();
    expect(screen.getByText('Group what belongs together')).toBeInTheDocument();
    expect(screen.queryByTestId('stacks-intro-back')).not.toBeInTheDocument();
  });

  it('walks forward and back through all three beats', () => {
    render(<StacksIntro open onClose={vi.fn()} />);

    fireEvent.click(screen.getByTestId('stacks-intro-next'));
    expect(screen.getByText('Grow it past what you already read')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('stacks-intro-next'));
    expect(screen.getByText('Share it, or borrow someone else’s')).toBeInTheDocument();
    expect(screen.getByText(/How stacks work · 3 of 3/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('stacks-intro-back'));
    expect(screen.getByText('Grow it past what you already read')).toBeInTheDocument();
  });

  it('closes from the final beat’s CTA', () => {
    const onClose = vi.fn();
    render(<StacksIntro open onClose={onClose} />);
    fireEvent.click(screen.getByTestId('stacks-intro-next'));
    fireEvent.click(screen.getByTestId('stacks-intro-next'));

    expect(screen.getByTestId('stacks-intro-next')).toHaveTextContent('Build my first stack');
    fireEvent.click(screen.getByTestId('stacks-intro-next'));
    expect(onClose).toHaveBeenCalled();
  });

  it('closes on Escape and on the close button', () => {
    const onClose = vi.fn();
    const { unmount } = render(<StacksIntro open onClose={onClose} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('stacks-intro-close'));
    expect(onClose).toHaveBeenCalledTimes(2);
    unmount();
  });

  it('is a labelled modal dialog', () => {
    render(<StacksIntro open onClose={vi.fn()} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'stacks-intro-title');
  });
});

describe('the stacks intro seen-flag', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('is unseen on a fresh browser and sticks once marked', () => {
    expect(hasSeenStacksIntro()).toBe(false);
    markStacksIntroSeen();
    expect(hasSeenStacksIntro()).toBe(true);
  });

  it('fails closed when storage is unavailable, so it never nags', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(hasSeenStacksIntro()).toBe(true);
    getItem.mockRestore();
  });

  it('swallows a write failure rather than crashing the space', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(() => markStacksIntroSeen()).not.toThrow();
    setItem.mockRestore();
  });
});
