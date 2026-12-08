# Drag-to-stack: what shipped, and the three things it did not

**Status: Open**

Dragging an edition onto a stack works on desktop and touch, with a keyboard
route beside it. Recorded as frame sequences at 1280px (mouse) and 390px (real
CDP touch events), plus the Tab path.

## What a drop actually does — read this before changing it

A stack holds **publications, not editions**. `StackItem` is keyed by `domain`
and unique on `[stackId, domain]`, so dropping an edition adds _the publication
it came from_ — the same thing the existing "Add to stack" menu does. Making
stacks hold individual editions would change what a stack is, which was
explicitly out of scope. The toast says the publication name for that reason.

## Three bugs a browser found that jsdom could not

Worth recording, because all three passed the unit tests:

1. **A native link drag killed the gesture.** The row contains an `<a href>`, so
   Chrome started its own drag on press-and-move and fired `pointercancel`,
   tearing down the pointer stream. Fixed with `draggable={false}` on the anchor.
2. **The browser stole the touch drag for scrolling.** Pointer events cannot
   refuse that; only a non-passive `touchmove` listener calling
   `preventDefault()` can, and only once the hold has elapsed. Declaring
   `touch-action: none` on the rows would have been simpler and much worse — a
   finger landing on an edition could no longer scroll the reading list.
3. **Every drop silently missed.** The tray is `pointer-events-none` so it does
   not block the page, but hit-testing uses `elementFromPoint`, which _skips_
   such elements — so drops landed on whatever was behind the tray. The frames
   looked completely correct; only asserting the drop _result_ caught it.

## Not done

**The mobile app has no drag.** `apps/mobile` is a separate Expo/React Native
tree — none of this code runs there. It already has `react-native-gesture-handler`
and `SwipeableRow`, so the equivalent is a gesture-handler pan, not a port.

**The recording is on `/dev/home-fixtures`, not an authed Home.** The drag
controller, the row, the tray and the drop targets are all the production
components — only the stack list is seeded into the query cache, keeping the
route API-free like the rest of that page. An authed recording needs the session
fixture that `followups/4.14-a11y-design-qa.md` already tracks as missing.

**No axe run over the drag state.** The tray is `aria-hidden` by design (it is a
pointer affordance with a complete non-pointer equivalent), but that decision has
not been through the authed axe suite because the suite cannot hold a drag open.

## An a11y bug fixed on the way past

The row's hover actions were `hidden group-hover:flex` — so **Save, Snooze and
Archive were unreachable by keyboard entirely**, not just the new one. Added
`group-focus-within:flex`. Without it, dragging really would have been the only
route to a stack, which is the regression `4.14-a11y-design-qa.md` warns about.
Tab order is now Save → Snooze → Archive → Add to stack.

## Unrelated flake found, not fixed

`apps/web/tests/TrySearch.test.tsx` ("in French") is **flaky on `main`**: it
sleeps 300ms on real timers and asserts a debounced query landed. Measured with
the branch's changes stashed in the same worktree: **1 failure in 6 control
runs**, versus 2 in 5 with them — indistinguishable, and it reproduces on an
untouched checkout. Left alone as out of scope; it wants a `waitFor` on the
assertion rather than a fixed sleep.
