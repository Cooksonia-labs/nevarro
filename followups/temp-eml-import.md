# Temporary: user-facing .eml import (tester on-ramp)

**Status: Open — remove when Postmark inbound is live**

## What shipped (2026-07-02)

- `POST /import/eml` (`apps/api/src/routes/import-eml.ts`): authed, accepts raw
  `.eml` bytes (`message/rfc822`, 10 MB cap), converts via the eml-drop
  converter (`src/dev/eml-to-payload.js`), **force-rewrites delivery to the
  uploader's own `flimsiAddress`** (no injecting into other inboxes, no To:
  header footgun), strips a leading `Re:`/`Fwd:` from the subject, then stores
  and enqueues through the exact production ingestion path.
- Settings → Connections → "Import an email (.eml)" (`ImportEmlRow` in
  `apps/web/src/pages/Settings/Index.tsx`): file picker → direct POST → toast.
  Copy explicitly says it's temporary.
- Tests: `apps/api/tests/import-eml.test.ts` (auth, recipient rewrite, subject
  strip, enqueue, bad-input 400).

## Why it exists

`in.flimsi.app` has no DNS/MX (see `docs/GO-LIVE.md` Day 2), so testers can't
receive real newsletters. This lets them fill their inboxes with their own
real newsletters today. Docs: `docs/RECEIVING-NEWSLETTERS.md`.

## Removal checklist (once inbound email works)

- [ ] Delete `apps/api/src/routes/import-eml.ts` + its registration in
      `server.ts` + `apps/api/tests/import-eml.test.ts`.
- [ ] Delete `ImportEmlRow` from Settings and the `API_BASE` const if nothing
      else uses it.
- [ ] Drop the tester section from `docs/RECEIVING-NEWSLETTERS.md`.
- [ ] Consider keeping the endpoint behind an admin flag instead — it's also a
      handy support tool ("send us the .eml that didn't ingest").

## Known limits (acceptable for a temp feature)

- Ingestion is async; the UI toast can't confirm classification. An email that
  scores < 50 on the detector silently stays out of the inbox (visible in
  `raw_inbound_emails`).
- The worker process must be running (true of any inbound mail).
- No rate limit beyond the 10 MB body cap.
