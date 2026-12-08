# When code and its documentation disagree, the documentation is evidence about intent

**Status: Open — standing guidance, not a task. Read before citing a comment as a description of what the system does.**

Third in the set with [`absence-is-not-evidence.md`](absence-is-not-evidence.md)
and [`a-double-must-be-able-to-fail.md`](a-double-must-be-able-to-fail.md). All
three are about mistaking a _statement about the system_ for the system.

> **Documentation is evidence about INTENT, never about BEHAVIOUR. It tells you
> what the fix should be. It never tells you what the system does.**

Prose is unexecuted. Nothing runs a comment, nothing typechecks a docstring, and
no test fails when a `.md` file drifts. So a doc's value is that somebody once
decided something and wrote it down — which is genuinely useful, and is exactly
what you need when deciding whether a discrepancy is a bug or a redefinition.
What it cannot tell you is which way the code currently jumps.

The two halves of that, one instance each.

---

## Used correctly — reading intent from prose, behaviour from the code

The `issuesSeeded` fix had to answer a question the code alone could not settle:
when the count disagreed with what a user could actually read, was that a bug or
was the count measuring something else on purpose?

The policy's own test names and `checkSubscriptionStatus` said the intended
semantics were **deliverable** editions. That made the change a _correction_
rather than a redefinition — and knowing which of the two it was determined
whether it needed a migration, a changelog note, or neither.

The intent came from the prose. **The behaviour was verified separately, against
the read path.** Neither substituted for the other, and that is the whole
technique: prose to decide what _should_ happen, execution to establish what
_does_.

## The failure mode — prose asserting behaviour the code never had

`crawl/run.py` carried:

```python
# Mark the targets handled (we tried); their next search re-evaluates.
```

It did not. `_next_status` opened with `if prev_status == STATUS_DONE: return
STATUS_DONE`, so the sticky-done branch ran before anything looked at the result
count. A `done` target was terminal; the next search re-evaluated nothing.

The comment described behaviour the code **had never had** — this was not drift
from a working state, it was wrong when written. And it is the more dangerous
kind of wrong, because it describes _better_ behaviour than the code has, so it
reads as reassurance. Anyone auditing the discovery lifecycle by reading that
line instead of `_next_status` would have concluded, correctly by the comment and
wrongly in fact, that stale targets healed themselves.

It has since been made true — `attempts` + `next_attempt_at` give `done` a
backoff, and a target genuinely does re-open on a later search. Worth noting the
sequence: **the comment was a bug report that had been sitting in the file,
already written, unread.**

---

## A third instance — the word "only", which cost a wrong query

`schema.prisma` said of `NewsletterIssue.deliveredToUserId`:

> Set only on the **per-source alias** path.

Three other writers set it: `onboarding-service.ts:161` (a welcome issue for
every user), `clips-service.ts:125` (every web clip), `share-direct.ts:166`
(every direct share). The sentence was not vague — it was exhaustive, and wrong.

What it cost is the point. The comment was read, believed, and used to design a
production audit; the resulting query filtered on `deliveredToUserId`, `kind`
**and `deliverySource`** as though all three were columns of `newsletter_issues`.
`deliverySource` is on `subscriptions`. So the comment produced both a wrong
mental model _and_ a query that could not run — within a day of the file being
read for the first time.

**An exhaustiveness claim is the most testable kind of comment there is.**
"Only X does this" is one grep away from being checked, which makes believing it
unforced. The tell is the same family as _"so that…"_ and _"which means…"_:
_"only"_, _"never"_, _"always"_, _"the only caller"_, _"nothing else writes"_.

The fix named all four writers with file and line, and stated the predicate that
actually isolates a publisher delivery. But a comment listing four writers will
drift too — so the durable half is an endpoint that counts them, landing
separately in this series. A number that has to stay true belongs somewhere that
executes.

---

## The rule in practice

- **Citing a doc to establish behaviour is a category error.** If you find
  yourself writing "the comment says it retries, so it retries", stop and read
  the code. If you write "the comment says it _should_ retry", carry on — that is
  the legitimate use.
- **A comment asserting a sequence or a consequence is a testable claim.** The
  tells: _"so that…"_, _"which means…"_, _"this ensures…"_, _"falls back to…"_,
  _"retries…"_, _"the next X will…"_, _"otherwise Y happens"_. A comment
  explaining _why_ a choice was made is fine and needs no test. A comment stating
  _what happens next_ is an assertion wearing a comment's clothes.
- **Where a load-bearing claim turns out to be true, pin it with a test.** Prose
  cannot stop itself drifting back into a lie. `apps/api/tests/welcome-seed-ordering.test.ts`
  is the worked example: the upload-before-row ordering was true, undefended, and
  is now three assertions — verified by swapping the order and watching them fail.
- **When a comment and the code disagree, decide which is wrong on the merits.**
  A comment describing better behaviour than the code has is a bug report someone
  already wrote and nobody read. Sometimes the fix is the comment (narrow it to
  what is true); sometimes it is the code (make the promise good). Say which and
  why, rather than silently deleting the inconvenient sentence.

## Where this came from

The `issuesSeeded` fix (used correctly) and `crawl/run.py`'s re-evaluation
comment (the failure mode). The comment sweep in the same change is recorded in
the PR that added this file.
