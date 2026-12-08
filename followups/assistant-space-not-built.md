# Assistant space — Ask is live; the rest of the roadmap is not

**Status: Partially resolved 2026-08-16** — the "shell only" framing below is
**out of date for Ask**. `AssistantSpace.tsx` no longer carries a "Coming soon"
badge or a disabled ask bar: the bar and the example prompts open the real Ask
panel (`components/ask/AskPanel.tsx`), which is mounted globally in `main.tsx`
via `AskProvider` + `AskDock`.

Verified end to end on 2026-08-16 against a live Gemini provider
(`AI_PROVIDER=gemini`, `gemini-3.1-flash-lite`): the real SSE route streams a
grounded answer, retrieval returns real sources, `[n]` markers validate against
them, and the answer plus its citations persist. Confirmed in Chromium in both
light and dark — see `pnpm --filter @nevarro/api ai-surfaces-smoke`.

**Still open**, and the rest of this file remains accurate for them: summaries &
briefing, translate, reading assistant, task extraction, the AI agent, and the
mentions tracker.

**Update 2026-09-02 (PR #470) — those cards are gone from the UI.** They are
still unbuilt; they are simply no longer advertised. The space rendered a
"Coming next" grid of five "Soon" capability cards plus a Mentions tracker card
— a roadmap shipped to users as if it were product. One of them was actively
wrong: "Summaries & briefing" advertised a feature that already works
(`GET /issues/:id/summary`, consumed by the reader overlay and `ListenButton`).

The Assistant space is now just the working ask bar. **Track unbuilt
capabilities here, not in the UI** — don't reintroduce a teaser card; ship the
capability instead. The same PR deleted `SpacePlaceholder` ("Wired up in a later
step"), which was unreachable dead code behind an already-exhaustive `SpaceId`
chain.

The mentions-tracker disclaimer (brief #35) went with its card. It is preserved
here so it survives: _"Tracks what your finance newsletters mention.
Informational only — not investment advice."_ Render it verbatim wherever that
feature eventually lands.

One defect found and fixed during that verification: the panel renders the
answer with `whitespace-pre-wrap` and no markdown parser, so a model that
replies in markdown put literal `**` on screen. The Ask system prompt now asks
for plain prose. Any future capability that renders model text into this panel
inherits that constraint.

---

_Original note, retained for the audit trail:_

**Status: Open (shell only)** — the Assistant space shipped on `feat/home-shell`
(PR #227) as a **flagged shell**: `apps/web/src/components/home/AssistantSpace.tsx`.
It shows the _shape_ of the assistant (a disabled ask bar + "Soon"-tagged
capability cards + the required mentions disclaimer) and **invents no results** —
nothing here generates a synthesized answer, summary, task list, translation, or
mention count. Every capability needs an AI backend that does not exist yet.

This note is the checklist for turning the shell into the real thing.

## What's done (UI shell)

- Rail entry + `active === 'assistant'` wired in `HomeShell`.
- Header with a **Coming soon** badge; a **disabled** ask bar (input + Ask button)
  with example prompts and an explicit "The assistant isn't live yet… No answers
  are generated here." caption.
- Capability cards (Ask your library, Summaries & briefing, Translate, Reading
  assistant, Tasks it finds, AI agent) each tagged **Soon**, plus a **Mentions
  tracker** card carrying the verbatim disclaimer _"Informational only — not
  investment advice."_ (brief #35).
- Four glyphs added to the governed `HomeIcons` barrel: `Languages`, `ListChecks`,
  `Bot`, `TrendingUp`.

## What needs to be built to finish it (all `[backend]` — need backend + AI)

Nothing below exists yet; there are **no** hooks or endpoints for any of it.

1. **AI provider plumbing.** Pick + wire a model provider (server-side key, never
   in the client), a prompt/runtime layer, and a retrieval step over the user's
   issues (the issue bodies already live in storage; needs an index/embeddings +
   a retrieval endpoint). Everything else depends on this.
2. **Ask your library (#7).** `POST /assistant/ask` → streamed answer synthesized
   across the user's issues **with citations** (issue ids it drew from). Replace
   the disabled ask bar with a real conversation; render source chips that open
   the reader overlay. Do **not** answer without grounded sources.
3. **Summaries & briefing (#6/#8).** 2-min / 5-min / deep-dive summary of a window
   of issues; a single "morning briefing". Endpoint(s) + the segmented control.
4. **Translate (#9).** Translate a rendered issue body into a target language;
   surface inside the reader overlay, not just here.
5. **Reading assistant (#10).** Key takeaways / notes / flashcards / action items
   for a single issue — invoked from the reader, results attached to the issue.
6. **Task extraction (#29).** Detect deadlines/to-dos in issues → structured tasks
   → "Add to calendar" (needs the calendar integration #28, itself `[backend]`).
7. **AI agent (#34).** Standing natural-language instructions that run on the
   inbox (e.g. "cancel newsletters I haven't opened in 90 days" — which must route
   through the **existing** unsubscribe cascade, with confirmation, not a new
   destructive path). Needs a rules/agent model + a run history.
8. **Mentions tracker (#35).** Extract entity mentions from finance newsletters →
   counts over time. **Keep the "informational only — not investment advice"
   disclaimer verbatim** wherever it renders.

## When wiring it up

- Stream responses; show a real loading state (reuse `LoadingState`/`Spinner`).
- Ground every answer in the user's own issues and cite them — no ungrounded
  generation.
- Gate the whole space behind a feature flag until the backend is live so the
  shell keeps showing "coming soon" in environments without a provider key.
- Re-run the authed CORS-bypass verification (see
  `feedback_verify_authed_surface_cors_bypass` memory) once real answers render.
