# AI summary + Pro TTS summarised the snippet, not the edition

**Status: Fixed 2026-08-31** — the code defect is closed and covered. The
**production byte-count measurement that prompted the investigation was never
run** (blocked on tooling permissions); see "Still open" below.

## The report

"Full newsletters still are not showing up — I open an issue in the reader and
get a stub or an excerpt instead of the whole article."

Four candidate layers were checked against `origin/main` (not the local tree —
see "How this nearly went wrong"):

| Layer                            | Verdict                                                                     |
| -------------------------------- | --------------------------------------------------------------------------- |
| **A** feed never carried it      | **The dominant cause.** Not a bug — see below.                              |
| **B** fetched full text, lost it | **Feature does not exist.** No server-side readability pass was ever built. |
| **C** read path truncates        | Clean. `getIssueBody` returns the whole R2 object.                          |
| **D** reader truncates           | Clean, and self-labelling.                                                  |

**A** is the answer to the reported symptom. `newsletter-feed.ts` `bodyFrom()`
takes the first non-empty of `content:encoded` / `content` / `description` /
`summary`, and `newsletter-seed-service.ts` uses that as the _only_ body source
— `item.link` is stored to `sourceUrl` and never fetched. A `<description>`
excerpt therefore _is_ the stored edition. Already measured and deliberately
accepted in [`rss-vs-email-catalog-measurements.md`](rss-vs-email-catalog-measurements.md);
the sender-split half is tracked in [`new-user-content-path.md`](new-user-content-path.md).
Nothing about A was changed here.

**B** deserves stating plainly because "we must be losing it somewhere" is the
natural assumption: `@mozilla/readability` appears in exactly one
`package.json` (`apps/extension`) and runs **in the user's browser** on the page
being clipped. The only server-side fetch-a-URL-and-store-HTML is
`clips-service.fetchAndCreateClip`, reachable only from `POST /clips/by-url`,
with no readability pass. There is no silent failure to find — nothing runs.

**D** is worth knowing about because it _looks_ like the bug: on a body-fetch
failure `IssuePage.tsx` renders `issue.snippet` — but above an `ErrorState`
reading "Couldn't load the body of this issue… Showing the preview instead"
with a Retry. So a genuine read failure is visibly an error. A stub with **no**
error banner is category A, not a lost body.

## What was actually broken

`routes/issues.ts` — `GET /issues/:id/summary` and `GET /issues/:id/audio` both
passed `issue.snippet ?? ''` to `summarizeText`. `getIssueDetail` never loads
body bytes (it only signs a URL), so the model was handed a **200-character
preview** of a multi-thousand-word edition. It failed _quietly_: thin but
plausible output, never an error.

Fixed by adding `summaryTextFor()`, which loads via the already-imported
`getIssueBody` and extracts with `htmlToText(…, MAX_BODY_CHARS)` — the same
extraction Ask retrieval, the Stack Review corpus and
`insights-service.loadBodyText` use. Falls back to the snippet only when storage
is unreachable. `MAX_BODY_CHARS` bounds what is sent to a _model_; it is not a
cap on what is stored.

Covered by `apps/api/tests/issue-summary-body.test.ts` (3 cases). The harness was
proven to bite: with the fix stashed, 2 of 3 fail with
`expected 'A short preview' to contain 'distinctive-body-marker'`.

## Still open

**The production measurement was never run.** The request was byte counts per
stage (feed → stored R2 object → API response → rendered) for a real issue that
looks wrong, plus the split between "thin because the feed was thin" and "thin
despite the source having more". None of that is in this entry, and no
conclusion here rests on it — the layer verdicts are static analysis of
`origin/main`.

Three separate attempts were denied by the Claude Code permission classifier:
`railway variables`, `railway ssh --service api`, and
`railway run --service api -- node <script>`. Locally there is no `psql`, no
`pg` driver, and the production API needs account credentials.

**To resume:** add a Bash permission rule for `railway ssh`/`railway run`, then
query `newsletter_issues` joined through `subscriptions` for
`delivery_source`, `length(snippet)`, `read_time_seconds` and
`html_storage_key`, and size each R2 object. `railway run --service api` does
inject `DATABASE_URL`/`R2_*` correctly — that part is verified.

Also worth knowing: **no emailed edition has ever been stored and rendered end
to end in this deployment.** `rss-vs-email-catalog-measurements.md` recorded that
on 2026-08-20, and the one inbound message that arrived 2026-08-31 was
classified `discard`. An untested path is not a working path.

## How this nearly went wrong

Two false negatives, both worth remembering:

1. **`rg` is not installed on this machine.** Searches for `readability`,
   `content:encoded` and `deliverySource` all returned zero matches and read as
   "the feature does not exist". They were the shell reporting a missing binary
   into a swallowed stderr. Caught only because the zero contradicted a
   documented fact in CLAUDE.md. (`timeout` and `psql` are missing too.)
2. **The working checkout was 59 commits behind `origin/main`.**
   `deliverySource` does not exist in that tree at all, and both exploration
   passes initially read code production does not run. Every claim above was
   re-verified with `git show origin/main:<path>`.
