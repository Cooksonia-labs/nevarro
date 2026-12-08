# A 2xx means the request was shaped correctly, and nothing more

> **Status: Standing rule, adopted 2026-09-03.** Consolidates three separate
> findings that turned out to be one. Replaces the impulse to write a fourth
> note the next time it happens.

Three times in two days, an HTTP success code was read as a publisher outcome.
Three different publishers, three different failure shapes, one mistake:

| Where                   | What we sent                               | What we got back                          | What we concluded | What was true                          |
| ----------------------- | ------------------------------------------ | ----------------------------------------- | ----------------- | -------------------------------------- |
| Morning Brew signup API | `u-xxxxxxxx+morningbrew@in.nevarroapp.com` | `202 {"message":"Something went wrong."}` | submitted         | the address was **rejected**           |
| MC4WP (WordPress)       | a form filled and submitted in ~300 ms     | `200` with the form still standing        | submitted         | refused as a bot, silently             |
| Substack signup handler | an email to `/api/v1/free`                 | `200`                                     | subscribed        | 200 is its response to almost anything |

The same payload to the same Morning Brew endpoint, differing only in the plus
tag, answers `200 {"signupCreate":{"user":{…}}}`. So the status code carried
**zero** information about the outcome in the one case where the outcome
differed. It described the request, not the result.

## The rule

> **A 2xx says the request was well-formed enough to be processed. It says
> nothing about whether the publisher did what we asked.** Every publisher
> interaction needs an artifact-based oracle: something the publisher itself
> produced that could only exist if the thing happened.

Acceptable oracles, in descending order of strength:

1. **Mail that arrives.** A confirmation, or an edition, at the address we
   submitted. Unforgeable by us, which is the entire point.
2. **The publisher's own visible text**, read from the rendered page — "Great!
   Check your inbox", "You're already subscribed", "Something went wrong". Read
   the words, not the wrapper.
3. **A structural change**: the form is gone, the URL changed, a success view
   replaced the field we typed into.
4. **A body field that names the outcome** — `signupCreate.user`, an error
   string. Parse it; do not assume a shape.

Never acceptable: the status code alone, the absence of a thrown exception, or
"the request completed".

## Why this keeps happening

Because a 2xx is _load-bearing everywhere else_. Every HTTP client, every
`fetch` wrapper, every retry policy treats 2xx as "fine", so it reads as an
answer even where the question was never asked. And the failure is silent by
construction: the run completes, the log line is green, the row is written. The
only way to notice is to have demanded an artifact up front.

It is the same shape as [`measure-where-it-runs-egress.md`](measure-where-it-runs-egress.md):
a well-formed response that describes something other than what you wanted to
know, recorded with the same confidence as a real answer.

## Where this is now enforced

- `readOutcome` in `services/signup/solve-form-browser.ts` classifies from the
  page's own visible text and DOM state, never from `response.status`.
- The subscribe worker treats `REJECTED` as a real outcome and retries once on
  the bare address, because a rejection can arrive inside a 202.
- `edition-oracle-what-counts.md` holds the strongest form of the rule: `ACTIVE`
  is written only for a genuinely delivered edition — not for a 2xx, not for a
  followed confirmation link, not for a publisher's "you're subscribed" page.

## The one that is still open

Any place that reads `res.ok` or `res.status` to decide a _publisher_ fact.
Worth a sweep. Reading a status to decide a **transport** fact — retry, back
off, give up — is correct and is not what this note is about.
