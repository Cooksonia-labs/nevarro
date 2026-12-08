# Publisher outreach — draft, not sent

> **Status: Draft awaiting a decision.** Nothing has been sent to anyone. Who gets
> contacted, and when, is the owner's call — it is outward-facing and cannot be
> taken back, so it is not a decision to make on someone's behalf.
>
> Written 2026-09-13 alongside the claim flow (#TBD). The claim flow is not
> deployed yet, so **this cannot be sent as written until it is** — the note
> points at a page that must exist when it arrives.

## Why this note is short and is not a pitch

A directory page nobody knows about generates no relationship and no link. But
the first message a publisher gets from a company that has published a page about
their business sets whether the next one gets read at all.

So it does four things and nothing else: says the page exists, says what it says,
says how to correct it, says how to be removed. The badge is mentioned last and in
one line, because leading with "put our logo on your site" makes the whole note
read as the ask it would then be.

**It does not**: pitch the product, ask them to sign up, ask for a link, offer a
partnership, or imply one exists. Nevarro's own hard limits forbid the last two,
and the first three would make the rest untrustworthy.

---

## The draft

**Subject:** Your newsletter has a page on Nevarro — here's how to change or remove it

> Hi {name or publication},
>
> We run Nevarro, a newsletter reader and directory. We've published a page about
> {publication} at {url}, compiled from public information — your own site and
> your signup page. You didn't ask us to, so I wanted to tell you it exists
> rather than let you find it.
>
> Here's what it currently says:
>
> > {description}
> > Category: {category} · Links to: {signupUrl}
>
> **If anything there is wrong**, reply to this email and we'll fix it, or use
> {correctionUrl}. You don't need an account.
>
> **If you'd rather not be listed at all**, say so and we'll remove it. The page
> will return "410 Gone" and we won't re-add it on a later sync. You don't need to
> prove anything to ask for that — just reply.
>
> If you'd like to manage the page yourself, you can verify you control
> {domain} with a DNS record or an email at that domain: {claimUrl}. Entirely
> optional.
>
> — {sender}, Nevarro
> {replyAddress}

## Rules for whoever sends it

- **Reply-to is a human address someone reads.** A no-reply address on a note
  that says "reply to correct it" is the whole message contradicting itself.
- **One send per publication, ever, unless they reply.** This is a courtesy
  notice, not a sequence. No follow-ups, no "just bumping this".
- **Fill every placeholder from the catalog, not by hand.** `{description}` must
  be the text actually on the page that day. Quoting something different from
  what they will see when they click is worse than not quoting at all.
- **Remove first, ask questions never.** A removal request is honoured on the
  strength of the request. Do not ask them to prove ownership to be taken down —
  verification gates _editing_, not _removal_, and asking would make the opt-out
  theatre.
- **Do not send to a publication that has already opted out.** `OPT_OUT` is the
  check; a note to someone who asked to be removed is the worst possible message.
- **Suppress on reply.** A reply means a human conversation has started and the
  automation stops.

## What must not creep into it

Each of these is a rule from `INDEX.md` or the publisher brief, written here
because the temptation shows up at drafting time:

| Not allowed                   | Why                                                                                          |
| ----------------------------- | -------------------------------------------------------------------------------------------- |
| "featured", "selected", "top" | Implies an editorial endorsement the page does not make                                      |
| Any reader count or rating    | We have neither, and a fabricated number sent to thousands of publishers is a lie with reach |
| "partner", "partnership"      | There isn't one                                                                              |
| Their logo or brand assets    | Not ours to use                                                                              |
| A signup ask                  | Correction and removal must never be gated behind signing up for anything                    |
| "As seen on Nevarro" framing  | Presents our page as something they participated in, before they have                        |

## Sequencing

1. **Do not send before the claim flow is deployed.** The note offers
   `{claimUrl}`; a link to a 404 in the first message is worse than omitting it.
   Removing that paragraph is the alternative if sending sooner matters.
2. **Start with a handful, not the catalogue.** Ten publications, read the
   replies, then decide. The failure mode is discovering the tone is wrong after
   575 people have seen it.
3. **Prefer publications with editorial on file** (the indexable set). Their pages
   say the most, so the note has the most to show — and they are the pages where
   an error would matter most.

## Still open

- **No sending infrastructure is wired for this.** Postmark exists for
  transactional mail; a one-off courtesy notice to third parties is a different
  thing and using the transactional stream for it risks the domain's reputation.
- **No contact addresses are held.** The catalog stores `signupUrl` and `domain`,
  not an editorial contact. Finding addresses is manual work and is itself a
  decision — scraping them would be a poor first impression from a company
  writing to say it published a page about you.
