import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, act } from '@testing-library/react';

import { NewsletterLogo } from '../src/components/inbox/NewsletterLogo';
import { SenderAvatar } from '../src/components/home/SenderAvatar';
import { BrandMark } from '../src/components/delight/BrandMark';
import { PixelEgg } from '../src/components/delight/PixelEgg';
import {
  isPixelEggOn,
  resetPixelEgg,
  setPixelEgg,
  usePixelGrid,
} from '../src/lib/delight/pixel-egg';
import { motionEnabledNow } from '../src/lib/delight/motion';
import { popPixelBurst } from '../src/lib/delight/confetti';
import { playPixelBlip, playPixelDown } from '../src/lib/delight/sound';

// Only `motionEnabledNow` is stubbed; the toast still needs the real
// `useMotionEnabled`, so the rest of the module is kept.
vi.mock('../src/lib/delight/motion', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, motionEnabledNow: vi.fn(() => true) };
});
vi.mock('../src/lib/delight/confetti', () => ({ popPixelBurst: vi.fn(async () => {}) }));
vi.mock('../src/lib/delight/sound', () => ({
  playPixelBlip: vi.fn(),
  playPixelDown: vi.fn(),
}));

const motionMock = vi.mocked(motionEnabledNow);

/** Read the shared grid the way a mark does, so the spec sees what they see. */
function GridProbe() {
  return <span data-testid="grid">{usePixelGrid()}</span>;
}

/** Type a word on the document, the way the egg listens for it. */
function type(word: string, target: EventTarget = document) {
  for (const ch of word) fireEvent.keyDown(target, { key: ch });
}

beforeEach(() => {
  vi.clearAllMocks();
  motionMock.mockReturnValue(true);
});

afterEach(() => {
  // The flag is module-level global state — one spec must not leak into the next.
  resetPixelEgg();
});

/**
 * Typing `pixel` turns every newsletter mark into 12x12 pixel art. jsdom has no
 * 2D canvas context, so these specs also pin the null-context guard: the marks
 * must still render (as canvases) rather than throwing.
 */
describe('pixel easter egg', () => {
  it('is off until the word is typed, and toggles back off', () => {
    render(<PixelEgg />);
    expect(isPixelEggOn()).toBe(false);

    type('pixel');
    expect(isPixelEggOn()).toBe(true);

    type('pixel');
    expect(isPixelEggOn()).toBe(false);
  });

  // "pixle" is a common enough spelling that gating the joke on the right one
  // would just make the egg harder to find.
  it('also fires on the "pixle" spelling', () => {
    render(<PixelEgg />);
    type('pixle');
    expect(isPixelEggOn()).toBe(true);
  });

  it('fires mid-sentence, since the buffer only keeps the last letters', () => {
    render(<PixelEgg />);
    type('gopixel');
    expect(isPixelEggOn()).toBe(true);
  });

  it('always exits on Escape', () => {
    render(<PixelEgg />);
    type('pixel');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(isPixelEggOn()).toBe(false);
  });

  it('ignores typing inside a text field', () => {
    const { getByRole } = render(
      <>
        <PixelEgg />
        <input aria-label="search" />
      </>,
    );
    type('pixel', getByRole('textbox'));
    expect(isPixelEggOn()).toBe(false);
  });

  it('swaps the real logo for a pixel canvas and back again', () => {
    const { container, rerender } = render(<NewsletterLogo domain="tldr.tech" name="TLDR" />);
    expect(container.querySelector('img')).not.toBeNull();
    expect(container.querySelector('[data-testid="pixel-mark"]')).toBeNull();

    setPixelEgg(true);
    rerender(<NewsletterLogo domain="tldr.tech" name="TLDR" />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('canvas[data-testid="pixel-mark"]')).not.toBeNull();

    setPixelEgg(false);
    rerender(<NewsletterLogo domain="tldr.tech" name="TLDR" />);
    expect(container.querySelector('img')).not.toBeNull();
  });

  // A half-pixelated inbox — real logos retro, fallback chips smooth — reads as
  // a rendering bug rather than an effect, so the monogram has to pixelate too.
  it('pixelates the fallback monogram, not just real logos', () => {
    setPixelEgg(true);
    const { container } = render(<NewsletterLogo domain="" name="Orphan Letter" />);
    expect(container.querySelector('span[aria-hidden="true"]')).toBeNull();
    expect(container.querySelector('canvas[data-testid="pixel-mark"]')).not.toBeNull();
  });

  it('pixelates a sender chip that has no domain at all', () => {
    setPixelEgg(true);
    const { container } = render(<SenderAvatar id="s1" name="No Domain" />);
    expect(container.querySelector('canvas[data-testid="pixel-mark"]')).not.toBeNull();
  });

  it('keeps the canvas sized to its CSS box so blocks stay hard-edged', () => {
    setPixelEgg(true);
    const { container } = render(<NewsletterLogo domain="tldr.tech" name="TLDR" size={36} />);
    const canvas = container.querySelector('canvas') as HTMLCanvasElement;
    // Backing store must equal the CSS box in device pixels — any mismatch makes
    // the browser resample the canvas smoothly and undoes the pixelation.
    expect(canvas.style.width).toBe('36px');
    expect(canvas.width).toBe(36 * (window.devicePixelRatio || 1));
  });
});

