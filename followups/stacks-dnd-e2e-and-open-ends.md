# Stacks drag-and-drop — no e2e guard, and what a drag test actually needs

**Status: Closed 2026-09-08.** Both pointer gestures are covered by
`apps/web/e2e/stacks-dnd.spec.ts` — reordering a stack, and dropping a
newsletter into one.

Drag-and-drop for Stacks shipped: a "Your newsletters" panel (from
`useSubscriptions`) is a drag source on both stacks surfaces, stack items are
sortable, and `useReorderStackItems` gained an optimistic `onMutate`.

## What is covered, and what is not

Covered by `apps/web/tests/StackDetailDnd.test.tsx`,
`StacksSpaceDrop.test.tsx`, `NewsletterLibraryPanel.test.tsx` — all driving
dnd-kit's **keyboard** sensor under jsdom. Both drag paths are mutation-checked
(breaking `arrayMove` fails the reorder test; reverting the collision detection
to bare `pointerWithin` fails the drop test).

**Not covered: the pointer drag.** jsdom does no layout, so a pointer drag there
would be measuring 0×0 rectangles. The gesture was verified manually against
`localhost` with a throwaway Playwright script — real mouse down/move/up, real
Chromium — and passed: drop-on-card added the newsletter (3 → 4 items, server
confirmed), and reorder persisted across a reload with no snap-back.

**Now committed as `apps/web/e2e/stacks-dnd.spec.ts`** — reorder only.

**The "drop cannot be tested here" claim was wrong, and was never measured.**
The reasoning went: the panel needs subscriptions → a fresh CI database has no
senders → seeding one means network or the search service. The second step is
false. `POST /subscriptions/subscribe` with catalog metadata (`newsletterId`,
`name`, `domain`) **creates the sender and the subscription itself**, and against
a `.example` domain — IANA-reserved, never resolves — it returns in **~0.2s**
with `provisionState: VERIFICATION_REQUIRED`, the honest "could not provision"
state. No worker, no search service, no reachable host.

Checking that took one `curl`. It sat written down as a limitation for hours
instead. **A constraint that has never been executed is a guess.**

Note the welcome subscription every account gets cannot stand in for it: the
panel deliberately hides senders on `*.flimsi.local` (web clips, the welcome
issue), so it is not draggable.

**The first version of that spec passed with the feature deleted.** It asserted
"the row did not snap back" with a 5s poll, which a fast local round trip
satisfies on its own — so it proved nothing about the optimistic update. Fixed by
`page.route`-ing the reorder request and holding it open for 3s: inside that
window, only the optimistic write can put the row in its new place. Measured both
ways — passes intact, fails with `onMutate` removed. **Any assertion about an
optimistic update has to outrun the request it is optimistic about, or it is
just testing that the server is quick.**

## What that spec will need — all four learned the hard way

Each of these silently produces "the drag did nothing", which is
indistinguishable from a broken implementation:

1. **Two full-screen modals swallow every pointer event.** `SecurityCheckGate`
   (`fixed inset-0 z-[90]`, plays a Lottie scene then clears) and `HomeGuide`
   (`fixed inset-0 z-40`, once per browser). Waiting for the _content_ to appear
   is not enough — the gate is on top of it. Set
   `flimsi:home:guide-seen` and `flimsi:stacks:intro-seen` in an
   `addInitScript`, and poll until `[data-testid="security-check-gate"]` is
   detached.
2. **dnd-kit needs intermediate mouse moves**, and one past the 6px activation
   threshold before the travel to the target. A single `mouse.move` to the
   destination does not start a drag.
3. **Pick a newsletter the target stack does not already hold.** The add is an
   idempotent upsert on `(stackId, domain)`, so dragging one that is already in
   leaves the count unchanged — correct behaviour, and an assertion on the count
   then fails for the wrong reason. (It did.)
4. **Assert on more than the disappearance of the source element.** A first pass
   checked "the subscribed recommendation left the board" by counting
   `rec-subscribe-<id>` — which the _old_ flip-to-"Subscribed"-chip behaviour
   also satisfies. It passed on a branch that did not contain the change.

Getting a browser to a state where the drag is reachable also needs a user past
`ONBOARDING_COMPLETE_STEP` (`HomeShell` bounces anyone below it) and at least
one subscription and one stack. `PATCH /auth/onboarding` + `POST
/subscriptions/subscribe` + `POST /stacks` over the API is much faster than
driving the UI.

Worth weighing before committing it: a timing-sensitive drag spec in a required
CI check can go flaky, and this repo already carries
[`trysearch-live-leg-flake.md`](trysearch-live-leg-flake.md).

**This already bit the jsdom tests once.** The keyboard lift originally waited a
fixed `setTimeout(0)` for `KeyboardSensor` to bind its listener. That is enough
on an idle machine and **not** enough under a loaded full-suite run — the drop
test passed in isolation and failed in `pnpm --filter @nevarro/web test`. Fixed by
waiting for the `drag-overlay` element, which only renders once `onDragStart` has
fired, so it is a real signal rather than a guess at a duration. Any browser spec
should wait on the same element rather than on a timeout.

## Other open ends

- ~~**Dragging a Library _issue_ into a stack is not possible.**~~ **Wrong, and
  shipped 2026-09-08.** The claim conflated two things: a stack cannot _hold an
  edition_ (true — `StackItem` is keyed `@@unique([stackId, domain])` with no
  issue column), but making Library rows **draggable** never needed a schema
  change. Every `IssueListItem` already carries its full `sender`, so dropping a
  read adds the publication it came from — which is what a stack is. Library rows
  now drag onto a "Your stacks" panel on the same screen (Home renders one space
  at a time, so the targets have to be there). Rows on synthetic per-user senders
  — web clips, the welcome issue — are deliberately not draggable.
  **Still open:** a stack holding an individual edition. That is a different
  product idea (closer to Kept/Saved than to a stack) and would need the `domain`
  uniqueness key replaced, since any per-edition model violates it immediately.
- **Mobile has no Stacks feature at all** (`apps/mobile`'s `stack` hits are
  expo-router navigation stacks), so there is no touch drag to build yet.
- **Visual baselines were not regenerated.** `test:visual` does not run in CI
  and its snapshots are `*-darwin.png`; the stacks surfaces are not among the
  covered specs today, so nothing went stale — but if a stacks baseline is ever
  added, note `maxDiffPixelRatio: 0.01` can hide a whole component.
- `StackDetail` still hand-rolls the arm-then-confirm delete idiom without the
  disarm paths that `components/common/ConfirmButton.tsx` has. Untouched here;
  still worth adopting next time that file is opened.
