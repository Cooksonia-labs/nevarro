# Discovery search: query understanding

**Status: Open 2026-09-07** — the learning loop is live and **verified end to end
in production**. What remains is the corpus half, plus one credential chore.

Shipped and proven since this file was written:

|                                                  |                                                                                                                                                              |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Universal matcher + tiered weights               | `matching.py`; `AUTHOR > BM25 > AUTHOR_PREFIX > EXPANSION > PREFIX` asserted                                                                                 |
| Query interpreter (Gemini, stdlib HTTP)          | #536 — off the request path, fails inert                                                                                                                     |
| Weakness judged **before** the live blend        | #539 — `blend()` scores positionally, so a query the catalog cannot answer still returned a full page at ~0.450 and the trigger read that as "answered well" |
| Learning funnel on `/health`                     | #541 — five counters; one flat number had four meanings                                                                                                      |
| Learned entries persisted to Postgres            | #542 — `search_query_lexicon`, self-migrating                                                                                                                |
| Logging configured at all                        | #544 — see below; this service had **none**                                                                                                                  |
| `lexicon_store` / `lexicon_learned` on `/health` | #544                                                                                                                                                         |
| `AI_PROVIDER` read platform-wide                 | #544                                                                                                                                                         |

**Verified on production, by hand.** One search of `birkenstocks` turned eight
uncategorized web results scoring 0.450–0.446 (`Cassandra Unchained`,
`Popbitch`) into `Magasin` 0.668, `The Business of Fashion` 0.546, `Stylé`,
`Another Fashion Newsletter`. A second search returned the improved results with
**zero** additional model calls — `queries_evaluated` advanced while
`interpreter_called` stayed flat. Every query is asked about at most once, ever.

### Two things worth not re-learning

**The learning path is on `/discover` only, never `/discover/public`.** The
anonymous route takes no session, so a model call behind it lets an
unauthenticated request spend money. A first attempt to verify the loop used the
public endpoint and saw nothing happen; `queries_evaluated: 0` named the reason
immediately, which is exactly what the counters are for.

**This service had no logging configuration.** `basicConfig` was called only in
`app/crawl/run.py`, a CLI entrypoint — so in production every `logger.info` was
discarded and warnings arrived via `logging.lastResort` with no timestamp, level
or logger name. That is the mechanism behind three separate "armed but learning
nothing" episodes being indistinguishable from outside: the lines that would
have said which case it was were never emitted. Fixed in #544.

### Still open

- **The corpus half** (§Slice 4 below) — ~330 of 659 rows are `uncategorized`,
  and a category hint cannot boost a row that has no category. This is now the
  largest remaining constraint on result quality.
- **One credential, referenced, not three copies** —
  [`shared-gemini-credential.md`](shared-gemini-credential.md). Blocked on a
  Railway dashboard step; the CLI has no project/shared variable scope.
- Typesense hardening (§Slice 4) — `num_typos` is defaulted to 2 in two of three
  modules and `author` earns full weight on a prefix hit. Low priority while
  Typesense is not deployed, but the defaults are landmines.

## The report

> "if i type in `maga` it does not just fill `maga` with other random words. give
> the search common sense: you type `jordans`, it knows its shoes and gives you
> clothing newsletters or shoes newsletters."

Reproduced against the live service (`search.nevarroapp.com`, `catalog_size: 577`,
`search_backend: bm25` — Typesense is **not** deployed, so `NewsletterSearchIndex`
is the executing path):

```
'maga'     -> Create! Magazine, Craftsmanship, Magasin, Quanta Magazine, Dezeen
'jordans'  -> GamesTX, Aaron's Substack, LJ Harry, Winston Jones, Genius of Loathe
'sneakers' -> 5 Things You Should Buy, Blackbird Spyplane, Beyond Barefoot
'trump'    -> Hope for America…, The Rational Report, The Good in Us by Mary L. Trump
```

## Two causes, and why one of them is not fixable by tuning

**1. Prefix expansion.** `_expand_terms` expanded _every_ term ≥2 chars into every
vocabulary token sharing that prefix and handed the flat list to
`BM25Okapi.get_scores`, which **sums** per-term scores with no weighting. `maga`
became `["maga", "magasin", "magazine"]` and a word nobody typed scored exactly as
hard as the one they did. Fixed in Slice 1.

**2. The embedder cannot supply world knowledge.** Measured cosines against the real
seed catalog, with `SEMANTIC_FLOOR = 0.40`:

| query      | best genuinely-relevant match     | cosine        |
| ---------- | --------------------------------- | ------------- |
| `jordans`  | The Business of Fashion           | 0.091         |
| `sneakers` | The Business of Fashion           | 0.255         |
| `trump`    | Letters from an American / Tangle | 0.230 / 0.227 |
| `maga`     | **Magasin — the WRONG answer**    | **0.547**     |

Right answers sit at 0.09–0.26 and the wrong answer at 0.547, so **no threshold
separates them**. `potion-base-8M` is a static bag-of-embeddings model measuring
string-shaped similarity. Do not "fix" this by retuning `SEMANTIC_FLOOR` or by
lowering it to catch `trump`; it admits `maga → Semafor` (0.284) first.

