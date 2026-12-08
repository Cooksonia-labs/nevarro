# Design QA — Task 4.14

A human pass, not an automated one. Rate every screen **1–5** on each axis.
**Anything below 4 → open a follow-up ticket** (add it to `followups/` and link
it in the row). Scores are intentionally blank — fill them in while clicking
through the running app (`pnpm dev`, light **and** dark).

## Rubric (1–5)

- **Clarity** — Is the screen's purpose and primary action obvious in 2 seconds?
- **Hierarchy** — Does the eye land on the right thing first; is emphasis earned?
- **Consistency** — Same spacing/type/tokens/components as the rest of the app?
- **Personality** — Does it feel like Flimsi (financial-leaning-editorial, warm
  neutrals, restrained), not a generic template?

5 = exemplary · 4 = solid, ship it · 3 = noticeable issues · 2 = rework · 1 = broken.

## Screens

| #   | Screen             | Route              | Clarity | Hierarchy | Consistency | Personality | Notes / follow-up |
| --- | ------------------ | ------------------ | :-----: | :-------: | :---------: | :---------: | ----------------- |
| 1   | Landing            | `/landing`         |         |           |             |             |                   |
| 2   | Pricing            | `/pricing`         |         |           |             |             |                   |
| 3   | Privacy            | `/privacy`         |         |           |             |             |                   |
| 4   | Terms              | `/terms`           |         |           |             |             |                   |
| 5   | Login              | `/login`           |         |           |             |             |                   |
| 6   | Signup             | `/signup`          |         |           |             |             |                   |
| 7   | 404 / Not found    | `*`                |         |           |             |             |                   |
| 8   | Public share view  | `/s/:token`        |         |           |             |             |                   |
| 9   | Onboarding         | `/onboarding`      |         |           |             |             |                   |
| 10  | Inbox              | `/inbox`           |         |           |             |             |                   |
| 11  | Reading view       | `/issue/:id`       |         |           |             |             |                   |
| 12  | Stats              | `/stats`           |         |           |             |             |                   |
| 13  | Stats (advanced)   | `/stats/advanced`  |         |           |             |             |                   |
| 14  | Subscriptions      | `/subscriptions`   |         |           |             |             |                   |
| 15  | Recommendations    | `/recommendations` |         |           |             |             |                   |
| 16  | Settings (index)   | `/settings`        |         |           |             |             |                   |
| 17  | Settings (digest)  | `/settings/digest` |         |           |             |             |                   |
| 18  | Dashboard          | `/dashboard`       |         |           |             |             |                   |
| 19  | Admin editorial    | `/admin/editorial` |         |           |             |             |                   |
| 20  | Components gallery | `/dev/components`  |         |           |             |             |                   |

## Done when

- Every row scored on all four axes.
- No cell below 4 (or a linked follow-up exists for each one that is).
- Re-checked in both light and dark.

> Accessibility (axe + contrast + Lighthouse) and visual regression are covered
> by automation — see the "Accessibility & contrast (Task 4.14)" section in
> `CLAUDE.md`. This sheet is purely the subjective craft pass.
