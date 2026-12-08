# Ask's Discover mode — catalog results, and what's still open

**Status: Open** — shipped in PRs #527–#530 (stacked). The mode now searches the real
catalog and answers with subscribable newsletter cards. These are the loose ends.

## What shipped

- `services/ask/catalog.ts` — server-to-server catalog search over `SEARCH_SERVICE_URL`,
  minting a short-lived session for the asking reader exactly as `provider-signup.ts` does.
  Best-effort: every failure resolves to `null` and the edition index takes over.
- `services/ask/topic.ts` — pure lexical topic extraction ("find me cooking newsletters" →
  "cooking").
- `retrieveDiscover` prefers the catalog, falls back to the edition index, then Postgres.
- `CitationNewsletter` on the wire; `DiscoverCard` and `useDiscoverSubscribe` lifted out of
  `NewsletterDiscover` and reused by the Ask panel.

## Not done / open

- **The model does not choose or rank anything.** It writes the sentence; the catalog supplies
  the list and its order. That is deliberate — it is what stops it inventing a publication —
  but it also means the assistant cannot yet say _why_ one of them fits the question. A
  per-result "because…" line would need the model to see the results and write about them,
  which is a second call, not a prompt tweak.
- **Ranking is the catalog's, not "the best".** Reader counts and paid/free are _displayed_ so
  the reader can judge. Re-sorting by `subscribers` would bury exactly the niche newsletter
  someone asking for cooking newsletters wants. If "best" should mean something sharper, that
  is a product decision to make explicitly rather than a sort order to change quietly.
- **Topic extraction is a word list, and it is not uniformly better.** Measured against the
  ranking introduced in #526:
  - `recommend newsletters about climate` sent **raw** returns Heatmap, _Bits about Money_,
    Canary Media, Volts, _Golang Weekly_, _SRE Weekly_ — the lead-in words match "Weekly".
    Extracted (`climate`) returns exactly Heatmap, Canary Media, Volts.
  - `show me the best tech newsletters` sent **raw** was _better_ — it surfaced The Information
    and Big Technology, where `tech` returned more literal name-matches.
    Precision won the argument, but the tech case is real. If this matters, the honest next step
    is to send both and compare, not to keep growing the word list.
- ~~No `/dev` fixture route~~ **Closed.** `/dev/ask-fixtures` renders the real `AskCitations`
  from seeded citations at the dock's `max-w-md`, with no API, catalog or AI credential —
  one card per state (free, paid, already-subscribed, web hit).
- ~~The paid portal in the narrow Ask dock is untested at width~~ **Closed.** Checked on that
  route: no card clips at dock width, and Subscribe on a paid card opens
  `PaidNewsletterPortal` with both plans. The web-source card correctly shows _no_ readership
  rather than "0 readers", which is what the omit-rather-than-send-empty rule was for.

### Checked and closed: there is no duplicate subscribe path

An earlier revision of this file claimed #534 ("People & publications: a rail you can subscribe
from") had wired its own subscribe in `EntityResults.tsx`, bypassing `useDiscoverSubscribe`.
**That was wrong, and the method that produced it was wrong too**: it came from
`git grep -l useDiscoverSubscribe` not listing the file, and absence-from-a-grep was read as
"rolled its own". `EntityResults` takes `onSubscribe` and `pendingId` as _props_ — its own
docstring says "Subscribe is **not reimplemented here**" — and `NewsletterDiscover` passes them
straight down from `useDiscoverSubscribe`. One owner, as intended.

The audit did find the three other `useSubscribe()` callers, and none should be folded in:

| Caller                  | Payload        | Verdict                                                                                                                                                                                                                                                                                          |
| ----------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DiscoverSpace`         | `{ senderId }` | **Different operation.** A recommendation for a sender the reader already receives — no catalog id, no plans, so no price portal is possible. Its optimistic-flip-then-celebrate is deliberate and _does_ roll back with an error toast, unlike the failure `subscribeTo`'s comment warns about. |
| `OnboardingSuggestions` | catalog shape  | Same shape and the same celebrate-only-on-success rule, but see the gap below.                                                                                                                                                                                                                   |
| `Signup`                | catalog shape  | Deferred `pendingSubscribe` handed off after registration; same gap.                                                                                                                                                                                                                             |

### The real gap this audit found

**Onboarding and signup cannot open the price portal, because their data has no plans.**
`OnboardingSuggestions` and `Signup` send the catalog shape but carry no `paid`/`plans` on the
suggestion, so a paid newsletter subscribes directly instead of opening `PaidNewsletterPortal`
— and no `paid: true` reaches the server, so the source row a paid gate later reads is never
marked. That is the failure `EntityResults`' docstring describes: sending the worker at a
paywall form.

Not theoretical, but rare: the three curated `POPULAR_STARTERS` (Morning Brew, Platformer,
TLDR) are all free in the catalog, so it needs a _live_ recommendation that happens to be paid
(Stratechery is `paid: true` there).

**Deliberately not fixed here.** It is not a refactor — it needs `paid`/`plans` threaded onto
the suggestion payload before the branch can exist at all, and first-run has a documented
two-way completion contract that is the wrong thing to disturb for a rare case. It is a product
call about whether onboarding should be paywall-aware.

## Found by real-data verification (fixed)

**Subscribing worked but the button didn't change.** `POST /subscriptions/subscribe` fired and
the row landed in Postgres, while the card went on saying "Subscribe" — a working action that
looks inert, the same failure the comment on `subscribeTo` already records. A citation is a
snapshot persisted with the message, so its `subscribed` can never change; live state from
`useCatalogSubscriptions` now overlays it.

Fixtures could not have caught this: the citation payload is generated server-side from a live
catalog call, and the staleness only appears once a real subscribe mutates real state
underneath a rendered answer.

## Worth knowing

- `AI_PROVIDER=fake` returns a canned answer containing `[1]` regardless of how many sources
  were retrieved, so with the catalog down you see `[1]` above an empty list. That is the fake
  provider, not the citation validator — a real model gets an empty-sources branch that
  refuses. Do not read it as a defect when testing locally.
- The local seed catalog is 237 newsletters. "cooking" matches only **Heated**, because it is
  the only description containing the word; "food" matches Heated, Vittles and Snaxshot.
  Production has a far larger catalog plus the live web leg, so local result counts are not a
  guide to real coverage.
