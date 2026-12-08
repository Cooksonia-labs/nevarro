# Probe verification is blocked: subaddressing is off

**Status: Blocked on one Cloudflare setting — 2026-09-01.**

## What happened

Nine publications were posted through the fixed rung-2 client. Four returned
unambiguous acceptance, each promising mail:

| publication              | landing page                                         |
| ------------------------ | ---------------------------------------------------- |
| `deconstructoroffun.com` | "Confirm your email from the message we just sent"   |
| `trapital.co`            | "Your welcome email is on its way"                   |
| `sahilbloom.com`         | "The first email will be hitting your inbox shortly" |
| `devopsish.com`          | redirect echoed the probe address back in the URL    |

**Zero arrived.** All four were addressed `probe-signup+<slug>@in.nevarroapp.com`.

## The cause

Cloudflare Email Routing supports subaddressing, but **it is a setting that must
be switched on**, and it is off by default. From Cloudflare's own docs:

> You can enable subaddressing at **Compute > Email Service > Email Routing >
> Settings**. Once enabled, you can use subaddressing with any of your routing
> rules.

Until that toggle is on, `probe-signup+trapital@in.nevarroapp.com` does **not**
match the `probe-signup@in.nevarroapp.com` rule. With no matching rule and the
catch-all untouched, Email Routing rejects the message at SMTP time.

So the four confirmations were almost certainly **bounced, not lost** — which
also means each publisher saw a hard bounce and may have suppressed the address.

## This does not explain the earlier sample

The first ten-publication sample used the **bare** `probe-signup@` address, which
was verified working by a hand-sent test. `pycoders.com` promised a confirmation
there and none arrived. That silence is still unexplained and remains a separate
open question — spam foldering, or SPF alignment loss on the
Cloudflare → Google Workspace forward.

## The process failure, plainly

The plan said, in as many words: _"First action of the verification step is a
single test send to a plus-tagged address to confirm Cloudflare honours the
tag."_ That test was not run. Nine publisher signups were spent on an unverified
channel instead.

A control was built in — one publication posting to the bare address — but it was
a Substack, all five Substacks were rejected with a 403, and a control that sends
no mail cannot control for anything. The safeguard existed, was substituted for a
weaker one, and the weaker one failed silently.

**Rule for next time: verify the observation channel with something that costs
nothing before spending anything that does.**

## To unblock

1. Enable **subaddressing** (Compute > Email Service > Email Routing > Settings), or
   add a `probe-*@in.nevarroapp.com` routing rule.
2. Check the **Email Routing activity log** — it records delivered/dropped per
   message and will confirm the rejection rather than leaving it inferred.
3. Re-verify with a hand-sent message to `probe-signup+test@in.nevarroapp.com`
   before any further signups.

The four accepted publications are already subscribed as far as the publisher is
concerned; their confirmations simply could not be delivered. They are spent as
verification evidence and must not be re-posted.
