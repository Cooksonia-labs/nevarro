# Rails + library keep — loose ends

**Status: Open** — shipped in PRs #518–#523 (stacked). Everything the brief asked for
landed; these are the things deliberately _not_ done, plus two findings worth acting on.

## What shipped

- `apps/web/src/components/common/Rail.tsx` — one horizontal card rail. Hover/focus arrows,
  `aria-disabled` end-stops, scroll-snap, `Home`/`End`, `role="list"`, reduced motion through
  `motionEnabledNow()`, contained horizontal overscroll.
- All three card rails on it: `UpNextQueue`, `discover/CreatorsRow`, and the new
  `home/RecentlySavedRail`.
- `GET /issues/recently-saved` — ordered by save time, sharing `saved-issues.ts` with the
  weekly saved email.
- `LibraryItem` + `POST`/`DELETE /issues/:id/library` + `GET /issues/library`, a Keep control
  on the card, and a "Kept" shelf in Library.
- `playwright.touch.config.ts` (`pnpm --filter @nevarro/web test:touch`) and
  `e2e-a11y/axe-rails.spec.ts`.

## Not done

- **Real iOS Safari.** The touch project is `mobile-chromium` on `devices['Pixel 7']`, which
  has genuine `hasTouch`/`isMobile`. It is **not** iOS Safari, and `devices['iPhone 13']`
  would not fix that — its WebKit is not iOS Safari either, and is not installed here.
  Real coverage needs a device lab. Do not rename the project to `iphone` to close this.
- **The Expo app does not get the Rail.** `apps/mobile` is a separate React Native codebase
  with its own `SwipeableRow`; the rails are web-only. The brief's touch requirement was read
  as "the web app on a touch viewport", which is what nevarroapp.com serves.
- **No visual baselines for the rails.** `test:visual` is deliberately not run in CI and its
  baselines are platform-specific. The fixture's saved dates were pinned outside
  `rowTimeLabel`'s seven-day weekday window so a baseline taken later cannot go stale on its
  own, but no PNGs were added.
- ~~The Kept shelf has no removal control~~ **Closed.** Each Kept row now carries a remove
  control — a sibling of the row button, never nested, named with the subject. Only the Kept
  shelf gets one: "Saved" and "Up next" are projections of a derived state with no row to
  delete, so a control there could not do what it says.
- **`GET /issues/library` is uncapped-but-limited** (default 50, max 100) with no cursor. A
  reader who keeps hundreds will not see them all. Paginate when that is real.
- **`listSavedIssueRefs` scans at most 200 save events** before dedupe and
  archive-cancellation, so a reader with ~190 archived saves ahead of their live ones could
  see a short rail. Documented at the constant; the alternative was an unbounded scan of the
  whole save history on every Home render.

## Found by real-data verification (fixed)

Driving the real Home against a real database — not the `/dev` fixture routes — surfaced two
defects in the undo path that fixtures structurally could not show, because the fixture page
does not mount `AskDock`:

- **Undo was unclickable.** `AskDock` is `fixed bottom-5 right-5 z-[60]`; the toast region was
  `z-50` in the same corner. The dock intercepted the toast's action button, so an accidental
  filing had no way back. Toast region moved to `z-[70]` — this affects **every** action toast
  on that surface, not only this feature's.
- **The keep toast auto-dismissed in 3s** (`success`), where the undoable-archive precedent
  uses `info` and five seconds.

Both fixed in `4a6c8d10`, with a guard that fails if the two z-indexes invert again.

**Lesson worth keeping:** every screenshot in the first pass came from `/dev/home-fixtures` and
`/dev/entity-fixtures`. Those render the real components, which made them feel like sufficient
evidence — but they omit the surrounding app chrome, and the defect lived precisely in the
interaction between this feature and chrome the fixture never mounts.

## Two findings worth acting on

- **`gatherSavedIssues` never carried `readableEditionWhere`.** The weekly saved-issues email
  selects edition subjects with no readable-edition predicate. The new endpoint does carry it
  (via `buildIssueListItems`), and the shared helper returns refs only, so the email's own
  query is unchanged by this work. Probably benign — a reader had to see an edition to save
  it — but _whether a save can outlive readability was not traced_, and that is the question
  to answer before calling it fine.
- ~~`clips.test.ts` has two pre-existing failures~~ **Resolved: local-only.** They pass in CI
  on every PR since. The route does a server-side `fetch` and the local sandbox blocks it —
  so the red pair is an artefact of running the suite here, not a defect. Expect them locally;
  do not chase them.

## Also noticed, not touched

At 390px on `/dev/home-fixtures`, `StartHereHero`'s action row (Read now / Listen / 👍 / 👎)
clips its last button at the right edge. Pre-existing and outside this task's scope; the page
body itself does not scroll sideways. Belongs with the mobile-overflow sweep.
