# Ask: blending the library with outside news — loose ends

**Status: Open (built, verified against live feeds and a live model, OFF in every
environment until `ASK_NEWS_ENABLED=true`)**

Built on `feat/ask-news-grounding`. A `library` question that names a period —
"what is going on with AI in the past week" — now answers from the reader's own
editions **and** a small set of public news RSS feeds, each citation labelled by
origin.

## What's done

- **`services/ask/window.ts`** — pure lexical time-window parser, closed phrase
  set, injected clock. Conservative in one direction only: unrecognised → `null`
  → retrieval behaves exactly as before. 25 tests, mutation-checked in three
  directions (always-null, always-a-window, ms-instead-of-seconds all fail the
  suite).
- **`services/ask/news.ts` + `news-registry.ts`** — the outside leg. RSS/Atom
  over the existing `utils/net-guard.js` `fetchPublicUrl` and `parseFeed`,
  ranked by the same `rankPassages` the edition path uses. Best-effort in the
  `catalog.ts` sense: every failure resolves to `[]`.
- **Recency filter** on both retrieval paths — Typesense `filter_by` and the
  Postgres fallback `where`.
- **Prompt** — origin labels in `buildSourcesBlock`, lead-with-the-library
  ordering, an explicit "say when your newsletters didn't cover it" rule, the
  period fed in, and a raised budget (`ASK_BRIEFING_MAX_TOKENS = 1600`) for a
  windowed turn.
- **`AskCitations`** groups by origin, numbering from the original array
  position so `[n]` keeps pointing at the right source.
- **Config** — `ASK_NEWS_ENABLED` (off), `ASK_NEWS_FEEDS`, `ASK_NEWS_TIMEOUT_MS`,
  `ASK_NEWS_MAX_FEEDS`, `ASK_NEWS_MAX_ITEMS`, documented in `.env.example`.
- **61 new tests** across `ask-window`, `ask-news`, `ask-blend`.

## Verified live (2026-09-19)

Both checks that no unit test can make were run:

1. **The feed registry against the real feeds.** 5 of 7 reachable and returning
   in-window items in 240–420ms (BBC News 1, Ars Technica 6, The Verge 4, MIT
   Technology Review 6). NPR fetched fine (10/10 items dated) but carried no AI
   stories that day — correct behaviour, not a failure. BBC Science and BBC
   Business were never fetched because `selectFeeds` correctly excluded them for
   an AI question.
2. **The full prompt → live Gemini → answer path** (`AI_PROVIDER=gemini`,
   `gemini-3.1-flash-lite`) over one stand-in edition plus four real news items.
   The answer led with the edition `[1]`, added the web sources `[2][3][4]`, and
   closed with "Your newsletters did not cover these specific developments…" —
   the gap rule working. No markdown asterisks, all citation markers in range.

**One defect was found by that first run and fixed:** live feeds emit numeric
HTML entities (`doesn&#8217;t`), which `parseFeed`'s `decodeXmlText` does not
cover — it handles a fixed _named_ set. The raw entity reached both the citation
chip and the prompt. `decodeEntities` in `news.ts` now handles numeric and hex
forms, applied to the title separately because the title never passes through
`stripHtml`. Pinned by a test carrying the real Verge headline.

## What's NOT done

- **Never enabled anywhere.** `ASK_NEWS_ENABLED` is false in dev and prod. It is
  invisible to users until someone sets it. Nothing else blocks it.
- **The model does not name the period in its answer.** The prompt rule is
  there ("Frame the answer as covering the past week") and the live answer
  ignored it while following every other rule. Deliberately **not** tuned on a
  single sample — judge it over several questions before touching the wording,
  and resist over-instructing: the answer that came back was good.
- **The feed list is a starter set, not an editorial decision anyone signed
  off.** Seven feeds, mainstream, general. It is the surface the assistant will
  quote to a reader as "the news", so it deserves a deliberate review before the
  flag goes on in prod. `ASK_NEWS_FEEDS` overrides it without a deploy.
- **No per-turn cost/latency measurement under load.** One question fetches up
  to `ASK_NEWS_MAX_FEEDS` feeds concurrently, in front of the first token. The
  legs run in parallel with the DB query, and each feed has its own timeout, but
  nobody has measured p95 with the flag on.
- **No caching.** Two readers asking about AI in the same minute fetch the same
  feeds twice. Fine at current scale; an in-process TTL cache keyed on feed URL
  is the obvious first move if it isn't.
- **`this_issue` and `discover` are untouched.** The window is parsed for any
  content turn but only `library` consumes it; a windowed Discover question still
  searches the catalog unfiltered.
- **Turning the flag on in prod needs a copy change, and the client cannot make
  it conditional yet.** `AskPanel`'s `library` empty-state reads _"Ask across
  everything you subscribe to"_ and `AskDock`/`AskPanel` label the input _"Ask
  your newsletters"_. All three are **accurate today** because the feature ships
  off — and all three become incomplete the moment it is on. They were left
  alone deliberately rather than pre-emptively reworded, because the web app has
  no way to know whether the server enabled the news leg: `ASK_NEWS_ENABLED` is
  server-side only and nothing surfaces it. Doing this properly means exposing a
  capability flag (on `/auth/me`, beside the other server-side gates) and
  branching the copy on it. **Do that in the same change that flips the flag**,
  or the panel will describe a narrower assistant than the one answering.
- **No mobile or extension surface.** Web only — `AskCitations` is the only
  component that learned about `kind: 'web'`.
- **No visual baseline** for the grouped citation list, and it has not been
  eyeballed in light and dark. `apps/web/e2e-visual/` has no Ask spec at all.
- **Robots.txt is not consulted.** The crawler in `services/search` has a polite
  fetcher that honours it; this leg does not, on the reasoning that an RSS feed
  is published to be fetched. Worth revisiting if the feed list ever grows
  beyond first-party news feeds.

## Safe resume

```bash
git worktree add .claude/worktrees/ask-news feat/ask-news-grounding   # or reuse
pnpm install --prefer-offline
pnpm --filter @nevarro/api exec vitest run tests/ask-window.test.ts tests/ask-news.test.ts tests/ask-blend.test.ts

# With the flag on, the honest first check is answer QUALITY, not plumbing:
ASK_NEWS_ENABLED=true pnpm dev:api    # then ask, in library mode:
#   "what is going on with AI in the past week"
```

Note `apps/api/.env` carries no `TYPESENSE_*`, so locally the Postgres fallback
is the path that runs. The Typesense `filter_by` leg is covered only by the
injected-searcher assertions in `ask-blend.test.ts` — a hand-check of the app
proves nothing about it.
