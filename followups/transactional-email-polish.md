# Transactional email polish — follow-ups

**Status: Open** — the password reset email was rebuilt and the shared shell now
carries the brand masthead; every email gate is green locally (133 email tests,
`pnpm typecheck`, `pnpm lint`, `pnpm format:check`). Built 2026-09-17 on
`fix/password-reset-email-polish`. What remains is real-inbox verification and a
preview surface.

## What shipped

Asked for: make the password reset email look properly designed.

- **`renderShell` now paints the accent masthead** that only the digests had —
  same band, same 11px top-only radius, same 18px/32px cell, same ice double-r.
  The card's 32px padding moved to an inner body cell so the band runs edge to
  edge. `WelcomeEmail`, `ShareIssueEmail` and `ProductFeedbackEmail` come along;
  all three were eyeballed. `wordmarkHtml` (one caller) was deleted, as were the
  zero-importer `styles.wordmark` / `wordmarkAccent`.
- **The reset body was reordered around the action**: heading, one sentence,
  button, the expiry line that qualifies it, a rule, then the reassurance. New
  shared primitive `dividerHtml` lives in `brand.ts`; `TEXT.label` replaced the
  private copy `ProductFeedbackEmail` was carrying.
- **`TEXT.h1` 20px → 22px**, matching `styles.h1`.
- **The paste-in fallback panel was then removed** on review — it was briefly
  shipped as a boxed "Or paste this link" block under the expiry line. Its
  helper `linkFallbackHtml` went to zero importers with it and was deleted, the
  same way `wordmarkHtml` was. `TEXT.label` stays: `ProductFeedbackEmail` uses it
  independently for the category eyebrow.

  That makes the CTA the **only** way into the reset flow from the HTML part, so
  a broken `href` is now a locked-out user with nothing to copy instead. Two
  things were added to hold that line, both mutation-checked:
  `password-reset-email.test.ts` now pins the URL to the CTA anchor specifically
  and asserts it appears in exactly one `href` and nowhere as text; and
  `apps/web/tests/ResetPassword.test.tsx` (new — the page had no tests at all)
  pins that the `token` query parameter reaches `POST /auth/reset-password`
  byte for byte. The plain-text alternative deliberately keeps its bare URL —
  a text client has no button to press.

## The bug that was actually making it look bad

`FONT` quoted `Segoe UI` with **double** quotes, and the string templates
concatenate `style="…"` with no escaping. An HTML parser therefore closed the
attribute at `BlinkMacSystemFont,` and read the rest as stray attribute names —
so **every declaration after `font-family` was dropped**: `font-size`, `color`,
`line-height`, `font-weight`, `margin`. Ten elements per transactional email,
rendering as default-serif black text.

Measured before the fix (jsdom, via `getAttribute('style')` + CSSOM):

| template             | styled elements | truncated | h1 font-size | h1 colour       |
| -------------------- | --------------- | --------- | ------------ | --------------- |
| reset                | 28              | **10**    | LOST         | LOST            |
| welcome              | 27              | **10**    | LOST         | LOST            |
| digest (react-email) | 17              | 0         | 22px         | rgb(11, 18, 32) |

The digests were never affected — React escapes attribute values. Single-quoting
the family name is valid CSS and fixes both shells at the source.

**No existing test could have caught this**, and that is the point worth keeping:
every assertion in the email suites matched the raw string, which really does
contain `font-size:20px` — it just never reached a renderer. Two tests in
`apps/api/tests/email-brand.test.ts` now parse the document and read back off the
CSSOM. Both were mutation-checked: restoring the double-quoted stack fails them.

Swept for the same class elsewhere and found none — `apps/api/src/routes/unsubscribe.ts`
already single-quotes its stack, and `share-og.ts` uses SVG presentation attributes.

## The click-through, done once end to end

Because the panel's removal makes the button the only way in, the flow was run
for real rather than reasoned about — 2026-09-17, local stack on non-default
ports (API 3947, web 5947, `WEB_ORIGIN` matched to the latter):

1. `requestPasswordReset` driven with a capturing transport, so the HTML on disk
   was byte-for-byte what the API would have sent, carrying a real 43-character
   token backed by a real `password_reset_tokens` row.
2. Served that file and **clicked the button**. Landed on
   `/reset-password?token=…` with the token intact; set a new password.
3. `POST /auth/login` with the **old** password → **401**; with the **new** one →
   **200**; the token row came back `used_at IS NOT NULL`.

Rendered check confirmed the panel is gone: two anchors in the document (CTA +
footer), no "paste this link", and the URL nowhere in `innerText`.

One trap worth keeping, since it cost a false failure on the first attempt:
**`apps/web/.env.development` outranks `.env.local`** in Vite's precedence
(`.env.[mode]` beats `.env.local`), so overriding `VITE_API_URL` via `.env.local`
silently does nothing and the app keeps calling `localhost:3000`. The symptom is
the page's _generic_ "Something went wrong", not the 400 branch — an
`ERR_CONNECTION_REFUSED` that never reaches the API. Pass it in the shell
instead, exactly as that committed file already documents.

## Not done

- **No real inbox test.** Local `.env` carries only `POSTMARK_INBOUND_SECRET`, so
  `/auth/forgot-password` 503s against the logging stub. Gmail and Outlook dark
  mode are where these break; drop a `POSTMARK_SERVER_TOKEN` into `apps/api/.env`
  and send one to confirm. The click-through above proves the _flow_; it proves
  nothing about deliverability or how a real client renders the card.
- **No preview surface for transactional mail.** The digests have
  `GET /digest/preview` + `DigestPreview`; welcome / reset / share / feedback have
  nothing, so eyeballing one means rendering to a file by hand. A `/dev/emails`
  route listing every template would have made this whole task a two-minute look,
  and would have surfaced the font truncation years earlier. Deliberately out of
  scope here — it is a new product surface, not what was asked.
- **`unsubscribe.ts` still uses the pre-rebrand stone ramp** (`#fafaf9`,
  `#1c1917`, `#e7e5e4`) and no mark. It renders HTML _pages_, not mail, so it is
  outside `packages/email` — but it is the page a reader lands on from a digest,
  and it does not look like the rest.
- ~~The digest's subject/heading mismatch noted in `digest-logos-and-masthead.md`
  ("Your reading digest" vs "Your digest").~~ **Closed 2026-10-09** by
  `fix/digest-email-copy`; see `followups/digest-says-what-arrived.md`.

## Safe resume

```bash
pnpm --filter @nevarro/api exec vitest run email     # 133 tests, no DB needed
pnpm --filter @nevarro/web exec vitest run ResetPassword
pnpm typecheck && pnpm lint && pnpm format:check
```

To look at one, render it and serve the file — there is no preview route:

```ts
renderPasswordResetEmail({
  resetUrl: 'https://nevarroapp.com/reset-password?token=' + 'x'.repeat(43),
  expiresInMinutes: 60,
});
```

Use a 43-character token — that is what `randomBytes(32).toString('base64url')`
produces, and the short fixture token in the tests is not what a real card has to
lay out.
