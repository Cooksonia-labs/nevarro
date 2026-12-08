# Letters pop — type + hierarchy on the reading Home and all three AI summaries

**Status: Largely Resolved 2026-09-08** — shipped on `feat/letters-pop-type-scale` (PR #558).
The reported problem is fixed and verified; what remains are three adjacent findings surfaced
during the review that are deliberately **not** in that PR.

## What was reported

"Letters in inbox, especially in the AI summary, seem small."

## What was actually wrong

1. **The AI summary rendered in three places, at three sizes and two colours** — and none of
   them was the letter list, which is why it was hard to point at:
   - `components/intelligence/IntelligenceCard.tsx` — 15px, `--n-700`
   - `components/home/ReaderOverlay.tsx` (the "Summarize" tool) — 14px, `--n-700`
   - `components/issue/ListenButton.tsx` — 14px, `--n-800`, rendered by `IssuePreviewPane`
     in the `/inbox` preview pane and labelled "· AI summary". **This third one was found only
     by a full sweep**; two targeted greps had missed it, and it is the instance most literally
     "in the inbox".

   All three now use the `prose-base` step (17px) at `--n-900`.

2. **`IssueListItem.snippet` was dead data on the primary surface.** Populated on every list
   response (200-char truncation in `services/article-extract/hydrate-service.ts`), rendered
   only by the classic `/inbox` `IssueRow` — never by Home's `ReadingList`. That is why a
   letter on the surface users actually land on had nothing to say for itself.

3. **Rail subjects were smaller than the list beneath them** (15px vs 16px).

## What shipped

Seven components, one test literal, eight regenerated baselines. Subjects 16→18px, rails
15→18px (`prose-lg`, the serif step), Library shelf rows 14→16px, all three AI summaries
→17px/`--n-900`, Intelligence headline 19→22px to keep its lead over the summary.

Two changes in there are correctness, not taste:

- **`ROW_MIN_H` in `ReadingList.tsx`**, shared by the row and its skeleton. The skeleton was
  already 8px shorter than a loaded row (the list twitched on every load); a third line would
  have made that ~36px per row. It also keeps snippet-less rows the same height as their
  neighbours — measured in a browser with the snippet nodes removed: 95px either way.
- **`aria-label` on the row anchor.** A link's accessible name is computed from its contents,
  so moving the snippet inside the `<a>` would have made every row's name a paragraph of body
  copy. `RecentlySavedRail` had already hit and documented this. **axe does not flag it** — an
  overlong accessible name is not a violation — so it would have shipped silently.

## Open — deliberately not in PR #558

1. **`--n-800` is used for normal-size text in ~19 places and is not in `CONTRAST_PAIRS`.**
   Measured ratios are 13.35–15.19:1, so this is a **coverage gap, not a live failure**.
   Fixing it means adding the pair to `packages/ui/src/contrast.ts`, which breaks the hard
   `expect(rows.length).toBe(36)` assertion in `apps/web/tests/contrast.test.ts` — that count
   is intentional (a dropped pair should fail), so the bump to 38 belongs in its own change
   with the reasoning attached.

2. **`CLAUDE.md` is wrong about the density toggle.** It says "Toggle lives in the toolbar";
   on `main` there is no density control in `InboxToolbar.tsx`. The only setter is
   `components/settings/SettingsSections.tsx` (`/settings#inbox`, `/home?space=settings#inbox`).
   Not corrected here because it is unrelated to the type change and CLAUDE.md edits deserve
   their own diff.

3. **`IntelligenceCard` has no visual baseline** despite `/dev/intelligence-fixtures` existing,
   being screenshot-ready (`data-testid="intelligence-feed"`), and rendering verbatim
   production insight text. The AI summary changes are guarded only by `IntelligenceSpace.test.tsx`
   (text queries) and the authed axe walk. A baseline pair there is cheap and worth adding.

## Also confirmed while working (not action items)

- **The 8 `privacy`/`terms` visual failures are pre-existing.** Verified by stashing the branch
  and running `test:visual` on a pristine `origin/main` — same 8 fail. Already recorded in
  [`visual-baselines-stale.md`](visual-baselines-stale.md). They were left red on purpose;
  regenerating them would bless unreviewed drift from other PRs.
- **`TrySearch.test.tsx` is flaky under load**, not broken. It failed 1-in-5 runs on pristine
  `origin/main` with the branch stashed. `AuthFeatureDemo` and `HomeRail` time out the same way
  when the machine is busy. All pass in isolation; the full suite is green when uncontended.

## Safe-resume sequence

Baselines are darwin-only and `test:visual` is not in CI, so regenerate on a Mac. To refresh
the home set, **delete the PNGs first** — `test:visual:update` will not refresh a stale-but-
passing baseline at `maxDiffPixelRatio: 0.01`.