## What shipped (Slice 1)

Query rewriting **above** the index (`app/rewrite.py`), so both backends share one
implementation. A hand-seeded lexicon (`data/query_lexicon.json`, 24 entries) maps a
query the corpus has no words for onto words it does use, plus a category hint.

- Three separately-normalised BM25 legs — literal `0.60`, expansion `0.24`, prefix
  `0.15` — so `AUTHOR > BM25 > EXPANSION > PREFIX` holds arithmetically. That
  inequality _is_ the contract "expansion re-ranks, never buries", and it has its own
  test.
- The embedder now sees the **expanded** text. This is the line that matters most.
- Category hints are applied after the coverage multiplier, to already-qualifying rows
  only: they reorder, never admit. On Typesense they are an `_eval` sort tier, never
  `filter_by`.

After: `maga` and `trump` return politics; `jordans` and `sneakers` return fashion;
`jordan` still leads with ChinaTalk (Jordan Schneider).

### Two traps worth keeping

- **`extract_region` eats "america".** `extract_region(tokenize("make america great
again"))` returns `("United States", ["make","great","again"])` — it would silently
  filter every result to the US shelf. The lexicon must match **before** region
  extraction. Pinned by `test_make_america_great_again_is_not_region_filtered`.
- **A resolved multi-token phrase must drop its literal tokens.** Left in, "make",
  "great" and "again" match on sheer commonness, and the literal leg outweighs
  expansion 0.60 to 0.24 — the first build of this returned _Refactoring_ and
  _Lenny's Newsletter_ at the top. Single-token keys keep their literal term.

### Slice 2 — the query interpreter (shipped, needs one env var to arm)

24 hand-written entries fix 24 queries. `app/interpret.py` closes the tail: on a
query the lexicon does not resolve **and** that came back weak, ask a model what it
means and write the answer into the lexicon, so the next searcher gets the fixed
behaviour. `config.anthropic_api_key` — previously declared and unused — is now what
consumes it.

Three properties make it affordable, and each has its own test:

- **Never on the request path.** A `BackgroundTasks` callback scheduled after the
  response is serialized. Searcher latency is unchanged whether this is on, off,
  slow, or broken.
- **The call rate decays toward zero.** A query is interpreted only when
  `rewrite_query(q).matched_keys` is empty, and **both** outcomes — a real answer or
  a `negative_entry` — fill that in permanently. Every query is asked about at most
  once, ever.
- **Failure is inert.** Every path returns `None` rather than raising.

Never on `/discover/public` — it takes no session, so a model call behind it would
let an unauthenticated request spend money. Asserted on the handler's source so it
cannot be wired in later by accident.

**To arm it:** set `QUERY_AI_ENABLED=true` on the Railway **search** service (the key
is already there). Both are required — a key alone must not start a service calling
out. Confirm with `curl .../health` → `"query_ai": true`; that field exists precisely
because Railway env vars are per-service, so a key on `api` says nothing about
`search`.

API details verified against the SDK, not recalled:

- **`claude-opus-5`**, configurable via `query_ai_model`. A learned entry persists
  and shapes every later search, so a weak answer is a durable regression rather than
  one bad response — and trading down is an operator's cost decision.
- **`temperature`/`top_p`/`top_k` are rejected** on this family (400), and **thinking
  is on by default** sharing the `max_tokens` budget — hence `max_tokens=2048` with
  `effort: "low"` for a ~60-token answer. `parsed_output` is a **property** that can
  be `None`. `stop_reason == "refusal"` is checked before reading `content`; a
  refusal takes the existing degrade-to-`None` path, so server-side `fallbacks` add
  nothing here.

**Known gap:** learned entries live in memory only until Slice 3 lands, and Railway
rebuilds this service on every commit (its `watchPatterns` are still `[]`), so a
redeploy currently forgets what production taught itself. That makes Slice 3 more
valuable than its position in this list suggests.

## Not done

### Slice 3 — persistence

`search_query_lexicon` table so learned entries survive a redeploy.

> The plan for this slice also carried a fix for `PostgresSearchAnalyticsStore`
> calling `self._conn.cursor()` on a `ResilientConnection` that only has `run(fn)`.
> **Already fixed on `main`** — along with `entity_store.py` and a `mypy` CI gate
> whose config records the same reasoning. Verified before re-doing it; nothing to do.

### Slice 4 — the corpus half (the biggest remaining gap)

Roughly 330 of 577 live rows are `uncategorized`, because `crawl/enrich.py::classify()`
is first-match-wins over a 32-entry keyword map. **A category hint cannot boost a row
that has no category**, so the seed catalog understates how much of production this
fixes. Ordered, cheapest first:

- **4a** `classify()` → best-match scoring instead of first-match-wins (today
  `("news", …)` beats `("fashion", …)` on any page mentioning "news" once, purely
  because it is declared earlier), classify over `name + description + domain-label`,
  and widen thin categories — `fashion` is only `("fashion","style","streetwear","apparel")`.
