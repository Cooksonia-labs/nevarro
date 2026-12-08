import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DROP_ATTR, StackDragProvider, useStackDrag } from '../src/lib/stacks/stack-drag';
import type { StackDragPayload } from '../src/lib/stacks/stack-drag';

/**
 * The gesture, driven through real pointer events.
 *
 * Most of what matters here is what the drag must *not* do: it must not steal a
 * tap, must not steal a scroll, and must not open the edition it was just used
 * to file. Those are the failures a reader would report as "the app is fighting
 * me", and none of them is visible in a screenshot.
 */

const PAYLOAD: StackDragPayload = {
  domain: 'stratechery.com',
  name: 'Stratechery',
  senderId: 'snd_1',
  category: 'tech',
  subject: 'An edition',
};

function Harness({ onDrop }: { onDrop: (stackId: string, p: StackDragPayload) => void }) {
  return (
    <StackDragProvider onDrop={onDrop}>
      <Row />
      <div {...{ [DROP_ATTR]: 'stack_a' }} data-testid="target">
        Target
      </div>
    </StackDragProvider>
  );
}

function Row() {
  const { press } = useStackDrag();
  return (
    <button type="button" data-testid="row" onPointerDown={(e) => press(PAYLOAD, e)}>
      Row
    </button>
  );
}

/** jsdom's `elementFromPoint` always returns null, so hit-testing needs a stand-in. */
function pointAt(el: Element | null) {
  document.elementFromPoint = () => el as Element;
}

describe('dragging an edition onto a stack', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function startMouse(x = 0, y = 0) {
    fireEvent.pointerDown(screen.getByTestId('row'), {
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      clientX: x,
      clientY: y,
    });
  }

  function move(x: number, y: number) {
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y });
  }

  it('does not begin on a press alone — a click must stay a click', () => {
    const onDrop = vi.fn();
    render(<Harness onDrop={onDrop} />);
    startMouse();
    expect(screen.queryByTestId('stack-drag-chip')).toBeNull();
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('does not begin inside the movement threshold', () => {
    render(<Harness onDrop={vi.fn()} />);
    startMouse();
    pointAt(null);
    move(4, 3); // < 8px
    expect(screen.queryByTestId('stack-drag-chip')).toBeNull();
  });

  it('begins past the threshold and drops on the target under the pointer', () => {
    const onDrop = vi.fn();
    render(<Harness onDrop={onDrop} />);
    startMouse();
    pointAt(screen.getByTestId('target'));
    move(40, 40);

    expect(screen.getByTestId('stack-drag-chip')).toHaveTextContent('Stratechery');

    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onDrop).toHaveBeenCalledTimes(1);
    expect(onDrop).toHaveBeenCalledWith('stack_a', PAYLOAD);
  });

  it('drops nothing when released away from a target', () => {
    const onDrop = vi.fn();
    render(<Harness onDrop={onDrop} />);
    startMouse();
    pointAt(null);
    move(40, 40);
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('abandons on Escape', () => {
    const onDrop = vi.fn();
    render(<Harness onDrop={onDrop} />);
    startMouse();
    pointAt(screen.getByTestId('target'));
    move(40, 40);
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(screen.queryByTestId('stack-drag-chip')).toBeNull();
    fireEvent.pointerUp(window, { pointerId: 1 });
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('swallows the click that follows a drag, so filing does not also open the edition', () => {
    const onDrop = vi.fn();
    const onClick = vi.fn();
    render(
      <div onClick={onClick}>
        <Harness onDrop={onDrop} />
      </div>,
    );
    startMouse();
    pointAt(screen.getByTestId('target'));
    move(40, 40);
    fireEvent.pointerUp(window, { pointerId: 1 });

    fireEvent.click(screen.getByTestId('row'));
    expect(onClick).not.toHaveBeenCalled();
  });

  it('lets the next click through once the drag is over', () => {
    const onClick = vi.fn();
    render(
      <div onClick={onClick}>
        <Harness onDrop={vi.fn()} />
      </div>,
    );
    startMouse();
    pointAt(screen.getByTestId('target'));
    move(40, 40);
    fireEvent.pointerUp(window, { pointerId: 1 });

    // The one-shot suppressor must not linger past the drag; if it did, the
    // reader's *next* real click would silently do nothing.
    vi.advanceTimersByTime(1);
    fireEvent.click(screen.getByTestId('row'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe('touch', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function startTouch() {
    fireEvent.pointerDown(screen.getByTestId('row'), {
      pointerId: 2,
      pointerType: 'touch',
      button: 0,
      clientX: 0,
      clientY: 0,
    });
  }

  it('requires a deliberate hold, so a flick still scrolls the list', () => {
    const onDrop = vi.fn();
    render(<Harness onDrop={onDrop} />);
    startTouch();
    pointAt(screen.getByTestId('target'));

    // Moving before the hold elapses is a scroll. The gesture is given up
    // rather than fought for — otherwise the reading list would be unscrollable
    // on a phone, which is where most reading happens.
    fireEvent.pointerMove(window, { pointerId: 2, pointerType: 'touch', clientX: 0, clientY: 60 });
    expect(screen.queryByTestId('stack-drag-chip')).toBeNull();

    fireEvent.pointerUp(window, { pointerId: 2 });
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('begins after the hold, and then drops', () => {
    const onDrop = vi.fn();
    render(<Harness onDrop={onDrop} />);
    startTouch();
    pointAt(screen.getByTestId('target'));

    vi.advanceTimersByTime(300);
    fireEvent.pointerMove(window, { pointerId: 2, pointerType: 'touch', clientX: 10, clientY: 20 });

    expect(screen.getByTestId('stack-drag-chip')).toBeInTheDocument();
    fireEvent.pointerUp(window, { pointerId: 2 });
    expect(onDrop).toHaveBeenCalledWith('stack_a', PAYLOAD);
  });
});
