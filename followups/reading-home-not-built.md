# Reading-Home redesign — not-built / not-wired inventory

**Status: Open** — reading-first Home (the new inbox) shipped in nine slices on
`feat/home-shell` (PR #227): the shell, the real-data Home with inbox parity,
the distraction-free reader overlay, the Money / Discover / Library / Settings
spaces, the **Assistant** space as a flagged shell, and the **⌘K command
palette**. **Every rail space now renders** (Assistant is UI-only until the AI
backend lands). This file tracks everything in the redesign that is stubbed,
partial, or not built yet, so nothing is silently dropped.

Legend: `[wired]` backend hook exists (just wire UI) · `[shaping]` data exists, needs shaping · `[backend]` needs new backend.

## Done (PR #227)

- Space rail + client-side switcher + governed `HomeIcons` module.
- Home space wired real: top-pick hero (Read/Listen/more-like-this/less-like-this/Not now),
  up-next queue, insight line (streak/spend/pruning), time-grouped reading list.
- Inbox parity carried: optimistic events, save delight, undoable archive,
  j/k/e/s/z keys, mark-all-read, hover quick-actions, skeleton/caught-up states.
- **Reader overlay** — in-place slide-up over the Home reusing the `/issue/:id`
  pipeline (sanitized body, size/width/theme prefs, TTS, share, Esc, progress bar).
- **Money space** — KPI row (spend + last-month trend, could-save, saved-so-far),
  value ranking (0–100 score → Keep/Watch/Cancel per sub), worth-pruning list, and
  cheaper-alternatives; a unit-tested pure value scorer. Read-only (actions
  deep-link to `/subscriptions`). See `money-space-loose-ends.md`.
- **Discover space** — "For you" recs board (reason + more/less-like-this feedback), the
  shared cheaper-alternatives strip, and a "Find newsletters" button opening the real
  `NewsletterDiscover` catalog search. Ratings/creator-profiles left out `[backend]`.
- **Library space** — search across everything (`useIssues` search), Saved + Up-next
  shelves with live `useIssueCounts` badges, browse-by-category (real category
  filter); rows open the reader overlay. Highlights/collections/goals/graph/offline
  left out `[backend]`.
- **Settings space** — in-Home launcher listing the canonical sections, deep-linking
  to the existing unchanged `/settings#<id>` page. No settings rebuilt (per directive:
  everything stays the same).
- **Assistant space** — flagged shell only (disabled ask bar + "Soon" capability
  cards + mentions disclaimer); invents no results. Full AI backend tracked in
  `assistant-space-not-built.md`.
- **⌘K command palette** — portalled palette (⌘K/Ctrl+K or the header button) to
  jump between spaces + a theme toggle; type-to-filter, ↑/↓/Enter/Esc, above the
  reader overlay. Wires the previously-stubbed "Search or jump to" button.
- Driven end-to-end on the demo account (top pick, 93 issues, archive+undo, reader
  open/close, Money on 26 subs, Discover board + catalog search, Library shelves +
  search + category on 5003 issues, all light+dark, 0 console errors).

## A. In the shipped Home — present but stubbed

- Built — ⌘K "Search or jump to" → **command palette built** (Slice 9): ⌘K/Ctrl+K or
  the header button, type-to-filter over the rail spaces + a theme toggle, ↑/↓
  Enter Esc, portalled above the reader overlay.
- "Up next" ordering → interim unread-newest; no user-orderable queue (#20). `[backend]`
- "Worth pruning" count → derived client-side; no first-class cleanup endpoint. `[shaping]`
- Money rail has-suggestions dot → wired but off (no signal). `[shaping]`
- Hero "Listen" → AI-summary TTS; 503-degrades until AI summaries configured. `[shaping]`

## B. Spaces — placeholder only (nothing built)

- **Assistant** — built: flagged shell; all capabilities still `[backend]` (need AI
  backend): ask-library #7, summaries #6, briefing #8, translate #9, reading
  assistant #10, task extraction #29, agent #34, mentions #35. See
  `assistant-space-not-built.md` for the finish checklist.
- **Library** — built: issue search, saved/up-next shelves, categories #2.
  Still open: highlights/notes #17 `[backend]`, collections #25/26 `[backend]`,
  timeline #5 `[shaping]`, goals #19 `[backend]`, knowledge graph #18 `[backend]`,
  offline #32 `[backend]` (+ full semantic search `[backend]`).
- **Discover** — built: for-you recs #21 + feedback, cheaper alternatives #23,
  catalog search #21 (opens `NewsletterDiscover`). Still open: ratings #22 `[backend]`,
  creator profiles #24 `[backend]`, a dedicated marketplace/browse-by-category view `[shaping]`.
- **Money** — built: budget #13, value ranking #3/#12, cleanup #1 (client
  heuristic), alternatives #23. Still open: inline cancel/swap (deep-links to
  `/subscriptions` for now), renewal alerts #11 `[backend]`, health report #37 `[backend]`.
- **Settings** — built: in-Home launcher into the existing `/settings` page (reuses it
  wholesale; nothing rebuilt). The settings themselves already exist; snooze #31 `[backend]`,
  calendar #28 `[backend]`, team #14/27 `[backend]`, gift #15 `[backend]` remain their own
  backend work.

## C. Reader overlay sub-features

- Body / type+width+theme / progress / share / TTS — shipped in PR #227.
- Highlight / Summarize / Notes — `[backend]` new (highlights model + AI); buttons are in
  the overlay's floating bar wired to "coming soon" toasts, no fake persistence.

## D. Cross-cutting, not yet

- Done — `/inbox` → `/home` cutover (2026-07-16): the authed `/` bounce and the
  post-onboarding redirect now land on `/home`; `/inbox` stays routable as the
  classic view. Full retirement of `/inbox` (nav links, `ReaderChrome` backTo
  default, redirects) is a later call.
- Mobile parity for the Home surface.
- Done — a11y + visual-regression baselines for the new Home. axe now walks `/home`
  - every space + the ⌘K palette in both themes (`e2e-a11y/axe-authed.spec.ts`)
    at zero serious/critical — the pass fixed real contrast/keyboard defects
    (white-on-accent, verdict-tone-on-tint, Assistant scroll region, danger
    labels, rail tooltips). Visual baselines render the deterministic
    `/dev/home-fixtures` (`e2e-visual/home.spec.ts`, darwin-only). Authed
    Lighthouse for `/home` is still open (the public Lighthouse job is web-only).

## Suggested next slices

`feat/home-*` branches, one space per slice, `[wired]`-first (quick wire-ups):
~~reader overlay~~ → ~~Money~~ → ~~Discover~~ → ~~Library~~ → ~~Settings~~ →
~~Assistant (flagged shell)~~ → ~~⌘K palette~~ → ~~a11y/visual baselines~~
(all done). ~~`/inbox`→`/home` cutover~~ (entry points cut over 2026-07-16).
Remaining: mobile parity, authed Lighthouse for `/home`. The `[backend]`
AI/graph/goals/marketplace-social features are their own roadmap (see
`assistant-space-not-built.md`), not blockers for the redesign.
