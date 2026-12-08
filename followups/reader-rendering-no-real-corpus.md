# Reader rendering: the fixes are in, the real-mail corpus is not

**Status: Open** — blocked on real publisher mail, not on code.

The reader-rendering pass (branch `feat/reader-rendering`) fixed the defects that
could be found and measured. What it could not do is screenshot **ten real
stored editions across different platforms**, because this environment contains
no real emailed publisher HTML at all.

## Why the corpus does not exist here

| Source                                                | What is actually there                                                                                                                                                                                                                                    |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `newsletter_issues` (5040 rows, 24 publisher domains) | Every body is `<p>`-only lorem from `prisma/seed-demo.ts:437 bodyHtmlFor` — escaped paragraphs, an `<em>`, a signature. **No tables, no images, no inline styles, no `width="600"`.** Screenshotting ten proves nothing about width, dark mode or images. |
| `apps/api/tests/fixtures/eml/`                        | 3 files, 1.7–1.9 KB — minimal parser stubs, not newsletters                                                                                                                                                                                               |
| `dev/eml-drop/processed/`                             | 5 pipeline probes (Stratechery, ACX, health checks)                                                                                                                                                                                                       |
| `raw_inbound_emails`                                  | 9 rows total, none from a mainstream ESP                                                                                                                                                                                                                  |

**Fetching publishers' public web versions would be the wrong artifact** and was
deliberately rejected. The web version of a newsletter is an ordinary responsive
page; the _emailed_ version is the table-soup chassis with `width="600"`, inline
styles and hardcoded colours. Screenshotting web versions would exercise markup
readers never receive, which is the "audit the path that executes" failure in
reverse.

## What was done instead

The `/dev/reader-fixtures` route now renders **through `sanitizeNewsletterHtml`**,
exactly as the reader does. Before this it rendered `SAMPLE_HTML` raw while
carrying a comment noting that production sanitizes — so every baseline was a
picture of a document no reader sees, and the fixture's `width="600"` tables and
`width="1"` pixels reached the CSS with attributes that never survive in
production. The fixture is the ugly shapes real newsletters send, and the data
table was widened until it genuinely overflows a 390px phone (a table that fits
makes the width assertions vacuous).

Measured, not described: against the previous CSS the reader page was **639px
wide in a 390px viewport**; it is now 390px. `e2e-visual/reader-width.spec.ts`
asserts that by measurement at 390 and 1280, light and dark.

## Safe resume

1. Drop 10 real `.eml` exports into `dev/eml-drop/` (Substack, beehiiv,
   Mailchimp, ConvertKit, a custom ESP, Morning Brew), or point at production R2.
2. Ingest through the real pipeline —
   `pnpm --filter @nevarro/api post-inbound -- --provider postmark --to <addr> --eml <file>` —
   so the bodies pass `sanitizeEmailHtml` and the image proxy exactly as live
   mail does. The dev-drop watcher (`src/dev/eml-watcher.js`) also works.
3. Extend `reader-width.spec.ts` to iterate the stored edition ids instead of the
   single fixture route. The viewport/theme matrix is already there.
4. Authed screenshots need a session fixture — copy the signup `setup` project
   from `playwright.a11y.authed.config.ts`. This is the same gap
   `4.14-a11y-design-qa.md` records for authed visual baselines.

## Known remaining artifact

Publisher **images** with baked-in white backgrounds still read as bright blocks
in dark mode. No sanitizer or stylesheet can reach pixels inside a JPEG or PNG.
Options if it becomes a complaint: a CSS dim filter on images in dark mode
(cheap, slightly dulls legitimate art) or a luminance check in the image proxy
(accurate, costs a decode per image). Not attempted — it needs a real corpus to
judge, which is this same blocker.
