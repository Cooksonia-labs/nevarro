# Digest branding — publisher logos and the accent masthead

**Status: Shipped 2026-09-07** — with two things worth watching and one deliberate omission.

Both digests (daily, and the weekly saved-issues email) now carry the publisher's mark
beside every issue, an accent masthead with the wordmark reversed out, a
`SUN 7 SEP · 8 UNREAD` meta line, and a CTA. Before this the digest — the email a reader
sees most often — was a 15px type wordmark over a flat list, with each newsletter
represented by its name in 12px grey and no call to action at all.

## What was built

- `packages/email/src/templates/IssueRow.tsx` — the shared two-cell row, so the two
  digests cannot drift apart.
- `packages/email/src/monogram.ts` — a hand copy of `apps/web/src/lib/inbox/avatar.ts`
  (`@nevarro/email` is consumed by the API and must not import a web app), converting to
  **hex** because `bgcolor` and Outlook both refuse `hsl()`. Held to the original by
  `apps/api/tests/email-monogram-parity.test.ts`.
- `GET /logo?…&fallback=monogram&name=…` — see below.
- `apps/api/src/services/logo-monogram.ts` — the rasterised chip.
- No schema change. `/logo` is keyed on domain and `NewsletterSender.domain` already existed;
  the digest services just widened their `sender` select and got `apiOrigin` from
  `config.API_PUBLIC_URL`, which already carried a production localhost guard.

## The thing that only showed up by looking at it

The design is that the chip _is_ the fallback: the cell paints the monogram (`bgcolor` the
tint, `alt` the initials) and the logo sits on top, so a blocked image, a 404 and a 429 all
land on the same picture. Rendering it and opening it in a browser showed that the 404 case
does **not** behave like the others — the client draws its own broken-image glyph over the
alt text. It reads as a bug, and it lands on precisely the publications that never get a
logo (`newsletter-logo-coverage.md`: ~6%, `dbweekly.com` and `nodeweekly.com` permanently).

So `/logo` grew a `fallback=monogram` parameter: a caller that cannot act on a 404 gets a
picture of the chip instead. **Everything else still gets the 404** — handing the browser an
initials PNG would defeat `NewsletterLogo`'s own, better fallback — and the two are pinned
by separate tests.

No amount of unit testing would have found this. The HTML was correct; the assertions about
`alt`, `width`, `height` and `bgcolor` all passed. It needed a raster.

## Open — watch these

1. **`/logo` load from mail clients.** The route is IP-keyed at 300/min (asset tier) under a
   600/min global ceiling (`plugins/rate-limit.ts`, `config.ts:118-120`), and Gmail fetches
   every remote image through a shared `googleusercontent` pool — so a digest sweep
   concentrates requests on a handful of IPs rather than spreading them over readers.
   Mitigating: responses are `public, max-age=604800, immutable`, popular domains repeat
   heavily across readers, and a 429 degrades to the monogram like any other failure.
   **The tier was deliberately not changed** — weakening a security control on a prediction
   is worse than the failure it guards against. Watch `rate limit exceeded` warns for
   `/logo` after the first branded send; if they appear, that is the change to make, with
   the measurement in hand.
2. **`fallback=monogram` adds work to a miss.** It rasterises per request rather than
   caching, because the resolver cache is keyed on host while the chip varies with the
   sender name. It is a 128px SVG→PNG and misses are negative-cached upstream, so this
   should be nothing — but it is new work on a public unauthenticated route, so it is worth
   a glance if `/logo` p99 moves.
3. **The initials depend on a font being present in the image.** Text in an SVG is drawn by
   the rasteriser against whatever fonts the container ships. `tests/logo-monogram.test.ts`
   counts ink pixels so a fontless environment fails the suite rather than quietly serving
   plain tinted squares — but that test runs on the CI runner, not inside the deployed API
   image. If chips ever look empty in production, this is the first thing to check.

## Deliberately not done

- ~~**The subject/header copy mismatch.**~~ **Closed 2026-10-09** by
  `fix/digest-email-copy` — the subject moved into `@nevarro/email` as
  `digestEmailSubject` and now counts and names ("12 new issues — Platformer,
  Stratechery and more"), so the competing "Your reading digest" phrase is gone
  rather than restated. See `followups/digest-says-what-arrived.md`.
- **Dark mode.** The email kit is light-only on purpose (`templates/styles.ts` explains why
  a partially-honoured dark stylesheet is worse than none). Unchanged.
- **The logo sweep** (`logo_sweep_enabled`, default `false` in the Python search service)
  still is not on. Turning it on would raise real-logo coverage above today's ~94%, which is
  the single biggest lever on how the digest looks. Untouched here.