- **4b** `derive_keywords()` — the lexicon run backwards, so a sneaker newsletter earns
  the keyword `jordans` and the query hits the `keywords` field directly.
  `Newsletter.keywords` exists, is already in `search_text`, and only 13 of 245 seed
  rows populate it.
- **4c** LLM classification for the remainder. **Env vars go on the Railway _crawl_
  service** (`railway.crawl.json`), not `search` — easy to miss.

Also unbumped and belonging with 4a/4b: `_QUERY_BY_WEIGHTS` in `typesense_index.py`
(`6,6,4,3,2,1`) should raise `keywords`/`category` once the backfill fills them.

## The seed-vs-live gap bit, twice — and the second fix is the real one

The "verified on the seed, not the live catalog" gap recorded below was not
theoretical. After the first deploy, `maga` **still** led with _Create! Magazine_ and
_Craftsmanship_, above the politics newsletters.

**`_author_match` carried its own prefix matcher**, twenty lines below the one fixed in
#526: `"magazine".startswith("maga")`, and those two rows' authors are literally
"Create! Magazine" and "Craftsmanship Magazine". `AUTHOR_WEIGHT` (0.80) is the largest
single weight in the ranker, so one prefix guess outscored every correct result. The
seed catalog has no row whose _author_ ends in a word a short query prefixes, so all 24
golden cases passed while production stayed broken.

**#531 narrowed it; #532 priced it.** The narrowing guard only helped the 24 terms
someone had typed into a JSON file — `magaz`, `crafts`, `sneak` and every other term
still behaved the old way. The universal fix is that **a guess is worth strictly less
than a confirmation**:

- `app/matching.py` owns term matching. `classify_match` returns a `MatchKind`, not a
  bool, so a caller _cannot forget_ that a prefix hit is weaker — it has to choose a
  weight per kind.
- Exact author token `0.80`; half-typed author `AUTHOR_PREFIX_WEIGHT 0.25`; a stem
  overlap contributes `PREFIX_COVERAGE 0.5` of a term rather than a whole one.
- Measured with **no lexicon at all**, query `craft`: _Craftsmanship_ (author prefix)
  fell `0.800 → 0.250` and _Craft Beer Weekly_ (exact) now leads at `0.600`.

`grep -rn startswith app/` had found **seven** implementations. `entity_index._expand`
was the original bug verbatim — on `/search`, which renders **above** the newsletter
list in the Discover panel, with no query rewriting at all. `main.py` was also calling
`classify_intent(q)` and dropping the `_lexicon` that was in scope, so the topic hook
added in #526 was dead code in production.

`tests/test_no_second_matcher.py` now walks the **AST** of every app module (so
docstrings describing the rule can't satisfy or trip it) and fails on any `startswith`
outside a reasoned allow-list. It caught a surviving copy in `_term_coverage` on its
first run.

### Known gaps

- **Test the class, not the instance.** `tests/test_matching_invariants.py` generates
  cases _from the catalog_ — every author token becomes a case asserting a prefix of it
  cannot outrank an exact content match. Differential: **42 failed** against the
  pre-fix code, 97 pass after. Ten hand-picked golden queries could not have caught
  this; a sweep over the data does.
- **Verified on the 245-row seed, not the 577-row live catalog.** The crawled rows are
  DB-backed and unavailable locally — this is the gap that bit. The two live rows that
  exhibited it are now permanent fixtures. Confirm after deploy:
  `curl 'https://search.nevarroapp.com/discover/public?q=maga&limit=5'`, and check
  `/health` reports `lexicon_size: 24`.
- **The BM25 catalog is built once at import** (`main.py`) and never rebuilt, so a
  nightly crawl backfill does not reach the live index until a restart. Fix is a
  `_catalog_refresh_loop` in `_lifespan` modelled on `_logo_sweep_loop`.
- **The Typesense path cannot reproduce the leg weighting** — Typesense has no
  per-term weighting inside one query, so literal-beats-expansion is "usually" there
  rather than arithmetic. Fix when it is deployed: a two-query `multi_search`.
- **`ozempic` surfaces health-misinformation newsletters** (_The Vigilant Fox_,
  _Died Suddenly's Substack_, _World Council for Health_) on the live catalog. That is
  a corpus-trust question, not a relevance one, and is untouched here.

## Verification

`services/search`: `mypy` + `pytest -q` → **452 passed, 1 skipped**.

The golden harness (`tests/golden_queries.py`, `tests/test_golden_queries.py`) is
differential and asserts its own teeth on every run:

- `test_harness_bites_the_old_behaviour` fails if a "broken today" query is not
  actually broken without the lexicon — so a vacuous fixture is reported rather than
  inflating the pass count.
- `test_golden_queries_survive_a_string_similar_embedder` runs the whole set against a
  double that reproduces the measured pathology (4-char name-prefix overlap → cosine
  0.55, i.e. `maga → Magasin` at 0.547) offline. Passing _without_ an embedder only
  shows the lexicon works in isolation; passing against the real failure mode is the
  load-bearing run.
- `test_golden_set_covers_both_directions` fails if the fixture list is emptied.
