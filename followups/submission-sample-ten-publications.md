# Ten real signups: what a POST actually does

**Status: Open — 2026-09-01.** Ten forms posted once each to
`probe-signup@in.nevarroapp.com`. Zero confirmations arrived. This file records
why that number does **not** mean "zero signups worked", and what does follow
from it.

## The headline correction

> 0 of 10 confirmations, including all four classified high-confidence ACCEPTED.

**Only one of the ten ever promised a confirmation email.** Reading the pages the
POSTs landed on:

| publication         | landing page says                                            | opt-in     | mail expected? |
| ------------------- | ------------------------------------------------------------ | ---------- | -------------- |
| `nesslabs.com`      | "Thrilled to have you onboard! You've joined our community"  | single     | **no**         |
| `garbageday.email`  | subscribe page, no confirmation language                     | single     | **no**         |
| `lastweekinaws.com` | Gravity Forms default "Thanks for contacting us"             | unknown    | probably not   |
| `pycoders.com`      | "we've sent you a confirmation email. Please click the link" | **double** | **yes**        |

For a single opt-in list, a successful signup produces **no immediate mail at
all** — the next thing that arrives is the next issue, days away on the
publisher's schedule. `nesslabs.com` telling us "you've joined our community" is
the site's own claim that the subscribe succeeded.

So the measurement is not 0/10. It is **0/1**: one publication promised mail
within minutes and did not deliver it. That is one data point, and it has at
least three candidate causes, only one of which is bot filtering.

## Candidate causes for the pycoders silence

1. **Bot filtering** — the ESP accepted the POST and dropped the send.
2. **Spam foldering** — the confirmation reached `admin@nevarroapp.com` and was
   filed as spam.
3. **Forwarding loss.** `probe-signup@in.nevarroapp.com` is a Cloudflare Email
   Routing rule forwarding to `admin@nevarroapp.com`, which is Google Workspace
   (`MX = smtp.google.com`). **Forwarded mail routinely breaks SPF alignment**;
   Cloudflare uses SRS to mitigate it, but transactional mail from an unfamiliar
   ESP, forwarded, arriving at a domain registered **2026-07-05** — two months
   old, no sending reputation — is the profile Gmail is most aggressive about.

The channel was verified with a hand-sent test from a known-good sender. That is
the easy case, not a representative one. **Cause 3 cannot be ruled out from
outside the mailbox**: the Cloudflare Email Routing activity log shows
delivered/dropped per message and settles it.

## What our request looks like on the wire

Independently of the above, the harness is identifiably automated well beyond an
honest User-Agent. It sends **7 headers**; a browser form POST sends roughly
fifteen.

Sent: `Accept`, `Accept-Encoding: identity`, `Content-Length`, `Content-Type`,
`Host`, `Referer`, `User-Agent`.

Missing, and each one is a documented bot heuristic:

- **`Origin`** — absent. Browsers send it on every cross-origin form POST and
  many frameworks check it. Sending it is _correct behaviour_, not a disguise.
- **`Accept-Language`** — absent. Every browser sends one; its absence is among
  the most common single bot signals.
- **`Accept-Encoding: identity`** — a browser sends `gzip, deflate, br`. Asking
  for uncompressed bytes is close to a signature.
- **`Sec-Fetch-*`, `Upgrade-Insecure-Requests`, client hints** — absent.
- **HTTP/1.1 only.** `urllib` cannot speak HTTP/2; browsers and most CDN clients
  do.
- **TLS fingerprint.** Already proven to matter on this project: identical URL,
  identical UA, `python urllib` got a feed and `node fetch` got a Cloudflare
  managed challenge, minutes apart.

**And the timing.** `run_one` POSTs immediately after the GET — form-fill time is
effectively zero. Three of the ten carry anti-spam timing fields we forwarded
verbatim: `_mc4wp_timestamp` (`awealthofcommonsense.com`), `_lt` / `_fp`
(`densediscovery.com`), `gform_unique_id` / `state_1` (`lastweekinaws.com`).
MC4WP compares submit time against its own timestamp and **silently rejects a
sub-second submission while returning 200 and re-rendering the page** — which is
exactly the `UNCLEAR_200` we recorded for that site.

That is a mechanism, not a guess, and it is cheap to fix.

## Where the honest/evasive line sits

Adding `Origin`, `Accept-Language`, real `Accept-Encoding`, and a realistic dwell
time between reading a form and submitting it is **making an honest client behave
like a real client**. None of it claims to be something we are not.

Spoofing a browser `User-Agent`, forging `Sec-CH-UA` client hints, or mimicking a
Chrome TLS fingerprint to defeat bot management is impersonation. We do not do
it, and a publisher whose WAF then refuses us has answered.

The uncomfortable middle is the TLS fingerprint: we cannot look like a browser
without impersonating one, so some publishers are simply unreachable by an honest
automated client. That is a real ceiling on coverage, and it should be stated as
one rather than engineered around.

## What follows for the extractor

**An HTTP response cannot be the success oracle.** Three of ten were
`UNCLEAR_200`, and "accepted" spans genuine success (`nesslabs.com`), promised-
but-unverified (`pycoders.com`), and unknown. A 200 means the POST was _shaped_
correctly. It never means a reader is on a list.

This is the same defect the architecture doc already records for the existing
Substack handler — "treats 2xx as success and has never been observed delivering
an edition". The generic extractor would inherit it and multiply it by 166.

The fix is not to abandon T2. It is that **a derived recipe must carry a verified
state, and an unverified recipe must not report success to a user.** The honest
`VERIFICATION_REQUIRED` handoff already exists for exactly this.

Consequence for sequencing: **probe verification stops being a later phase and
becomes part of building the extractor.** Deriving a recipe and verifying it are
one unit of work, because a recipe nobody verified is a guess with a success
message attached.

## Redo this measurement better

The sample was chosen to span platforms. For measuring _acceptance_ it should
have been chosen to span **double opt-in publications only**, because those are
the only ones that produce a signal inside an hour. A single-opt-in list cannot
be measured this way at all — verifying it means waiting for the next issue,
which is a days-long loop and an argument for the probe mailbox running
continuously rather than as a one-shot test.

## Do not re-post

One POST per publication was the rule and it stands. These ten are spent as
acceptance evidence; anything further about them has to come from the mailbox,
the Cloudflare routing log, or a different publication.
