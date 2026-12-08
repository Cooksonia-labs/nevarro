import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';

/**
 * Dragging an edition onto a stack.
 *
 * Built on Pointer Events rather than a drag-and-drop library. Three reasons,
 * in order of weight:
 *
 *   1. **Touch is not an afterthought here.** Pointer Events are the one input
 *      model that already unifies mouse, touch and pen, so "works on the mobile
 *      app" is the default rather than a second code path. HTML5 drag-and-drop
 *      does not fire on touch at all.
 *   2. `@dnd-kit/core` — the obvious choice — declares peer React ^16.8–^18 and
 *      this app is on React 19. It works in practice, but CLAUDE.md says the
 *      stack is locked and libraries are not added without approval, and an
 *      unmet peer on the framework itself is not the place to start.
 *   3. The keyboard and screen-reader route already exists and is not this:
 *      `AddToStackDialog` is a real dialog with a list of real buttons. Drag is
 *      *additive*, so this file does not need to reimplement focus management,
 *      which is the main thing a library would have bought.
 *
 * **Scrolling stays scrolling.** A touch drag needs a deliberate hold; a mouse
 * drag needs a small movement threshold. Without the hold, every attempt to
 * scroll the reading list would rip an edition out of it.
 */

export interface StackDragPayload {
  /** What a `StackItem` is actually keyed by. */
  domain: string;
  name: string;
  senderId: string;
  category?: string | null;
  /** Only for the drag chip and the toast — a stack holds publications. */
  subject: string;
}

interface StackDragContextValue {
  payload: StackDragPayload | null;
  overId: string | null;
  /** Call from `onPointerDown` on a draggable row. */
  press: (payload: StackDragPayload, event: ReactPointerEvent) => void;
}

const StackDragContext = createContext<StackDragContextValue | null>(null);

/** Marks an element as a drop target. Read by hit-testing, so it must be on the DOM node. */
export const DROP_ATTR = 'data-stack-drop';

const HOLD_MS = 280;
const MOVE_THRESHOLD_PX = 8;

export interface StackDragProviderProps {
  children: ReactNode;
  /** Fired once, on a drop over a registered target. */
  onDrop: (stackId: string, payload: StackDragPayload) => void;
}

