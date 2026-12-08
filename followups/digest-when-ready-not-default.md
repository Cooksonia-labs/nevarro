# Digest `WHEN_READY`: shipped, off, and with no settings control yet

**Status: Open** — two deliberate gaps, both product decisions rather than missing code.

The daily digest can now fire when the day's expected editions have actually
arrived, or at a 22:30 deadline in the reader's timezone, whichever comes first
(`dailyMode = WHEN_READY`). Two things were left undone on purpose.

## 1. No reader is on it

`dailyMode` defaults to `FIXED` and **every existing row stays `FIXED`**.

A reader who set "08:00, my time" chose that. Flipping them to a different
moment because a feature shipped changes the delivery time of live mail without
being asked, and this is the one area of the app where the standing rule is that
nothing may send mail a reader did not ask for. Making that call is a one-line
default change plus a migration — but it is a call, not a migration detail.

If the intent is for `WHEN_READY` to be the product's behaviour, the options are:

- flip the column default so **new** readers get it and existing ones keep their
  hour (smallest blast radius); or
- backfill existing rows too, which should be paired with a notice in-product,
  because a reader who expects 08:00 will notice.

## 2. There is no settings control

The API surface is complete — `dailyMode`, `dailyDeadlineHour` and
`dailyDeadlineMinute` are on `UpdateDigestPreferenceBody`, the
`DigestPreferenceResponse`, and the `@nevarro/api-client` `DigestPreference` /
`DigestPreferencePatch` types — so it is settable over HTTP today. What does not
exist is anything in `apps/web/src/pages/Settings/Digest.tsx`.

That page pairs a form with a live preview iframe and its sub-sections are
deliberately kept under ~60 lines, so this wants a small "When to send" control
in the Schedule sub-section (a two-way choice, with the hour/minute inputs
switching between "send at" and "no later than"). `nextSendAt` already follows
the mode, so the existing "Next send" line reads correctly for a `WHEN_READY`
reader — it shows the deadline, which is the honest upper bound.

## What is done and verified

- **The weekly saved-issues email cannot move.** It reads
  `sendHour`/`sendMinute`/`timezone` through `savedWeeklySchedule`; the deadline
  lives in its own columns and neither function can see the other's fields.
  Pinned by a test that asserts the weekly schedule is unchanged while a
  deadline is set.
- **The early path cannot arm a send.** It only reads preference rows that
  already exist and never calls `ensurePreference` — the lazy-create-on-read
  that produced #459 (a digest eighteen minutes after signup). Pinned by a test
  that runs the sweep with no preference row and asserts none is created.
- **A skipping publisher cannot hold the digest.** Too little history means _no_
  expectation rather than a guess, and an expectation can only ever make the
  digest earlier — the 22:30 backstop fires regardless.
- **One digest per local day.** The watermark comparison for `WHEN_READY` is the
  start of the local day the slot falls in, not the slot instant. Comparing
  against the instant sent twice: early at 09:00, then again at the 22:30
  deadline because the deadline was still later than the watermark. Found by the
  oracle test, not by reading.
- **The dedupe key is stable.** `dueAt` on the early path is "the moment the mail
  completed", which moves every five-minute tick, so the worker's deterministic
  `jobId` now keys on a separate `dedupeKey` (local day for `arrived`, slot for
  the clock paths). Without it, a crash between the enqueue and the `lastSentAt`
  advance would send a second copy.

## Not attempted

Cadence is a median inter-arrival gap per sender, computed on demand inside the
sweep for `WHEN_READY` readers only. That is one extra query per such reader per
tick. It is fine at current scale and wrong at large scale — the nightly
`cf-matrix-worker` (already running at `'15 3 * * *'`) is the obvious home for a
precomputed cadence, and `NewsletterSender.frequency` is a dead column with no
writer that is the obvious place to put it.
