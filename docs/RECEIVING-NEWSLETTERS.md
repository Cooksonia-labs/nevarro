# Getting real newsletters into the inbox

Nevarro has **two** ways an edition reaches a reader, and **neither asks the reader to
set up email forwarding**:

1. **Feed polling (default, no email).** For any newsletter with a public RSS / web feed,
   a worker job re-polls every 6 hours and materializes new editions automatically.
   Subscribe once in the "Add new" panel; the next edition shows up on its own. **This
   costs nothing and needs no DNS or email provider.**
2. **Master-address email inbound (for email-only senders).** Newsletters with no feed are
   subscribed **once, by an operator**, to a single shared ingest address. Editions arrive
   there by email, are routed **by sender** (not per-user), stored once as a global issue,
   and fanned out to everyone subscribed to that sender in-app.

> **Ingestion mode** is `INGEST_MODE` (default **`master`**). The legacy per-user
> "forwarding" mode — each user has a personal `u-xxxx@in.nevarroapp.com` address and gives
> it to publishers — is retained for migration (`INGEST_MODE=forwarding`) but is **no longer the
> default or a user-facing pathway**.
>
> The address itself is now a first-class entity: `accounts` + `account_addresses`, resolved by
> `services/accounts/resolve-account.ts`. It can be rotated (the previous address keeps accepting
> mail for a 90-day grace window) and is never re-issued to a different account, even after the
> owning account is deleted. `users.flimsi_address` is gone.

## How an edition gets into the inbox

**Feed path (default — no email involved):**

```
worker feed-refresh job (every 6h)
  → fetches each subscribed sender's public feed
  → new items → sanitize + upload HTML to R2 → NewsletterIssue
  → fans out to that sender's subscribers (+ web push)
```

**Email path (master address — only for email-only senders):**

```
publisher sends email
  → to the shared master ingest address (e.g. newsletters@in.nevarroapp.com)
  → inbound provider  (prod)   /   dev/eml-drop   (local dev)
  → POST /webhooks/postmark/inbound  (auth: POSTMARK_INBOUND_SECRET)
  → stored in raw_inbound_emails + enqueued (BullMQ / Redis)
  → WORKER parses MIME, classifies, uploads HTML to R2,
    upserts the SENDER, stores ONE global NewsletterIssue
  → fans out to that sender's subscribers (+ web push)
```

Two things to internalize:

1. **The worker process is mandatory** for both paths. The API only stores + enqueues (email)
   or nothing (feeds); `pnpm --filter @nevarro/api worker` does the actual materializing.
