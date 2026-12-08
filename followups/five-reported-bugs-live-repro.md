# Five reported bugs — live reproduction still outstanding

**Status: Open (code fixes merged; four of five not yet reproduced in production)**

Five features were reported broken on 2026-08-31, hours after the CSP was
promoted to enforcing (#442) and summarize was changed (#443). Both global
suspects were checked first and both are answered. The code defects found on the
way are fixed and merged. **What is not done is loading the four authenticated
surfaces in a browser with a real session**, which is the only way to tell some
of these apart.

## Settled — do not re-investigate

**The CSP is not the cause of any of the five.** Four independent checks:

- `connect-src 'self' https:` is wide open — structurally cannot block the API,
  the search service or PostHog.
- The collector (`POST /csp-report`, logs only, no table) shows **0** `csp
violation` lines. Weak on its own: the log buffer only spans since the last
  container restart, and production has one real user.
- Production loaded in a real browser: React mounted, PostHog `__loaded: true`
  (so **both** hashed inline scripts executed), and a `securitypolicyviolation`
  listener fired **zero** times.
- Cross-origin `fetch` from the page context: `search.nevarroapp.com` → 200,
  `api.nevarroapp.com` → 401 (no session, _not_ blocked). No violations.

The policy stays enforcing and unchanged.

**VAPID is configured.** All three keys are set on `api` and `worker`, and
`GET /push/web/key` returns a real key. Push is not blocked by configuration.

**The search service is healthy.** `/health` → 200,
`{"catalog_size":559,"search_backend":"bm25"}`; `/discover/public?q=ai` returns
12 results. `JWT_SECRET` is byte-identical across `api`/`search`/`worker`,
`WEB_ORIGIN` is `https://nevarroapp.com` on both, `COOKIE_DOMAIN` is the apex,
and search returns `access-control-allow-credentials: true` on the GET and the
preflight. The cross-origin auth path is correctly configured.

**#443 did not break Summarize.** The reader-overlay button was a hardcoded
`showToast('AI summaries are coming soon.')` and never called the API. Now wired.

## The one real configuration gap

**No AI credential exists in production** — no `ANTHROPIC_API_KEY`,
`ANTHROPIC_AUTH_TOKEN` or `GEMINI_API_KEY`, and `INSIGHTS_ENABLED` is unset. The
worker says so at boot:

```
insights disabled (INSIGHTS_ENABLED/API key) queue="insights.generate" enabled=false
```

This is the shared root cause of **#3 Intelligence** and the AI half of
**#5 Summarize**. Both surfaces are now honest without a key and light up on
their own once one is set. Turning them on is a spend decision — nothing in the
merged work requires it.

Also unset: `LIVE_SEARCH_ENABLED` on the search service, so Discover answers from
the 559-item seed catalog only and the live web leg never runs. Not a fault, but
it is why Discover feels thin.

## Still to do — needs a logged-in browser

The Claude Chrome extension was not connected during this session and Playwright
had no production session, so these were not observed live:

1. **Discovery (#1)** — establish which of _absent_ / _disabled_ / _throwing_ the
   report is. The likeliest path: any non-2xx from `GET {SEARCH_BASE}/discover`
   (including a 401 from an expired session) makes the hook throw, and the whole
   list is replaced by `ErrorState "Search is unavailable"` — every button
   vanishes at once, indistinguishable from an outage. If that is what is
   happening, distinguish 401 from a service failure and prompt re-auth.
   The global-pending defect (one subscribe disabled every row) is already fixed,
   but is not confirmed to be the reported symptom.
2. **Push (#4)** — confirm per browser. Chrome desktop should now work end to
   end; check it first, because if Chrome fails the cause is upstream of any
   platform issue. Safari desktop should reach the prompt now the permission
   request precedes the VAPID fetch. Safari iOS needs the site installed to the
   Home Screen — verify the new install guidance appears and that push works
   once installed.
3. **Intelligence (#3)** — confirm it renders the new "isn't switched on yet"
   state rather than looking broken.
4. **Highlight (#5)** — determine which path the report hits: no selection,
   `contentRef` null, or a failing delete. All three now surface a message; only
   the first did before.

## Safe resume

```bash
# 1. Connect the Claude Chrome extension in a Chrome already logged in to
#    nevarroapp.com, then load each surface with the console open.
# 2. Re-check the collector after browsing the authed surfaces — this is the
#    first time the enforcing policy meets logged-in pages under observation:
railway logs --service api --environment production | grep -i "csp violation"
# 3. Confirm the deploy actually shipped (web SKIPS builds for api-only commits):
railway deployment list --service web --environment production --json | jq -r '.[0]'
```

To light up Intelligence and Summarize, set on the `api` **and** `worker`
services: `ANTHROPIC_API_KEY` (or `ANTHROPIC_AUTH_TOKEN`) and
`INSIGHTS_ENABLED=true`. Restart both; the worker line above should flip to
`insight worker armed`.
