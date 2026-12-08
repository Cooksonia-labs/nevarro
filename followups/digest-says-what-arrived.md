# The daily digest's subject, preview line and row text

**Status: Open, and partly superseded 2026-10-16** — the copy shipped and every
gate is green locally, but the one thing that matters most about an email was
not done: nobody has looked at this in a real inbox. Built 2026-10-09 on
`fix/digest-email-copy` (PR #640).

Asked for: make the daily digest properly formatted, with a proper subject line
and a short description, so a reader can tell what is going on.

> ## Superseded: the counts this note introduced have been removed
>
> On 2026-10-16 the maintainer asked for the backlog count to come out of the digest —
> "i fear this will overwhelm people and they will not open it up." That is a
> product judgement this note did not make and could not have: the work below
> was about the digest saying _nothing_, and filling four empty slots with the
> honest count was the obvious fix. It made the email informative, and it also
> made it a weekly reminder of how far behind the reader was.
>
> So the "Before/After" table below is now two revisions stale. The current
> shapes, on `fix/digest-drop-count-rotate-recs`:
>
> |                         | 2026-10-09 (this note)                                           | 2026-10-16 (now)                                                          |
> | ----------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------- |
> | Subject                 | `12 new issues — Platformer, Stratechery and more`               | `New from Platformer, Stratechery and more`                               |
> | Under the date          | `3 unread issues from 3 publications — about 25 min of reading.` | `From Platformer, Stratechery and Node Weekly — about 25 min of reading.` |
> | Dateline                | `<date> · 3 unread`                                              | `<date>`                                                                  |
> | Each row                | subject + opening text                                           | unchanged                                                                 |
> | `+N more in your inbox` | present                                                          | deleted                                                                   |
>
> **What survives unchanged, and why.** Both rules this note pinned still hold.
> `and more`, never `and 10 more` — there is simply no number at all now. The
> subject and preheader still slice the way the body does. The reading-time rule
> is untouched and is the one number an email may still state, because it is an
> offer rather than a debt.
>
> **Three loose ends below are now closed by that work:**
>
> - `DigestEmailProps.greeting` is **deleted**. The summary sentence occupies
>   its slot, and the `email-brand.test.ts` fixture that was its only setter
>   anywhere lost the key.
> - The `topFiveOnly` assertion hole described under "The assertion that did not
>   bite" has a sibling now: `digest-subject.test.ts` renders two props
>   differing _only_ in `unreadCount` (1 against 97) and requires an identical
>   subject, so a partial revert of the count removal cannot pass.
> - `summaryOf()` in that suite grepped for `/unread issue/` — the exact phrase
>   that was removed. It is re-anchored, and the sibling
>   `not.toMatch(/unread issue/)` that would have gone _vacuously_ green now
>   carries a positive control.
>
> **Still open, unchanged:** no real inbox test. See "Not done" below; the
> missing `POSTMARK_SERVER_TOKEN` is still the blocker, and Chromium at 600px
> and 375px still says nothing about Gmail's preview-line truncation or
> Outlook's Word engine.

## What shipped

Three of the digest's four information slots were empty in production while the
test fixture filled them in, so the suite stayed green over an email that was
not. The branding was never the problem.

|                | Before                                          | After                                                            |
| -------------- | ----------------------------------------------- | ---------------------------------------------------------------- |
| Subject        | `Your reading digest — Monday, October 9, 2026` | `12 new issues — Platformer, Stratechery and more`               |
| Preheader      | `Your Nevarro digest — Monday, October 9, 2026` | `The Hugging Face attack · Node Weekly 583`                      |
| Under the date | _(nothing)_                                     | `3 unread issues from 3 publications — about 25 min of reading.` |
| Each row       | subject line only                               | subject line **+ the edition's opening text**                    |

- **`digestEmailSubject` lives in `@nevarro/email`**, beside the body it
  describes, exactly as `savedDigestEmailSubject` already did. It was inlined at
  the enqueue in `digest-worker.ts`, which is how the subject came to say one
  thing, the preheader a second and the heading a third. That mismatch was
  logged as open in `digest-logos-and-masthead.md` and
  `transactional-email-polish.md`; both are now marked closed.
- **`buildDigestProps` hard-coded `snippet: null`.** The column exists, the row
  renders it, and the weekly saved-issues email reads it — the daily one never
  did, so every row of every digest ever sent was a bare subject line. Two
  lines: `snippet: true` in the select, pass it through unmodified (it is
  already capped where it is written — 200 chars inbound, 280 for clips).
- **`greeting` has no producer anywhere** and still doesn't; see below.

Three rules the copy is held to, each pinned and mutation-checked:

- **`and more`, never `and 10 more`.** The count is `unreadCount`; a
  `topFiveOnly` reader sees five rows. A second number would contradict the
  body's own `+N more in your inbox`.
- **Subject and preheader slice the way the body does**, or they name a
  publication that is not in the email the reader opens.
- **No reading time unless the digest lists everything and every edition is
  timed.** "12 unread … about 24 min" over five rows measures a different set,
  and an excerpt-only feed edition has no honest read time at all.

`senderName` comes from an inbound `From` header and now reaches a mail header,
so it is collapsed to one line of printable text first.

## The assertion that did not bite

Worth keeping, because the first pass looked thorough and had a hole. Every new
assertion was checked by backing its change out — and **ignoring the
`topFiveOnly` slice entirely passed all 23 tests**. The case meant to catch it
seeded six editions and asserted the sixth publication was absent from the
subject, but the subject only ever prints two names, so dropping the sixth
changed nothing either way. Two further cases now put the cut publication in the
_second_ name slot, where the slice is load-bearing.

The same shape explains why the two empty fields survived for so long:
`email-brand.test.ts`'s `DIGEST` fixture supplies both a `snippet` and a
`greeting`, and `digest.test.ts`'s preview test seeded an issue with neither. No
test ever rendered what production renders.

## Not done

- **No real inbox test.** This is the gap. There is no `POSTMARK_SERVER_TOKEN`
  in the local `.env` (only `POSTMARK_INBOUND_SECRET`), so `runDigestSweep`
  returns zeros before doing any work and nothing can leave the machine. The
  four shapes below were rendered and checked in Chromium at 600px and 375px,
  which says nothing about Gmail's preview-line truncation, Outlook's Word
  engine, or either client's dark-mode inversion over a light-only email. Drop a
  `POSTMARK_SERVER_TOKEN` into `apps/api/.env` and send one.
- **`docs/GO-LIVE.md` Day 3 was stale and is now annotated** (not ticked — its
  own test, a reset email received in a real inbox, still has not been run, and
  one of its four variables is genuinely missing; see above). It listed "Postmark
  outbound (password reset, unsubscribe confirmations, digests)" as simply
  unticked, which read as "outbound mail is not set up".
  Production has `POSTMARK_SERVER_TOKEN` and `EMAIL_UNSUBSCRIBE_SECRET` set on
  both the `api` and `worker` services, and the worker log shows the sweep
  running past the Postmark gate on its 5-minute tick (`digest sweep complete
due=0 queued=0 skippedEmpty=0`, 2026-10-09 11:25 UTC). Tick it, or say what
  else the box was waiting on.
- **`DigestEmailProps.greeting` is a dead prop.** Nothing sets it; the summary
  sentence now occupies the slot it was presumably meant for. It is still
  rendered if present, so a producer could appear — but if none is coming it
  should go, along with the fixture line that is its only caller.
- **`formatDigestDate` hard-codes `'en-US'`** regardless of the reader. Email is
  English-only today (`users.locale` is marketing-only and nothing reads it), so
  this is correct until it isn't.
- **Still no preview surface for mail.** Looking at this meant rendering to
  files by hand and serving them. `transactional-email-polish.md` already tracks
  a `/dev/emails` route; this task is the second one that would have been a
  two-minute look with one.
- ~~**The weekly saved-issues email was not touched.**~~ **Done 2026-10-09** —
  its preheader read `What you saved — <window>`, which is its own heading
  followed by its own meta line, and now names the editions through the same
  `previewLineFrom` helper the daily uses (lifted into `brand.ts` so the two
  cannot drift). Its subject was already fine and is unchanged.
- **`POSTMARK_WEBHOOK_SECRET` is not set in production**, so every Postmark
  bounce and spam-complaint callback is rejected with a 503 and nothing reaches
  `EmailSuppression`. Found while checking this change reached readers; it is a
  live gap and the more serious of the two. See
  [`postmark-event-webhook-closed.md`](postmark-event-webhook-closed.md).

## Safe resume

```bash
pnpm --filter @nevarro/api exec vitest run tests/digest-subject.test.ts   # 25, no DB
pnpm --filter @nevarro/api exec vitest run tests/digest.test.ts           # 25, live PG
pnpm --filter @nevarro/api exec vitest run email                          # 133, no DB
pnpm typecheck && pnpm lint && pnpm format:check
```

Run the DB-backed files one at a time — two at once produces unrelated-looking
mass failures and schema errors that are pure contention.

To look at one, render `renderDigestEmail(props)` to a file and serve it (there
is no preview route). The four shapes worth covering, because each exercises a
different branch of the new copy: everything listed and every edition timed (the
only shape allowed to claim a reading time); a `topFiveOnly` backlog (must not);
a thin feed with no snippet and no read time (what every digest used to look
like); and empty (preview-only — the sweep skips it as spam).
