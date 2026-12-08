# Flimsi "Worth It?" — newsletter-value popup (browser extension)

**Status:** Approved design — 2026-06-09
**Scope:** Extends the existing `@nevarro/extension` (MV3) + adds one API endpoint.

## Goal

Wherever a user encounters a newsletter — on its **website** or in their
**webmail** — Flimsi surfaces a quick verdict:

- **subscribed** — "you already get this in Flimsi"
- **new** — a known newsletter you don't get yet ("new to you" + Add)
- **cheaper** — a same-category option that's significantly cheaper
- **better-value** — a better fit for your reading interests
- **none** — not a recognized newsletter → nothing shown

## Non-goals (this slice)

- Reading or exfiltrating email/page **content** (only a domain or sender
  address is ever sent).
- A new newsletter catalog/crawler — we match against the existing `senders`
  table + the user's subscriptions only.
- Outlook support and the signup-form heuristic are **fast-follows**, not MVP.

## Architecture

Extends the existing extension (`apps/extension/`): `content.ts`,
`background.ts` (service worker), `popup/`, `options/`, `lib/api.ts`,
`lib/storage.ts`. Reuses the existing extension auth (`POST /auth/extension`
90-day bearer token) and `lib/api` client.

### Components

1. **Site detector** (content script, all URLs)
   - Recognizes a newsletter context from **known platforms**: `*.substack.com`,
     `*.beehiiv.com`, Ghost (`<meta name="generator" content="Ghost…">`),
     ConvertKit / Mailchimp hosted pages. (Signup-form heuristic = fast-follow.)
   - Extracts the publication **domain** (the apex/registrable domain).
   - Sends `{ kind: 'site', domain }` to the background worker.

2. **Webmail detector** (content script, `mail.google.com` host; Outlook = fast-follow)
   - Reads the **From address** of the currently-open email from the DOM
     (Gmail: the open message header). Re-runs on SPA navigation (MutationObserver).
   - Sends `{ kind: 'mail', senderEmail }` to the background worker.

3. **Background worker** (`background.ts`)
   - Receives detector signals, attaches the stored bearer token, throttles
     (one verdict per `domain`/`senderEmail` per browser session, in-memory +
     `storage.session`), and calls `POST /extension/verdict`.
   - On a meaningful verdict, sets the **action badge** (a colored dot) and
     messages the content script to render the toast.

4. **Toast** (injected by the content script)
   - Small, bottom-right, dismissible card: verdict line + one CTA
     ("See alternative" → opens the Flimsi web app at the relevant route;
     "Add to Flimsi" for `new`). Auto-shows only for `new` / `cheaper` /
     `better-value`; `subscribed` is badge-only. Respects `prefers-reduced-motion`.

5. **Action popup** (`popup/Popup.tsx`) — shows the full current-tab verdict +
   CTA when clicked (works even if the toast was dismissed).

6. **Options** (`options/Options.tsx`) — global **on/off** switch + per-surface
   toggles (sites / webmail), persisted in `lib/storage`.

### New API endpoint

`POST /extension/verdict` (authed via the extension bearer token):

```
Request:  { kind: 'site' | 'mail', domain?: string, senderEmail?: string }
Response: {
  kind: 'subscribed' | 'new' | 'cheaper' | 'better-value' | 'none',
  newsletter?: { id, name, domain, costCents? },
  alternative?: { id, name, costCents, reason },   // for cheaper / better-value
  monthlySavingsCents?: number,                    // for cheaper
}
```

**Resolution logic** (server, reusing existing services):

1. Resolve the signal to a `NewsletterSender` (by `domain` or `fromEmail`).
   If unknown → `none`.
2. If the user has an **active `Subscription`** to that sender → `subscribed`.
3. Else ask the **alternatives service** for a cheaper same-category sender →
   `cheaper` (+ `monthlySavingsCents`).
4. Else ask the **recommendations service** for a better-fit sender for the
   user's interests → `better-value`.
5. Else, if it's a known sender the user lacks → `new`. Else `none`.

Lives in `apps/api/src/routes/extension.ts` (new) + a
`apps/api/src/services/extension-verdict.ts` orchestrating the existing
subscription / alternatives / recommendation services. No schema change.

### Data flow

```
content script (detect domain|sender)
  → background worker (+token, throttle)
    → POST /extension/verdict
      → verdict service (subscriptions → alternatives → recommendations)
    ← verdict
  → set badge + tell content script
→ toast renders (if meaningful)
```

### Privacy

- Only a `domain` or a `senderEmail` + the user's token ever leave the browser.
  Never page content or email body/subject.
- Webmail content script is scoped to the mail host (`mail.google.com`) in the
  manifest, not `<all_urls>`.
- Everything is gated behind sign-in and a global off-switch; throttled so it's
  never spammy.

### Error handling

- No token / signed out → no calls, no popup (Options prompts sign-in).
- `verdict` request fails / times out (3s) → silent (no toast, no badge).
- Detector can't extract a sender/domain → no signal sent.
- Unknown sender → `none` → nothing shown.

### Testing

- **API:** unit-test `extension-verdict` resolution (each branch: subscribed /
  cheaper / better-value / new / none) with seeded senders + subscriptions;
  route test for auth + payload validation (zod).
- **Extension:** unit-test the domain/sender extraction helpers and the throttle
  logic (pure functions, no DOM). Manifest host-permission scoping asserted.
- Manual: load unpacked, visit a `*.substack.com` page + an open Gmail message.

## MVP first slice

`POST /extension/verdict` + verdict service & tests · site detector (known
platforms + domain) · Gmail webmail detector · background worker (token +
throttle + badge) · toast · action popup detail · Options off-switch.
**Fast-follows:** Outlook host, signup-form heuristic, "Add to Flimsi" deep-link
polish.
