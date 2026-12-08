# Privacy policy says things the product does not do

> **Status: Open.** Found while checking the Terms for the open-source release
> (2026-12-08). The Terms were corrected; the Privacy page was not changed,
> because rewriting a privacy policy, and in particular its processor list, is
> the operator's decision. None of these were introduced by the release — the
> page was already live saying them.

`apps/web/src/pages/marketing/Privacy.tsx` (English and French, last updated
2026-05-30). Each line below was checked against the code:

| The page says                                                   | What is true                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hosting runs on Fly.io                                          | The services run on Railway (`docs/DEPLOY.md`); nothing in the repo deploys to Fly.io.                                                                                                                                                                                |
| "If you connect a card statement (Plaid)…"                      | Plaid is not live: Settings shows it disabled, labelled coming soon.                                                                                                                                                                                                  |
| "Export your data … from Settings → Danger Zone"                | There is no export there. Danger Zone has Sign out, Sign out everywhere and Delete account.                                                                                                                                                                           |
| "Account deletion removes your data within 30 days"             | Deletion is immediate: `DELETE /auth/me` deletes the user row and the cascade takes owned data in the same request.                                                                                                                                                   |
| Account stores "email and a hashed password"                    | Also username, avatar, timezone and interests; OAuth accounts have no password.                                                                                                                                                                                       |
| Third-party processors: Postmark, Cloudflare R2, hosting, Plaid | Not listed: PostHog (web analytics, when `VITE_POSTHOG_KEY` is set), Postmark for **outbound** mail (digests, resets), and — where configured — Sentry, the AI provider (`AI_PROVIDER`: newsletter text is sent to it for summaries, Ask and insights) and Typesense. |

## To decide

- Which optional processors production actually has configured (Sentry, the AI
  provider, Typesense): list exactly those.
- Whether the AI provider's handling of newsletter text needs its own sentence
  next to "we don't mine the text of your newsletters to train external models".
- Whether to add a data export, or drop the claim.

## Safe-resume sequence

1. Confirm the production processor list from the Railway variables.
2. Rewrite the English body, then the French courtesy translation; bump
   `LAST_UPDATED`.
3. `pnpm --filter @nevarro/web test` (`legal-pages.test.tsx` covers the page).

Related: [`legal-entity-unnamed.md`](legal-entity-unnamed.md) — neither page
names a contracting entity or data controller.
