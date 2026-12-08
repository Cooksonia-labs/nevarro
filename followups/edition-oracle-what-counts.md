# What counts as a delivered edition

> **Status: Decided 2026-09-03.** Written because the classifier was about to
> make this call by accident, and the answer decides when a subscription may
> read `Subscribed` to a reader.

## The rule

`ACTIVE` is written **only** when a real edition has been delivered to the
reader's alias. Nothing else promotes: not an HTTP 2xx, not a followed
confirmation link, not a publisher's "you're subscribed" page.

A **welcome or first-issue email satisfies the oracle only if it carries real
publication content.**

| Message                                                                | Satisfies the oracle | Why                                                                                              |
| ---------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------ |
| Publisher sends editorial content as a consequence of the subscription | **Yes**              | That is the entire claim under test — the reader receives the newsletter                         |
| "Confirm your email", "You're subscribed", "Manage your preferences"   | **No**               | Proves the list accepted the address, which the confirmation already proved. It is transactional |

The distinction is not the word "welcome". A welcome issue containing an actual
essay is an edition. A welcome mail containing a link and a greeting is not.

## The first case decided under this rule

`bitsaboutmoney.com`, 2026-09-03T02:13:49, to
`u-xxxxxxxx+bitsaboutmoney@in.nevarroapp.com`:

```
from      noreply@bitsaboutmoney.com
subject   📫 Confirm your subscription to Bits about Money
auth      pass          classification  discard       score  -5
signals   ['html-ratio:+15', 'personal-reply-to:-20']
List-Unsubscribe: none   List-Id: none
body      483 chars — "You're one tap away from subscribing … please confirm
          your email address with this link: …/members/?token=…"
```

**Verdict: does NOT satisfy the oracle.** Transactional, no list headers, body
is a confirm link. `deliveredToUserId` stayed 0 and the row stayed `VERIFYING`.

Ghost's magic link _is_ its welcome; content arrives on the next publishing
cycle, and this publication is roughly monthly.

## Classifier risk, and what is actually predicted

The confirmation scored **−5**, well under the newsletter threshold. That is
correct for a confirmation, but it is worth being explicit about _why_, because
the same arithmetic will apply to a real edition:

- `personal-reply-to: -20` fired because Ghost sends from a plain `noreply@`
  with no list headers.
- `html-ratio: +15` was the only positive signal.

A genuine Ghost **post** carries `List-Unsubscribe` and `List-Id`, which score
`+40` and `esp-domain` adds more — comfortably over the threshold. So the
misclassification risk (a real edition typed `other`/`discard`) is **predicted
not to materialise**.

**That is a prediction, not a measurement.** It must be checked against the
first real edition. On the same day this was written, an equally confident
prediction — that the Bits about Money name field was not required — was wrong,
and only a screenshot caught it. If a real edition ever scores below the
threshold, that is a finding to report before changing anything, because it
would mean ordinary editions are being discarded too.

## What this forbids

No manufactured oracle, by any path:

- no inserted `newsletter_issues` row,
- no synthesized message fed through ingestion to advance state,
- no `ACTIVE` written by any path except a genuinely delivered edition.

A fixture may prove a component. Only real mail proves the chain.
