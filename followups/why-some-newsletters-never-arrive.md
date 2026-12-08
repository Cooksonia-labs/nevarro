# Why some newsletters never arrive — what production actually shows

**Status: Open, blocked on one read** — investigated 2026-09-16 alongside
`fix/logo-resolution-and-trends`. No code changed for this; it is a diagnosis note
so the next session does not start from scratch.

## The one piece of live evidence found

From the `search` service's production log, while the maintainer was using the app:

```
2026-09-15 22:27:38  flimsi.search: provider signup: provider=custom
                     domain=jamesclear.com outcome=no_handler
```

That is the whole story in one line, for that publication: a subscribe attempt was
made, and there is **no handler capable of subscribing by email**. Only Substack and
Ghost have handlers — **26.1% of the catalog**
(`rss-vs-email-catalog-measurements.md`). For the other ~74%, a publication with no
usable RSS feed has no delivery path at all, and "never arrived" is the system
working as built rather than a bug.

This matches what two existing followups already state plainly and neither has been
superseded: **no provider signup has ever succeeded in production**
(`email-first-delivery.md`), and the double opt-in confirmation loop is built and
unit-tested but **has never run against a real publisher** (`confirmation-loop.md`).

## What was ruled out

- **The worker is alive and sweeping.** `digest sweep complete` / `saved-issues sweep
complete` every 5 minutes, continuously.
- **Nothing is stranded in intake.** `inbound-sweeper.ts` logs only when it rescues
  something, and it has logged nothing.

## What could not be checked, and exactly how to check it

`GET /admin/inbound` (`apps/api/src/routes/admin/inbound.ts`) was built for precisely
this question — inbound provider `configured` flags, rejection counters, and
`findOrphanedEditions`, which lists editions that were relayed, authenticated,
parsed, stored, and **reached zero readers** because nobody holds an ACTIVE
subscription to that sender. Under `INGEST_MODE=master` that path succeeds at every
step and still delivers to nobody, so it is the most likely explanation for
"some newsletters" rather than "no newsletters".

It is admin-guarded (`requireAdmin` → `user.isAdmin`), production Postgres is
internal-only (no `DATABASE_PUBLIC_URL`), and both `railway ssh` and
`railway connect --tunnel-only` were blocked by this environment's permission
classifier. So it needs the maintainer, one of:

- Open `https://api.nevarroapp.com/admin/inbound` in the logged-in browser, or
- `! railway connect postgres` and then:

  ```sql
  -- Editions that reached nobody, newest first.
  SELECT i.received_at, s.from_email, i.subject
  FROM newsletter_issues i JOIN newsletter_senders s ON s.id = i.sender_id
  WHERE NOT EXISTS (SELECT 1 FROM subscriptions sub
                    WHERE sub.sender_id = i.sender_id AND sub.status = 'ACTIVE')
  ORDER BY i.received_at DESC LIMIT 50;

  -- Subscriptions that claim to be delivering and have nothing recent.
  SELECT sub.provision_state, sub.delivery_source, s.from_email,
         max(i.received_at) AS last_edition
  FROM subscriptions sub JOIN newsletter_senders s ON s.id = sub.sender_id
  LEFT JOIN newsletter_issues i ON i.sender_id = sub.sender_id
  GROUP BY 1,2,3 ORDER BY last_edition NULLS FIRST;
  ```

## Read the output against these three, in order of likelihood

1. **Orphaned editions** → the sender was never registered. Fix is operator-applied
   `POST /admin/senders`; deliberately not automatic, because inferring who should
   have received mail from an unknown sender is a guess and a wrong guess delivers
   someone else's mail.
2. **`VERIFICATION_REQUIRED` / `FAILED` where a confirmation email did arrive** →
   the confirmation loop's first real-publisher run. `confirmation-loop.md` notes a
   single discarded production message from 2026-08-31 that was never inspected.
3. **`delivery_source = PUBLISHER` with no recent editions** → the sticky-label gap
   in `publisher-delivery-has-no-unstick-signal.md`: if publisher delivery stops
   (hard bounce, list purge, address rotation) the column keeps asserting PUBLISHER
   while content quietly comes from RSS, and nothing detects it. A subscription can
   look perfectly healthy while nothing arrives.

## Not attempted

Building the remaining ~74% of provider signup handlers. That is a large programme
of its own, not a fix, and it should be a deliberate decision rather than something
that grows out of a debugging session.