/**
 * The crunch: activation steps every mark through coarser grids before settling,
 * driven from the store so they all de-rez together.
 */
describe('pixel egg crunch-down', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('steps 48 -> 24 -> 12 and stays there', () => {
    const { getByTestId } = render(<GridProbe />);
    expect(getByTestId('grid').textContent).toBe('12');

    act(() => setPixelEgg(true, { animate: true }));
    expect(getByTestId('grid').textContent).toBe('48');

    act(() => vi.advanceTimersByTime(130));
    expect(getByTestId('grid').textContent).toBe('24');

    act(() => vi.advanceTimersByTime(130));
    expect(getByTestId('grid').textContent).toBe('12');

    // Nothing further is queued.
    act(() => vi.advanceTimersByTime(1000));
    expect(getByTestId('grid').textContent).toBe('12');
  });

  // The egg is a static visual state, so quieting motion means skipping the
  // transition into it — not skipping the effect.
  it('lands straight on the resting grid when motion is off', () => {
    motionMock.mockReturnValue(false);
    const { getByTestId } = render(<GridProbe />);

    act(() => setPixelEgg(true, { animate: true }));
    expect(getByTestId('grid').textContent).toBe('12');
    expect(isPixelEggOn()).toBe(true);
  });

  it('cancels a crunch already in flight when the egg goes off mid-animation', () => {
    const { getByTestId } = render(<GridProbe />);
    act(() => setPixelEgg(true, { animate: true }));
    expect(getByTestId('grid').textContent).toBe('48');

    act(() => setPixelEgg(false));
    expect(getByTestId('grid').textContent).toBe('12');

    // A pending step firing here would strand the grid at a coarse value with
    // the egg already off, so the next activation would start mid-crunch.
    act(() => vi.advanceTimersByTime(500));
    expect(getByTestId('grid').textContent).toBe('12');
  });
});

describe('pixel egg activation moment', () => {
  it('bursts, blips, marks the page, and names the way out', () => {
    const { getByRole } = render(<PixelEgg />);

    type('pixel');
    expect(popPixelBurst).toHaveBeenCalledTimes(1);
    expect(playPixelBlip).toHaveBeenCalledTimes(1);
    expect(document.documentElement.hasAttribute('data-pixel-mode')).toBe(true);

    const banner = getByRole('status');
    expect(banner.textContent).toContain('Pixel mode');
    expect(banner.textContent).toContain('Esc to exit');
  });

  it('leaves quietly — no second burst on the way out', () => {
    render(<PixelEgg />);
    type('pixel');
    vi.mocked(popPixelBurst).mockClear();

    type('pixel');
    expect(playPixelDown).toHaveBeenCalledTimes(1);
    expect(popPixelBurst).not.toHaveBeenCalled();
    expect(document.documentElement.hasAttribute('data-pixel-mode')).toBe(false);
  });

  it('clears the page attribute on Escape too', () => {
    render(<PixelEgg />);
    type('pixel');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.documentElement.hasAttribute('data-pixel-mode')).toBe(false);
  });

  it('hides the banner after a couple of seconds', () => {
    vi.useFakeTimers();
    try {
      const { queryByRole } = render(<PixelEgg />);
      type('pixel');
      expect(queryByRole('status')).not.toBeNull();

      act(() => vi.advanceTimersByTime(2000));
      expect(queryByRole('status')).toBeNull();
      // The mode itself is still on — only the banner timed out.
      expect(isPixelEggOn()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('brand mark', () => {
  it('swaps the SVG mark for a pixel canvas and back', () => {
    const { container, rerender } = render(<BrandMark size={30} />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container.querySelector('canvas')).toBeNull();

    setPixelEgg(true);
    rerender(<BrandMark size={30} />);
    const canvas = container.querySelector(
      'canvas[data-testid="pixel-brand-mark"]',
    ) as HTMLCanvasElement;
    expect(canvas).not.toBeNull();
    // Same load-bearing sizing rule as the newsletter marks.
    expect(canvas.style.width).toBe('30px');
    expect(canvas.width).toBe(30 * (window.devicePixelRatio || 1));

    setPixelEgg(false);
    rerender(<BrandMark size={30} />);
    expect(container.querySelector('svg')).not.toBeNull();
  });

  // jsdom has neither a 2D context nor Path2D; the mark must degrade to an
  // empty canvas rather than taking the page down with it.
  it('renders without a 2D context or Path2D', () => {
    setPixelEgg(true);
    expect(() => render(<BrandMark size={26} />)).not.toThrow();
  });

  it("carries a caller's test id across the swap", () => {
    setPixelEgg(true);
    const { container } = render(<BrandMark size={26} data-testid="inbox-logo" />);
    expect(container.querySelector('[data-testid="inbox-logo"]')).not.toBeNull();
  });
});
