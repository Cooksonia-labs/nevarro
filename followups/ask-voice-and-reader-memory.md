# Ask: voice, small talk, and reader memory

**Status: Open 2026-09-05** — branch `feat/ask-turn-classifier`, 7 commits, not yet merged.
Everything below is implemented and gated; the open items are tuning, coverage, and one
pre-existing failure that is not mine.

## The report

> "if you say hello it will respond with good morning … do not revert to automatic
> newsletters … give it some personality and have it learn the user"

## What it actually was

Two bugs wearing one coat, plus a genuine absence.

**Nothing was hardcoded.** There is no canned greeting anywhere in the assistant —
`greetingFor()` in `home-format.ts` is the Home page `<h1>` and has nothing to do with Ask.

1. **The greeting was invented.** `buildAskSystemPrompt` had no instruction covering a turn
   that is not a question, and nothing had ever told the model the hour. So it supplied one.
2. **The newsletter talk was the retrieved sources.** A greeting still ran retrieval, and
   whatever came back became binding grounding under "answer ONLY from the numbered Sources".
   On a new account the only content is the seeded welcome issue
   (`onboarding-service.ts:41-55`, _"Add newsletters in a tap … no forwarding rules, no
   filters"_) — that is the "automatic newsletters" in the report, verbatim.
3. **Ask knew nothing about its reader.** Name, timezone, interests, subscriptions all
   existed in the database and none of it was wired to the prompt.

### The correction that set the sequencing

`tokenize` (`ask/chunk.ts:115-121`) drops tokens ≤1 char and 48 stop words.

| input                        | tokenize             | old behaviour               |
| ---------------------------- | -------------------- | --------------------------- |
| `hello` / `hi`               | `['hello']`/`['hi']` | **survives** — searched for |
| `how are you`/`what is this` | `[]`                 | collapsed → **6 newest**    |

So the empty-term guard does **not** fix "hello". It is a second, real bug underneath. The
turn classifier is what fixes the reported one. Both shipped.

## What landed

| Commit     | What                                                                              |
| ---------- | --------------------------------------------------------------------------------- |
| `f12f6fe5` | `ask/turn.ts` — pure `classifyTurn`, closed sets, no prefix matching, length bail |
| `61da6ba4` | Prompt rewrite (voice + social variant), route skips retrieval on small talk      |
| `d854dafc` | Panel stops claiming a find / a read when neither happened                        |
| `86e10329` | Empty-term retrieval returns `[]`; `keywordOr` narrowed so it cannot collapse     |
| `7ebc0c94` | `ask/profile.ts` — deterministic reader profile, cached, privacy-selected         |
| `7db8c453` | `AskMemory` model + distillation + `/ask/memories` routes                         |
| `0840f8aa` | Settings UI for reading and deleting memories                                     |
| `4cf99979` | Don't greet a sign-off (found live, not by tests)                                 |

## Live verification (real Gemini, `gemini-3.1-flash-lite`)

Unit tests pin prompt text; only a real model shows what it does with it.

| turn                              | before                        | after                                                           |
| --------------------------------- | ----------------------------- | --------------------------------------------------------------- |
| `hello`                           | "Good morning" + welcome copy | "Hello, Priya. I can help you organize your finance and tech …" |
| `thanks`                          | —                             | "You are welcome."                                              |
| `what can you do`                 | —                             | one-sentence self-description                                   |
| `what are the keyboard shortcuts` | —                             | correctly cited `[1]` — **contract did not regress**            |

The `thanks` case initially answered _"Hello Priya. You are welcome."_ — the model applied
both an unconditional greet rule and the sign-off rule. Fixed in `4cf99979`; every
prompt-content test passed either way, so **this was only visible live**.

## Open

- **Tuning is unvalidated.** Distillation fires on user-turns 2/5/10/20 with a 30-minute
  per-user cooldown, memories cap at 40, prompt replay at 12, staleness at 180 days. All
  picked, none measured — there is no usage data yet. Worst case ~48 extra model calls per
  user per day; realistically 2-4.
- **`topSenders` uses `Subscription.lastIssueAt`, not taste affinity.** Deliberate: the
  affinity path (`taste/affinity.ts`) needs a 500-row `UserIssueEvent` scan for one line of
  prompt text. Swapping it in is a one-function change behind the same interface.
- **`AskMemoriesRows` is not in the authed axe suite.** New settings UI; `test:a11y:authed`
  should cover it.
- **No mobile surface.** `apps/mobile` has never referenced Ask; memories are no different.
- **Memory is never surfaced as provenance.** A reader sees the fact but not the turn it came
  from. `sourceConversationId` is stored and unused.
- **A conversation the reader deletes keeps its memories** — deliberate (`sourceConversationId`
  is a plain id, not an FK) because clearing chat history and forgetting facts are different
  intents. Worth confirming that reads the way we want once chat history ships; note
  `feat/ask-chat-history` is a live parallel branch touching the same file.

## Two traps worth remembering

- **`prisma migrate diff` wanted to drop two pgvector HNSW indexes.**
  `newsletter_senders_embedding_hnsw_cosine_idx` and
  `user_interaction_vectors_vector_hnsw_cosine_idx` are created by raw SQL in earlier
  migrations, so the datamodel cannot see them and the diff proposes removing them — which
  would turn every CF similarity lookup into a sequential scan. `20260905220000_ask_memory`
  is hand-written for that reason. **Never commit a generated migration on this schema
  without reading it.**
- **A retrieval-skip test can pass for the wrong reason.** The first version seeded an issue
  about inflation and asserted zero citations for "hello". `tokenize('hello')` is `['hello']`,
  which never matched that issue, so the assertion held with the skip reverted. Confirmed by
  mutation. The seeded subject now contains the greeting.

## Not mine

`tests/clips.test.ts` has 2 failures (`POST /clips/by-url`, 400 vs expected 404/200).
**Pre-existing** — reproduced with only the inert classifier commit applied. Network-dependent
(`example.com` fetch), unrelated to Ask.
