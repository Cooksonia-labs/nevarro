import { describe, expect, it, vi, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Rail } from '../src/components/common/Rail';

/**
 * The shared horizontal rail.
 *
 * jsdom has no layout engine: `scrollWidth` and `clientWidth` are always 0, so
 * every rail would measure as "fits entirely, nothing to scroll" and the arrow
 * buttons would never render. `giveTrackGeometry` fakes the one thing the
 * component actually reads, then fires the `scroll` event the real browser
 * would fire so the component re-measures.
 */
function giveTrackGeometry({
  scrollLeft,
  clientWidth = 300,
  scrollWidth = 900,
}: {
  scrollLeft: number;
  clientWidth?: number;
  scrollWidth?: number;
}) {
  const track = screen.getByRole('list');
  Object.defineProperty(track, 'clientWidth', { value: clientWidth, configurable: true });
  Object.defineProperty(track, 'scrollWidth', { value: scrollWidth, configurable: true });
  Object.defineProperty(track, 'scrollLeft', {
    value: scrollLeft,
    writable: true,
    configurable: true,
  });
  const scrollBy = vi.fn();
  const scrollTo = vi.fn();
  Object.assign(track, { scrollBy, scrollTo });
  fireEvent.scroll(track);
  return { track, scrollBy, scrollTo };
}

function renderRail(itemCount = 5) {
  return render(
    <Rail label="Up next">
      {Array.from({ length: itemCount }, (_, i) => (
        <li key={i} className="flex-none basis-[250px] snap-start">
          <button type="button">Card {i}</button>
        </li>
      ))}
    </Rail>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Rail', () => {
  it('carries an explicit role="list", which display:flex strips in Safari', () => {
    renderRail();
    const track = screen.getByRole('list', { name: 'Up next' });
    expect(screen.getAllByRole('listitem')).toHaveLength(5);
    // Asserted as an *attribute*, not via getByRole: jsdom gives every <ul> the
    // implicit list role regardless of styling, so a role query passes whether
    // or not the attribute is there and proves nothing. The behaviour this
    // defends against — Safari dropping list semantics from a `display: flex`
    // <ul> — cannot be reproduced here, so the attribute is what we can hold.
    expect(track).toHaveAttribute('role', 'list');
  });

  it('names each arrow button after its own rail rather than reusing one label', () => {
    renderRail();
    giveTrackGeometry({ scrollLeft: 100 });
    // Two rails on one page must not both say "Scroll forward" — that is
    // ambiguous the moment a screen reader lists the controls.
    expect(screen.getByRole('button', { name: 'Scroll Up next forward' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Scroll Up next backward' })).toBeInTheDocument();
  });

  it('hides the arrows entirely when nothing overflows', () => {
    renderRail(1);
    // clientWidth === scrollWidth: the row fits, so there is nothing to scroll
    // to and an arrow would be a control that does nothing.
    giveTrackGeometry({ scrollLeft: 0, clientWidth: 900, scrollWidth: 900 });
    expect(screen.queryByRole('button', { name: /Scroll Up next/ })).not.toBeInTheDocument();
  });

  it('keeps an end-stop arrow focusable via aria-disabled instead of disabled', () => {
    renderRail();
    giveTrackGeometry({ scrollLeft: 0 });
    const back = screen.getByRole('button', { name: 'Scroll Up next backward' });
    // `disabled` would drop it out of the tab order, so a keyboard user could
    // never land on it and learn the control exists.
    expect(back).toHaveAttribute('aria-disabled', 'true');
    expect(back).not.toBeDisabled();
  });

  it('marks the forward arrow spent at the far end, tolerating fractional widths', () => {
    renderRail();
    // scrollLeft + clientWidth is a hair short of scrollWidth — a sub-pixel gap
    // that a strict equality check would treat as "more to scroll" forever.
    giveTrackGeometry({ scrollLeft: 599.4, clientWidth: 300, scrollWidth: 900 });
    expect(screen.getByRole('button', { name: 'Scroll Up next forward' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('scrolls by most of a screen, leaving context, when an arrow is pressed', async () => {
    renderRail();
    const { scrollBy } = giveTrackGeometry({ scrollLeft: 0, clientWidth: 300 });
    await userEvent.click(screen.getByRole('button', { name: 'Scroll Up next forward' }));
    expect(scrollBy).toHaveBeenCalledWith({ left: 240, behavior: 'smooth' });
  });

  it('does not scroll when a spent arrow is pressed', async () => {
    renderRail();
    const { scrollBy } = giveTrackGeometry({ scrollLeft: 0 });
    await userEvent.click(screen.getByRole('button', { name: 'Scroll Up next backward' }));
    // aria-disabled is advisory — the handler has to actually refuse.
    expect(scrollBy).not.toHaveBeenCalled();
  });

  it('drops smooth scrolling to instant when the OS asks for reduced motion', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    renderRail();
    const { scrollBy } = giveTrackGeometry({ scrollLeft: 0, clientWidth: 300 });
    await userEvent.click(screen.getByRole('button', { name: 'Scroll Up next forward' }));
    expect(scrollBy).toHaveBeenCalledWith({ left: 240, behavior: 'auto' });
  });

  it('jumps to either end on Home and End', () => {
    renderRail();
    const { track, scrollTo } = giveTrackGeometry({ scrollLeft: 300 });
    fireEvent.keyDown(track, { key: 'End' });
    expect(scrollTo).toHaveBeenCalledWith({ left: 900, behavior: 'smooth' });
    fireEvent.keyDown(track, { key: 'Home' });
    expect(scrollTo).toHaveBeenCalledWith({ left: 0, behavior: 'smooth' });
  });

  it('leaves arrow keys to the browser and the screen reader', () => {
    renderRail();
    const { track, scrollTo } = giveTrackGeometry({ scrollLeft: 300 });
    fireEvent.keyDown(track, { key: 'ArrowRight' });
    // Focus lives on the cards; hijacking arrows here would fight caret and
    // screen-reader navigation.
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('renders the edge fade only while there is more to scroll to', () => {
    const { rerender } = render(
      <Rail label="Up next" fade>
        <li className="flex-none basis-[250px]">
          <button type="button">Card</button>
        </li>
      </Rail>,
    );
    giveTrackGeometry({ scrollLeft: 0, clientWidth: 300, scrollWidth: 900 });
    expect(screen.getByTestId('rail-fade')).toBeInTheDocument();

    rerender(
      <Rail label="Up next" fade>
        <li className="flex-none basis-[250px]">
          <button type="button">Card</button>
        </li>
      </Rail>,
    );
    // At the end a fade would dim the last card for no reason.
    giveTrackGeometry({ scrollLeft: 600, clientWidth: 300, scrollWidth: 900 });
    expect(screen.queryByTestId('rail-fade')).not.toBeInTheDocument();
  });
});