export function StackDragProvider({ children, onDrop }: StackDragProviderProps) {
  const [payload, setPayload] = useState<StackDragPayload | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);

  // Everything the window listeners need, in refs — re-subscribing per move
  // would drop events mid-gesture.
  const pending = useRef<{
    payload: StackDragPayload;
    startX: number;
    startY: number;
    pointerId: number;
    touch: boolean;
    holdTimer: number | null;
  } | null>(null);
  const active = useRef(false);
  const overRef = useRef<string | null>(null);
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;

  const clear = useCallback(() => {
    if (pending.current?.holdTimer) window.clearTimeout(pending.current.holdTimer);
    pending.current = null;
    active.current = false;
    overRef.current = null;
    setPayload(null);
    setOverId(null);
    setPoint(null);
  }, []);

  const begin = useCallback(() => {
    if (!pending.current || active.current) return;
    active.current = true;
    setPayload(pending.current.payload);
  }, []);

  const hitTest = useCallback((x: number, y: number) => {
    const el = document.elementFromPoint(x, y);
    const target = el?.closest(`[${DROP_ATTR}]`);
    const id = target?.getAttribute(DROP_ATTR) ?? null;
    overRef.current = id;
    setOverId(id);
  }, []);

  useEffect(() => {
    function move(e: PointerEvent) {
      const p = pending.current;
      if (!p || e.pointerId !== p.pointerId) return;

      if (!active.current) {
        const far =
          Math.abs(e.clientX - p.startX) > MOVE_THRESHOLD_PX ||
          Math.abs(e.clientY - p.startY) > MOVE_THRESHOLD_PX;
        // On touch, movement before the hold elapses is a scroll, not a drag —
        // give the gesture up rather than fight the scroller for it.
        if (p.touch) {
          if (far) clear();
          return;
        }
        if (!far) return;
        begin();
      }

      // Only once dragging: preventing default earlier would swallow the scroll.
      e.preventDefault();
      setPoint({ x: e.clientX, y: e.clientY });
      hitTest(e.clientX, e.clientY);
    }

    function up(e: PointerEvent) {
      const p = pending.current;
      if (!p || e.pointerId !== p.pointerId) return;
      const wasDragging = active.current;
      const dropped = wasDragging ? overRef.current : null;
      const dragged = p.payload;
      clear();
      // A drag that ends on the row would otherwise be followed by a `click`
      // that opens the edition — the reader put it in a stack and got taken out
      // of the list. Swallow exactly one click, in the capture phase so the
      // anchor never sees it.
      if (wasDragging) {
        const swallow = (ev: MouseEvent) => {
          ev.preventDefault();
          ev.stopPropagation();
        };
        window.addEventListener('click', swallow, { capture: true, once: true });
        // If no click follows (a drop onto the tray, away from the row), the
        // listener must not linger and eat the reader's next real click.
        window.setTimeout(() => window.removeEventListener('click', swallow, true), 0);
      }
      if (dropped) onDropRef.current(dropped, dragged);
    }

    function cancel() {
      clear();
    }

    /**
     * Keep the browser from stealing an in-progress touch drag for scrolling.
     *
     * Once the hold has elapsed the gesture is ours, but the compositor does not
     * know that: the first `touchmove` is treated as the start of a scroll, and
     * the pointer stream is torn down with `pointercancel` mid-drag. Pointer
     * events cannot refuse that — only a **non-passive `touchmove`** can, and
     * only by preventing the default.
     *
     * Deliberately conditional on `active`. Declaring `touch-action: none` on
     * the rows instead would be simpler and much worse: a finger landing on an
     * edition could no longer scroll the reading list, which is the primary
     * gesture on the surface where most reading happens.
     */
    function touchMove(e: TouchEvent) {
      if (active.current) e.preventDefault();
    }

    function key(e: KeyboardEvent) {
      // Escape abandons a drag in flight, like every other modal gesture here.
      if (e.key === 'Escape' && pending.current) clear();
    }

    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('touchmove', touchMove, { passive: false });
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('touchmove', touchMove);
      window.removeEventListener('keydown', key);
    };
  }, [begin, clear, hitTest]);

  const press = useCallback(
    (next: StackDragPayload, event: ReactPointerEvent) => {
      // Primary button only; a right-click is a context menu.
      if (event.button !== 0) return;
      const touch = event.pointerType === 'touch' || event.pointerType === 'pen';
      pending.current = {
        payload: next,
        startX: event.clientX,
        startY: event.clientY,
        pointerId: event.pointerId,
        touch,
        holdTimer: touch ? window.setTimeout(() => begin(), HOLD_MS) : null,
      };
    },
    [begin],
  );

  const value = useMemo<StackDragContextValue>(
    () => ({ payload, overId, press }),
    [payload, overId, press],
  );

  return (
    <StackDragContext.Provider value={value}>
      {children}
      {payload && point ? <DragChip label={payload.name} x={point.x} y={point.y} /> : null}
    </StackDragContext.Provider>
  );
}

/** The thing under the finger. Pointer-events none, or it hit-tests itself. */
function DragChip({ label, x, y }: { label: string; x: number; y: number }) {
  return (
    <div
      aria-hidden="true"
      data-testid="stack-drag-chip"
      className="pointer-events-none fixed z-[60] -translate-x-1/2 -translate-y-1/2 rounded-full border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-3 py-1.5 text-[13px] font-semibold text-[color:var(--n-900)] shadow-lg"
      style={{ left: x, top: y }}
    >
      {label}
    </div>
  );
}

export function useStackDrag(): StackDragContextValue {
  const ctx = useContext(StackDragContext);
  if (!ctx) throw new Error('useStackDrag must be used inside <StackDragProvider>');
  return ctx;
}

/** True while any edition is being dragged — for revealing drop targets. */
export function useIsDraggingEdition(): boolean {
  return useStackDrag().payload !== null;
}
