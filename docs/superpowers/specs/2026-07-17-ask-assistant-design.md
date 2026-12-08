# Ask — a grounded, cited newsletter assistant — Design

**Status: Draft for review** · 2026-07-17 · branch `feat/ask-assistant`

A context-aware chat assistant that answers questions **strictly grounded in the user's
newsletters** and **always cites its sources**. One surface, three modes: ask about the
issue you're reading, ask across your whole library, or ask the public catalog to find
something new. Answers stream in; every claim links back to the issue it came from; if the
answer isn't in your newsletters, it says so instead of inventing.

This is a **multi-commit campaign**. This spec is the whole destination; the Phasing
section breaks it into shippable commits.

## Honest scope (read this first)

1. **The AI API key arrives _after_ the build.** The entire feature is built to work
   without a live `ANTHROPIC_API_KEY`, following the existing `ai-voice.ts` pattern:
   generation is gated and returns **503** (or a calm degraded state) until the key is
   set. Retrieval, conversation persistence, the UI, streaming plumbing, and every test
   run green with **no key present**. The moment the key lands, the same flow starts
   generating — nothing else changes.

2. **Pre-key the feature is still real, not a stub.** With no key, Ask runs retrieval and
   returns the **ranked source issues** as a "here's what I found" preview, with a note
   that answering is warming up. It is demoable and useful before the key.

3. **"Grounded" is enforced, not requested.** The model only ever sees retrieved context;
   the prompt forbids outside knowledge and requires citations. Retrieval that finds
   nothing yields an explicit "not in your newsletters" answer — the model is never asked
   to fill the gap.

## What exists already (and what we reuse)

- **`apps/api/src/services/ai-voice.ts`** — the pattern to mirror. Anthropic Messages API
  via an **injectable `fetchImpl`**, pure/unit-tested prompt builders, config-gated with a
  503 until `ANTHROPIC_API_KEY`/`ANTHROPIC_MODEL` are set.
- **`services/search` (Python · FastAPI, `:8090`)** — Typesense + semantic embeddings +
  `citations.py`. Owns discovery today (`/discover`, `/search/web`, `/search/autocomplete`)
  and, since #218, an "AI-ready" edition index. This is Ask's retrieval backend.
