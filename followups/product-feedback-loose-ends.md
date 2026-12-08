# Product feedback channel — loose ends

**Status: Open** — shipped on `feat/product-feedback` (PR #216), web + API.

## What shipped

An in-app way for users to send product feedback to the developers, plus an
admin review surface.

- **DB:** `ProductFeedback` model + `FeedbackCategory` enum (IDEA/BUG/OTHER),
  additive migration `20260706120000_add_product_feedback`.
- **API:** `POST /feedback` (authed); `GET /admin/feedback` +
  `PATCH /admin/feedback/:id` (admin-guarded, `handled` triage flag).
- **Client/hooks:** `submitFeedback` / `listFeedback` / `setFeedbackHandled`
  - `useSubmitFeedback` / `useAdminFeedback` / `useSetFeedbackHandled`.
- **Web:** quiet "Feedback" button in the inbox toolbar → `FeedbackDialog`
  (Idea/Bug/Other + message); admin review at `/admin/feedback`.
- **Verified live** against the dev DB (submit 201 / empty 400 / admin list +
  handled toggle), light + dark.

## Not done / open

1. **Mobile parity.** Web-only. The Expo app has no feedback entry point; the
   shared `@nevarro/api-client` `submitFeedback` is ready to consume — needs a
   Settings row or overflow action + a native form.
2. **Entry point scope.** The button lives only in the inbox toolbar. Consider
   promoting it to the global app header / Settings so it's reachable from every
   page.
3. ~~**No notification to the team.**~~ **Resolved 2026-08-05** on
   `phase-8/15-private-feedback-portal` — `POST /feedback` now best-effort
   forwards each submission to `FEEDBACK_INBOX_ADDRESS` with `Reply-To` set to
   the submitter. **The env var is still unset**, so nothing is sent yet; set it
   (and `POSTMARK_SERVER_TOKEN`, still unset) to go live. Slack/GitHub fan-out
   was not built.
4. **Admin list is unpaginated.** `GET /admin/feedback` returns all rows
   (unhandled first). Fine at low volume; add cursor pagination if it grows.
5. **No rate limiting** on `POST /feedback` beyond auth — a logged-in user could
   spam submissions. Add a simple per-user throttle if abused. Now that each
   submission also sends mail, spam costs Postmark credits too.
6. **Mobile parity is now simpler.** With the tracker gone the Expo app only
   needs a submit form — there's no history view to build.

## 2026-08-05 — turned private (`phase-8/15-private-feedback-portal`)

The submitter-facing tracker was **removed** before launch. It read submissions
back with a published `RECEIVED`/`PLANNED`/`SHIPPED`/`DECLINED` status and an
admin reply, which is a miniature public roadmap: every submission became a
visible commitment to triage and answer, or to visibly rot.

- **Gone:** `GET /feedback`, `listMyFeedback`, `useMyFeedback` /
  `MY_FEEDBACK_KEY`, `MyFeedbackItem` / `ListMyFeedbackResponse`, and the
  history list in `FeedbackSection`.
- **Kept:** the `ProductFeedback` row (source of truth) and `/admin/feedback`
  as the private triage portal. `handled` / `status` / `reply` all became
  admin-only; `reply` is relabelled an internal note in the admin UI, since
  nothing there reaches the submitter any more.
- **Added:** best-effort email forwarding to `FEEDBACK_INBOX_ADDRESS`.
- **No migration** — the columns stayed put, only their exposure changed, so
  this is reversible without touching the schema.

**Don't reintroduce a submitter-visible tracker without an explicit ask.**

## Safe resume

Branch `feat/product-feedback`; PR #216. Migration applied to the dev DB.
All added tests green; full workspace typecheck/lint/format clean.
