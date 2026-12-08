# Terms and Privacy name no legal entity

**Status: Open — deliberate, the maintainer's call (2026-10-11)**

An external audit of the live site filed this as item 3: "The terms name no
company, no province or country of governing law, and describe annual billing
and refunds for plans nobody can buy." Its suggested fix was "add the legal
entity (or your name as sole proprietor), a provincial governing law, and
a privacy contact."

## What was done

Two of the three, in `fix/web-terms-governing-law`:

- **Governing law — done.** `apps/web/src/pages/marketing/Terms.tsx` gained a
  `Governing law` / `Droit applicable` section: Ontario, plus the federal law
  applying there, exclusive jurisdiction in the Ontario courts. Ontario was
  chosen on the maintainer's instruction.
  The section carries a consumer carve-out — a forum clause does not actually
  displace a non-waivable consumer-protection right where the reader lives, and
  claiming otherwise would be an unenforceable term.
- **Billing — done.** It had opened with "Paid plans are billed in advance" and
  set out a 14-day annual refund rule, while there is no checkout at all and
  `PLAN_ENFORCEMENT` is zod-transformed to literal `false`. It now leads with
  the beta (nothing collected, nothing charged) and scopes the paid terms to
  "when paid plans open", so the document does not need rewriting in order to
  start charging. The beta paragraph is gated on `BETA`.
- **Privacy contact — already satisfied.** `Privacy.tsx` already gives
  `privacy@nevarroapp.com`, and `Terms.tsx` gives `hello@nevarroapp.com`. Both
  are real addresses (`hello@` is also the `EMAIL_FROM_ADDRESS` default in
  `apps/api/src/config.ts`). No change needed.

## What is still open, and why

**No contracting entity is named in the Terms, and no data controller in the
Privacy policy.** Asked directly, the maintainer chose to leave it unnamed for now. That
is a decision, not an oversight, but it has consequences worth writing down:

- Governing law without a named party is weaker than it looks. The clause says
  which court hears a dispute; it does not say who the counterparty is. "Nevarro"
  is a product name, not a legal person.
- The liability cap ("the amount you paid us in the prior 12 months") caps the
  liability of an unidentified party — and during the beta that amount is $0.
- PIPEDA-style transparency expects an identifiable organisation accountable for
  personal information, with a contact for access and correction requests. There
  is a contact address; there is no named accountable organisation behind it.
- The product takes payment nowhere today, which is what keeps this low-stakes
  for now. **The moment a checkout exists, an unnamed counterparty taking money
  stops being a documentation gap.** Treat shipping billing as the trigger.

## Safe resume

1. Decide the entity: sole proprietor under the maintainer's own name, a registered
   business name, or an incorporated company. (The GitHub org is `Cooksonia-labs`, formerly
   `Clarke-inc`; the trading name is Cooksonia, not a registered company as far as is known.)
2. Name it in two places: the intro paragraph of both `EnglishBody()` and
   `FrenchBody()` in `Terms.tsx`, and a controller line in `Privacy.tsx`.
3. Bump `LAST_UPDATED` in whichever files change (it is a hand-maintained
   constant in each page, not derived).
4. Refresh the `terms-*` / `privacy-*` visual baselines. Note the gotcha in
   `CLAUDE.md`: `test:visual:update` will not refresh a baseline that still
   passes, so delete the PNGs and re-run to force them to be written as missing.

## Also closed by the same audit pass, recorded so they are not re-litigated

Three of the nine audit items were **already fixed in production** and need no
work. Verified by reading what the live site serves, not the source tree:

- **`/privacy` not pre-rendered, stale description, no canonical** — false. It
  serves 18,639 bytes of pre-rendered HTML with its own title, its own
  description, and `<link rel="canonical" href="https://nevarroapp.com/privacy">`.
  Three CI gates cover it (`prerender.mjs`'s own refusal to write,
  `assert-prerendered.mjs`, and `verify-web-routing.sh` against the built image).
- **`robots.txt` is Cloudflare's block plus stray HTML, no `/s/` rule, no
  `Sitemap:`** — false. 200 `text/plain`, 69 lines, carrying `Disallow: /s/`,
  `Disallow: /stack/` and a `Sitemap:` line. The file's own comment describes
  precisely the bug the audit reports, in the past tense, because adding the file
  is what fixed it. (Its claim that Cloudflare still prepends a managed block is
  itself now stale and was corrected — see `fix/web-marketing-copy-honesty`.)
- **Default page description still says "paid newsletters"** — false. Zero
  occurrences in any served page; the current default is "A newsletter reader and
  discovery app…". The retired phrase survives only in a `public-meta.ts` comment
  recording that it was retired.

The lesson worth keeping: the audit was written against a build older than the
one serving, and `scripts/verify-live.sh` — the only check that probes the real
domain rather than a CI-built image — is not wired into CI or any post-deploy
hook. Nothing in the repo would have caught the drift.
