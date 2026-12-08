# `/inbox` still has two query params nothing reads

**Status: Open** — the issue deep link was fixed (PR "make the extension and
digest deep links actually open the edition"); these two were found alongside it
and deliberately left.

## What's inert

`apps/web/src/pages/Inbox.tsx` reads exactly one thing from the query string
now: an issue id, which `InboxRoute` redirects to `/issue/:id`. Two other
producers emit params that still land nowhere.

**`/inbox?sender=<id>`** — `apps/web/src/components/issue/EndOfArticle.tsx`
("more from this sender"). This one is **not** the same fix as the issue link:
`setSenderFilter` is a genuine, working Inbox mechanism, so the param can be
honoured properly rather than redirected away. It needs the filter state seeded
from the URL on mount, and a decision about whether changing the filter in the
UI should write back to the URL (it currently doesn't, so a seeded filter and a
clicked filter would behave differently on reload). Real work, not a one-liner.

**`/inbox?gmail_import=…`** — `apps/api/src/routes/gmail.ts` redirects here
after an import. Nothing reads it, so the user gets no confirmation that the
import happened. Probably wants a toast; needs to know what values that param
can take.

## Why they weren't bundled

The issue deep link was a redirect — no new Inbox behaviour. Both of these add
state to a page that already has a lot of it, and `?sender=` in particular
raises a URL-as-state question the inbox has never had to answer. Different
concern, different risk.

## Related

The login return path now carries the interrupted destination
(`?next=`, validated by `apps/web/src/lib/safe-redirect.ts`), so these will work
for a logged-out user once they are wired — that half is already done.