2. **Master mode routes by sender, not recipient.** There is no per-user `To:` matching — any
   edition that reaches the ingest address and passes the detector becomes one global issue for
   that sender, delivered to all its subscribers. (Legacy forwarding mode instead matched
   `To:`/`Cc:`/`Bcc:` against each account's inbound address.)

## Local dev: drop `.eml` files (works today, no DNS)

`nevarroapp.com` has no mail DNS yet, so nothing receives real mail anywhere. In development the
**eml-drop watcher** stands in for the inbound provider: it watches `dev/eml-drop/` and POSTs any
`.eml` file to the local webhook exactly the way a provider would.

### Recipe

1. Run the stack — three processes matter here:

   ```bash
   pnpm db:up                          # Postgres + Redis
   pnpm dev:api                        # API (starts the eml-drop watcher, dev only)
   pnpm --filter @nevarro/api worker    # ← the ingestion worker; without it nothing lands
   ```

2. Export a **real newsletter email** as `.eml`:
   - Gmail: open the email → ⋮ menu → **Download message**.
   - Apple Mail: drag the email to a folder, or File → Save As (Raw Message Source).

3. Drop the file into `dev/eml-drop/` (auto-created on API start). **In master mode you do NOT
   need to edit the `To:` header** — routing is by sender, so the file ingests as-is. (Just make
   sure the subject doesn't start with `Fwd:`/`Re:` — that alone costs −30 detection points.)

4. Within a second or two the watcher POSTs it, the worker ingests it, and it appears in the
   inbox. Processed files move to `dev/eml-drop/processed/` so re-runs never double-ingest.

### Why your email might not show up: the detector

Ingestion classifies every email; only score **≥ 50** becomes an issue
(30–49 = "unclassified", parked in `raw_inbound_emails`; < 30 = discarded).
Real newsletters pass trivially. Hand-crafted test emails usually don't:

| Signal                                                                                                                                | Points |
| ------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `List-Unsubscribe` header                                                                                                             | +40    |
| `List-Id` header                                                                                                                      | +30    |
| Known ESP sender domain (substack.com, beehiiv.com, mailchimp.com, ghost.io, convertkit.com, buttondown.email, revue.co, patreon.com) | +25    |
| `Precedence: bulk` (or `list`)                                                                                                        | +20    |
| Mostly-HTML body (>60% of content)                                                                                                    | +15    |
| Reply-To differs from From                                                                                                            | −20    |
| Subject starts with `Re:`/`Fwd:`                                                                                                      | −30    |
| Calendar invite attachment                                                                                                            | −50    |

So a synthetic test `.eml` needs `List-Unsubscribe` **plus** `List-Id` or
`Precedence: bulk` — `List-Unsubscribe` alone (40) is not enough.

### Troubleshooting local ingestion

| Symptom                                    | Cause / fix                                                                                                                                                                                                                                        |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| File sits in `dev/eml-drop/` untouched     | Watcher only runs with `NODE_ENV=development` and only ingests `.eml` extensions; check the API log for the watcher line.                                                                                                                          |
| File moved to `processed/` but no issue    | Either the worker isn't running (start it, the queued job will drain), or the detector scored < 50 — check `raw_inbound_emails` for an "unclassified" row. (In legacy forwarding mode, also check the `To:` matches an account's inbound address.) |
| Issue appears but opens with an empty body | Bodies live in R2 behind `R2_*` env; stale/wrong credentials fail silently at read time. Re-check `apps/api/.env` against `.env.example` (`R2_ENDPOINT` supports a local MinIO).                                                                   |
| Everything green but no push notification  | Push is a separate opt-in surface (Settings → Notifications) and also needs the worker + VAPID env.                                                                                                                                                |

## Easiest for testers: upload the `.eml` from the app (temporary)

**Settings → Connections → "Import an email (.eml)"** does the whole local recipe for you:
download a newsletter from your mail client, upload it, and it lands in the inbox in a few
seconds. The detector still applies (real newsletters pass; personal emails won't). This surface
is temporary until real inbound email is live — see `followups/temp-eml-import.md`.

## Production: choosing an inbound path

**You may not need email at all.** If the newsletters you carry have public feeds, feed polling
covers them for free — no DNS, no provider. Set up email inbound only for the **email-only**
senders that have no feed.

When you do need email inbound, you point a **single master ingest address** at one provider and
subscribe it to those newsletters. Cheapest first:

| Option                         | Cost                         | What you set up                                                                                                                                                                                         | Notes                                                                                                       |
| ------------------------------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **Single mailbox + IMAP poll** | ~$0–3/mo                     | Create one mailbox (Gmail/Zoho free, Fastmail ~$3), subscribe it to the senders, poll it via IMAP in the worker                                                                                         | Simplest + cheapest for a master model at small scale; **no DNS-for-mail**. Needs an IMAP→pipeline adapter. |
| **Cloudflare Email Routing**   | Free                         | Move the domain's DNS to Cloudflare (free; you already use R2), enable Email Routing, add an Email Worker that POSTs incoming mail to `/webhooks/postmark/inbound`                                      | Free inbound at your own domain; the Worker reshapes the payload                                            |
| **Postmark inbound**           | Paid (100/mo free, ~$15/mo+) | Add MX `in.nevarroapp.com  MX 10 inbound.postmarkapp.com`, create a server + inbound stream, point the webhook at `https://api.nevarroapp.com/webhooks/postmark/inbound`, set `POSTMARK_INBOUND_SECRET` | What the code's `parsePostmarkInbound` expects out of the box — least adapter work                          |

> **All three feed the same pipeline.** It parses a **Postmark-shaped** payload, so Cloudflare /
> IMAP intake needs a small adapter from raw MIME to that shape — the dev eml-drop watcher already
> does exactly this (`.eml` → Postmark payload), so it's a proven, small piece of code, not a rewrite.

Whatever the provider:

- **Deploy the worker too** (`apps/api/Dockerfile.worker`) — see [`DEPLOY.md`](DEPLOY.md). This is
  Day 2 of [`GO-LIVE.md`](GO-LIVE.md); that runbook is the source of truth.
- **Register the sender + master subscription** for each newsletter (admin `POST /admin/senders`,
  which records which sentinel the master address subscribed with — see
  `docs/`/the phase-6 onboarding routes), then subscribe the master address at the publisher.
- Subscribe one real email-only newsletter and wait for its next send — that round-trip proves the
  pipeline end-to-end.

> **Content caveat.** The master model redistributes one subscription's editions to many readers.
> That's fine for **free** newsletters (public content), but redistributing **paid** newsletter
> content bought once violates most publishers' terms — keep paid newsletters on the user's own
> subscription, not the master address.

## Migrating the newsletters you already read

- **The "Add new" discovery panel** (search service on :8090) is the easiest path end-to-end:
  subscribing seeds the newsletter's recent editions into the inbox immediately **and keeps
  delivering** — the recurring feed-refresh worker re-polls each subscribed newsletter's public
  feed every 6 hours and materializes new editions (with push) as they publish. Subscribe once;
  the next edition shows up on its own. Requires the worker process, like all delivery.
- **Gmail import** (`GET /auth/gmail/start`, needs `GOOGLE_CLIENT_ID`/`SECRET`): OAuth-scans your
  Gmail for newsletter senders and pre-creates the sender + subscription rows. It does **not** move
  old editions; future editions arrive via the feed poller (or, for email-only senders, once an
  operator adds them to the master ingest address).
