# Publisher corrections and removals

Nevarro publishes a directory page for every newsletter in
`packages/catalog`. Those pages make public factual claims about other people's
businesses, so every one of them carries a link to
`/publishers/request`, and this is the process behind that link.

**The rule: a publisher who asks to be removed is removed. We do not ask them to
justify it, we do not counter-offer, and we do not require an account.** This
product depends on the goodwill of exactly these people. A discovery layer that
argues with publishers about being listed becomes a grievance, and one publicly
annoyed publisher costs more than every page in the directory is worth.

## What a publisher sees

1. A notice on their publication's page: _"Do you publish X? … If anything here
   is wrong, or you would rather not be listed at all, tell us."_
2. A form at `/publishers/request?publication=<slug>` — correction or removal,
   their email, and a message. No account.
3. A confirmation that a person reads every one, and that a removal takes effect
   at the next deploy.

## What happens on submit

`POST /publisher-requests` (`apps/api/src/routes/publisher-request.ts`):

- Rate-limited per IP (5/hour) via the shared `createFixedWindowLimiter`. This
  is the **only unauthenticated write** in the API.
- Writes a `publisher_requests` row. **The row is the source of truth.**
- Best-effort forwards to `FEEDBACK_INBOX_ADDRESS` with `Reply-To` set to the
  publisher, so answering the notification reaches them. A dead or unconfigured
  mail path is logged and swallowed — it must never turn a stored request into a
  500, or the publisher retries and we collect duplicates.
- Returns `202`.

If `FEEDBACK_INBOX_ADDRESS` is unset, nothing is emailed and the row is the only
record. **Check that variable is set before relying on the inbox**, because
`selectEmailTransport` falls back to a logging stub that resolves as if it sent.

## Actioning a CORRECTION

Fix the underlying data, then reply.

- Wrong description, author, founded year, category → the seed
  (`services/search/data/seed_newsletters.json`), then
  `pnpm --filter @nevarro/catalog sync`. The drift test fails if you edit one and
  not the other.
- Wrong or dead signup URL → same file. `signupUrlResolves` is re-derived from
  `signup_fingerprint.json` on sync; if the URL changed, that measurement is
  stale and should be re-run.
- Something we wrote → `packages/catalog/src/editorial.ts`.
- A claim in the description we cannot source → add a `DESCRIPTION_OVERRIDES`
  entry with the publishable wording **and the reason**, the way
  `the-rundown-ai` and `dezeen` are handled.

## Actioning a REMOVAL

Add the slug to `OPT_OUT` in `packages/catalog/src/editorial.ts`:

```ts
export const OPT_OUT: Record<string, { removedOn: string; reason: string }> = {
  'example-newsletter': {
    removedOn: '2026-09-08',
    reason: 'Publisher asked to be delisted (publisher_requests row cuid…).',
  },
};
```

That one edit removes them from `publications` **at the source**, so they
disappear from the directory index, their category listing, every "related"
list, the sitemap and the pre-render table together. Filtering per-consumer is
how a removed publisher's page survives in three "related" lists.

Then add their URL to the `@gone` matcher in `apps/web/Caddyfile` so it answers
**410 Gone** rather than 404:

```caddyfile
@gone path /newsletter/example-newsletter
handle @gone {
    error 410
}
```

410 rather than 404 is deliberate: it tells search engines the page is
deliberately withdrawn rather than temporarily missing, and it is de-indexed
faster. `Share.revokedAt` already uses 410 for the same meaning.

`apps/web/tests/publisher-opt-out.test.ts` fails if an `OPT_OUT` entry has no
Caddy entry, no date or no recorded reason.

**Never delete an `OPT_OUT` entry.** The catalog is regenerated from the seed,
and removing the entry brings the publication back on the next sync.

Finally: deploy, confirm with `curl -o /dev/null -w '%{http_code}'` that the URL
returns 410, and reply to the publisher saying it is done.

## What we do NOT do

- We do not require a publisher to prove ownership before a **removal**. The
  cost of honouring a fraudulent removal is one missing directory page; the cost
  of refusing a real one is a publisher telling people we would not delist them.
  Corrections that change what a page _asserts_ are worth a sanity check —
  answer the reply-to address and see if it reaches them.
- We do not offer a public status tracker. Same reasoning as product feedback: a
  visible queue is an SLA nobody promised.
- We do not redirect a removed page to the directory index or to a competitor.
  It answers 410 and stops existing.