- **Prisma models** — `NewsletterIssue` (editions), `Subscription` (a user's library),
  `NewsletterSender`, `UserIssueEvent` (read history). No new concepts needed for grounding.
- **Home shell** — `/home` with reading spaces, a ⌘K palette, a reader view, and
  `?space=`/issue deep-linking that citation chips will target.

The one genuine gap: retrieval over a user's **own received issues** (library mode). The
catalog search is public/discovery-oriented; library mode needs a **user-scoped edition
retrieval** path (see Architecture).

## Architecture

```
                          ┌──────────────────────────────────────────────┐
   ┌─────────────┐        │                 apps/api (Node)              │
   │  apps/web   │  POST   │                                              │
   │ Ask panel   │ /ask/*  │  routes/ask.ts                               │
   │ (launcher + │────────▶│    │                                         │
   │  chat +     │  SSE    │    ├─ ask-retrieval.ts ──┐                    │
   │  citations) │◀────────│    │   this-issue: PG chunk-rank             │
   └─────────────┘ stream  │    │   library:   ─────────┐                 │
                           │    │   discover:  reuse /discover            │
                           │    │                       │                 │
                           │    └─ ask-service.ts        │  user-scoped    │
                           │        pure prompt builders │  edition search │
                           │        Anthropic (fetchImpl)│                 │
                           │        SSE streaming        ▼                 │
                           │        gated → 503     ┌──────────────────┐   │
                           │                        │ services/search  │   │
                           │  persistence           │ (Typesense +     │   │
                           │  AskConversation ─┐     │  embeddings)     │   │
                           │  AskMessage       │     └──────────────────┘   │
                           └───────────────────┼──────────────────────────┘
                                               ▼
                                          Postgres (Prisma)
```

**Boundaries (each unit testable in isolation):**

- **`ask-retrieval.ts`** — input: `{ mode, userId, issueId?, query }`; output: ranked
  `RetrievedSource[]` (issueId, subject, sender, snippet, score). No LLM. This-issue mode
  fetches + chunk-ranks the `NewsletterIssue` body in Node. Library mode calls the
  search service's user-scoped endpoint. Discover mode reuses `/discover`. Pure ranking
  logic is unit-tested against seeded issues.
- **`ask-service.ts`** — input: conversation history + `RetrievedSource[]`; output: a
  token stream + a final structured `Citation[]`. Owns the pure prompt builder
  (unit-tested), the Anthropic call via `fetchImpl`, and SSE framing. Gated on the key.
- **`routes/ask.ts`** — auth, rate limit, orchestration (retrieve → generate → persist),
  SSE transport. Thin; logic lives in the two services above.
- **`packages/api-client`** — request/response + streaming event types.
- **`packages/hooks`** — `useAskConversation` (send, stream-consume, history).
- **`apps/web`** — launcher, chat panel, transcript, citation chips, mode toggle.

### Modes

| Mode           | Grounds on                                 | Auto-selected when       | Retrieval                     |
| -------------- | ------------------------------------------ | ------------------------ | ----------------------------- |
| **This issue** | the open `NewsletterIssue`                 | launched from the reader | PG fetch + chunk-rank in Node |
| **My library** | user's subscribed senders' received issues | launched anywhere else   | search-service, user-scoped   |
| **Discover**   | public catalog                             | user toggles to it       | reuse existing `/discover`    |

### Data model (Prisma migration)

```prisma
model AskConversation {
  id          String       @id @default(cuid())
  userId      String
  mode        AskMode      // THIS_ISSUE | LIBRARY | DISCOVER
  boundIssueId String?     // set for THIS_ISSUE
  title       String?      // derived from first question
  createdAt   DateTime     @default(now())
  updatedAt   DateTime     @updatedAt
  messages    AskMessage[]
  user        User         @relation(fields: [userId], references: [id], onDelete: Cascade)
  @@index([userId, updatedAt])
}

model AskMessage {
  id             String          @id @default(cuid())
  conversationId String
  role           AskMessageRole  // USER | ASSISTANT
  content        String          @db.Text
  citations      Json?           // Citation[] on assistant turns
  createdAt      DateTime        @default(now())
  conversation   AskConversation @relation(fields: [conversationId], references: [id], onDelete: Cascade)
  @@index([conversationId, createdAt])
}
```

Shared dev DB is drift-prone: hand-write the `migration.sql` and `migrate deploy` rather
than `migrate dev` (which wants a destructive reset).

### API surface

- `POST /ask/conversations` → `{ mode, issueId? }` → `{ conversationId }`
- `POST /ask/conversations/:id/messages` → `{ content }` → **`text/event-stream`**:
  `token` events, then a `citations` event, then `done`. Persists the user turn on
  receipt and the assistant turn on completion.
- `GET  /ask/conversations` → recent conversations (id, title, mode, updatedAt)
- `GET  /ask/conversations/:id` → full transcript with citations

All routes require auth. A **per-user daily message quota** (config value) guards cost;
premium/`billing` gating is left as a future hook, not built now. When the key is unset,
the messages route streams the retrieval preview + a `warming_up` event instead of tokens.

### Config

```
# ANTHROPIC_API_KEY=sk-ant-...           # shared with ai-voice; Ask is 503 until set
# ANTHROPIC_ASK_MODEL=claude-sonnet-...  # Sonnet-class default (reasoning over content)
# ASK_DAILY_MESSAGE_LIMIT=50             # per-user, per-day cap
```

Model is separate from the haiku used for voice summaries — Ask reasons over long
retrieved context and warrants a stronger default, overridable per deploy.

## UX

- **Launcher**: a persistent, unobtrusive dock/button, present across the app. Opens a
  slide-over **chat panel** (not a full page) so it composes with reading.
- **Context-awareness**: in the reader, the panel opens in **This issue** mode bound to
  the open issue; elsewhere it opens in **My library**. A visible mode toggle (This issue
  · My library · Discover) lets the user switch; Discover is always reachable.
- **Transcript**: multi-turn, streamed tokens, saved history reachable from the launcher.
- **Citations**: each assistant answer renders source chips (`subject · sender`) that
  **deep-link into the reader** via the existing issue route. Chips are keyboard-focusable
  and screen-reader labelled.
- **Empty / not-found**: "I couldn't find that in your newsletters" with a gentle nudge to
  try Discover. Fresh accounts (which always have the welcome sender) still have ≥1 issue,
  so library mode is never truly empty at signup.
- **Pre-key state**: answers are replaced by a "Here's what I found" source list plus a
  calm "answering is warming up" line — no error styling, no broken affordances.
- **a11y + mobile**: panel is focus-trapped, escape-closable, and reflows to a full-height
  sheet on mobile. Meets the app's existing axe/contrast bar. New controls get unique
  accessible names (avoid the `getByRole` strict-mode collisions seen in #232).

## Testing (all runnable before the key)

- **Prompt builders** — pure, unit-tested: grounding instructions present, citations
  required, retrieved context injected, empty-context path yields the refusal instruction.
- **`ask-service`** — Anthropic call + SSE parsing tested with a **fake `fetchImpl`**
  emitting canned streaming chunks; asserts tokens and final citations are surfaced.
- **`ask-retrieval`** — ranking tested against seeded `NewsletterIssue`s per mode;
  this-issue chunk-ranking verified on a long body; library mode uses a stubbed
  search-service client.
- **Routes** — auth required; happy path persists both turns; **503/degraded path
  explicitly tested** with no key; rate-limit returns the expected status past the cap.
- **Web** — hook consumes a fake SSE stream; citation chips render and link; mode toggle
  switches context. Visual baseline for the panel (generated on this worktree's port, per
  the fixture-route convention).
- CI's full gate stays green with **no `ANTHROPIC_API_KEY`** in the environment.

## Phasing (shippable commits)

1. **Data model** — `AskConversation` / `AskMessage` models + hand-written migration + `prisma generate`.
2. **Retrieval** — `ask-retrieval.ts` (three modes) + the one **user-scoped edition
   endpoint** in `services/search` + tests.
3. **Ask service** — `ask-service.ts`: pure prompt builders, Anthropic call via
   `fetchImpl`, SSE streaming, key-gating, unit tests with fakes.
4. **API routes** — `routes/ask.ts`: create / message (SSE) / list / get, auth, rate
   limit, degraded path + tests.
5. **Client + hooks** — `api-client` types, `useAskConversation` streaming hook.
6. **Web UI** — launcher, chat panel, transcript, citation chips, mode toggle.
7. **Context wiring** — reader "Ask about this issue" entry + citation deep-links.
8. **Pre-key degraded/preview state** + a settings surface.
9. **Polish** — a11y, mobile parity, empty states, visual baselines.

## Decisions (defaults; each was offered for veto and stands)

- Save conversation history in Postgres (not ephemeral).
- Pre-key behaviour: retrieval-only preview, not a hard error.
- Model: Sonnet-class default, configurable, separate from the voice summariser.
- Rate limiting: a simple per-user daily cap now; premium/`billing` gating deferred.

## Non-goals (this campaign)

- No billing/premium gating of Ask (config rate-limit only).
- No cross-user or org-shared conversations.
- No agentic tool-use beyond retrieval (no sending email, subscribing, etc. from chat).
- No voice/TTS in Ask (that lives in `ai-voice`).
