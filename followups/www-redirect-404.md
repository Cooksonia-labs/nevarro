# `www.nevarroapp.com` returns 404 instead of redirecting to the apex

**Status 2026-10-09: step 1 is DONE. Only step 2 remains, and it is one command.**
The ordering hazard below is cleared — the Caddy redirect is deployed and running.
`www` still 404s because nothing claims the hostname yet.

## 2026-10-09 — the precondition is satisfied; this is now a one-liner

Step 1 ("deploy the Caddyfile change") was blocked for a month on dead CI. It landed:
the rule reached `main` via #618 inside the 45-PR backlog merge (`1e5e8175`, deployed
2026-10-07 22:50Z) and is in the image production is serving today (`75922628`).

Verified against the deployed builds, with a negative control so a zero means something:

```bash
for sha in 08e20bb8 1e5e8175 75922628; do            # pre-#618, then the two deployed builds
  printf '%-10s %s\n' "$sha" \
    "$(git show "$sha:apps/web/Caddyfile" | grep -cF 'redir @www https://nevarroapp.com{uri} 301')"
done
# 08e20bb8  0   <- control: rule absent before #618
# 1e5e8175  1
# 75922628  1   <- currently deployed
```

Run that under **bash**. Under zsh, `"$sha:apps/..."` applies the `:a` history modifier and
silently mangles the ref into a nonexistent path — it reports `0` for every SHA, which reads
exactly like "the rule was never deployed". Use `grep -F` too: `{uri}` is an invalid regex
interval to BSD grep, so an unanchored `grep -c` also returns a false `0`. Both traps bit
during this verification before the control caught them.

**So the remaining work is step 2 alone:**

```bash
railway domain www.nevarroapp.com --service web
```

This is now the correct fix, and the "Rejected alternative" section below is **superseded**:
it was written 2026-09-01, before the Caddy 301 existed, when attaching the domain really
would have made `www` serve the app. With the host-matched `redir` live, Caddy 301s instead.
The Cloudflare Redirect Rule is still marginally better long-term (resolves at the edge, costs
no Railway request) but it is no longer required, and **no Cloudflare credential is needed.**

**Blocked on:** the Claude Code permission classifier denies `railway domain` as a production
write (same category as `railway variable set` — see
`memory/feedback_railway_prod_env_writes_denied.md`). Needs the maintainer's hand, not a credential.

After running it, verify with the three commands in "Safe-resume sequence" below — especially
the path-preservation one, since §6 only checks the root and would go green on a redirect that
drops every deep link to the bare apex.

## 2026-09-13: a second route, and an ordering hazard

There is still no Cloudflare credential, so the recommended Redirect Rule below
remains unbuildable. But `railway domain` has full CRUD, which opens the route this
file previously rejected — and the rejection was right about the version it
considered, not about this one.

**Why it was rejected:** attaching `www` to the `web` service would make `www`
_serve the app_, creating two live origins. `verify-live.sh` §6 fails a `200` on
`www` for exactly that reason.

**What changed:** the Caddyfile now carries a host-matched 301, so `www` redirects
rather than serves. §6 accepts 301/308, so this satisfies it rather than trading one
red check for another.

**THE ORDER MATTERS, AND GETTING IT WRONG IS WORSE THAN THE BUG.** Attaching the
domain before the redirect is deployed converts today's 404 into a 200-serving
second origin. So:

1. **Deploy** the Caddyfile change. (Blocked: CI has been `startup_failure` in 0s
   for days and production is frozen.)
2. **Then** `railway domain www.nevarroapp.com --service web`.
3. Then verify with the commands below.

Doing 2 before 1 is the failure mode. Do not.

**Two Caddy facts, measured against a real server, because both are easy to get
wrong from reasoning alone:**

- Position in the Caddyfile does **not** matter. Caddy sorts by its built-in
  directive order and `redir` is ahead of `handle`; the rule still 301s from the
  very end of the block. (I asserted the opposite first and the measurement
  corrected me.)
- Nesting inside a `handle` block **does** break it. With the rule inside
  `handle @spa`, `www/inbox` redirected but `www/pricing` returned **200 and served
  the app**. `apps/web/tests/caddy-www-redirect.test.ts` pins it at site-block level.

The Cloudflare rule below is still the better long-term answer — it resolves at the
edge and costs no Railway request — and should replace this the moment a credential
exists.

---

## Original entry, 2026-09-01

## What's wrong

`CLAUDE.md` (Deployment → Domains) states: _"`www` 301s to the apex"_. It does not.

```
$ curl -sSI https://www.nevarroapp.com/
HTTP/2 404
content-type: application/json
server: cloudflare
x-railway-fallback: true
```

`scripts/verify-live.sh` §6 catches this correctly — it is the one genuine failure in an
otherwise green run (9 passed, 1 failed as of 2026-09-01).

## Why it 404s

- `www.nevarroapp.com` resolves to Cloudflare (`172.64.80.1` — the same proxied IP as the apex),
  so DNS is not the missing piece.
- Cloudflare forwards the request to Railway, but **no Railway service claims the `www`
  hostname**. `railway status --json` shows custom domains on `api` and `search` only; the `web`
  service serves the apex.
- Railway therefore answers with its own fallback 404 — hence `x-railway-fallback: true` and a
  JSON body, not the SPA's branded `NotFound` page.

Effect: anyone typing `www.nevarroapp.com`, and any inbound link using the `www` form, hits a
raw JSON 404. There is no redirect and no branded error.

## The fix (recommended)

A **Cloudflare Redirect Rule** on the `nevarroapp.com` zone:

- **When:** `hostname eq "www.nevarroapp.com"`
- **Then:** static/dynamic redirect → `https://nevarroapp.com` + preserved path, **301**,
  preserve query string.

Do it at Cloudflare rather than Railway because the apex is already proxied through Cloudflare,
so the redirect resolves at the edge and never costs a Railway request.

### Rejected alternative — do not do this

Adding `www.nevarroapp.com` as a second custom domain on the `web` service. That makes `www`
**serve the app** rather than redirect to the apex, which:

- contradicts the documented `www` → apex rule,
- creates two live origins for the same content (duplicate-content SEO), and
- splits cookies: `COOKIE_DOMAIN=nevarroapp.com` is shared, but having two app origins is
  exactly the split-origin situation the single-apex decision was made to avoid.

`verify-live.sh` §6 already treats a `200` on `www` as a **failure** for this reason ("two live
origins split cookies and SEO"), so taking this route would trade one red check for another.

## Safe-resume sequence

1. Cloudflare dashboard → `nevarroapp.com` zone → **Rules → Redirect Rules** → create the rule
   above. (Or the API, with a token carrying `Zone.Rules` edit on this zone.)
2. Confirm the `www` DNS record stays **proxied** (orange cloud) — a DNS-only record bypasses the
   edge and the rule never runs.
3. Verify:

```bash
curl -sS -o /dev/null -w '%{http_code} %{redirect_url}\n' https://www.nevarroapp.com/
# expect: 301 https://nevarroapp.com/

curl -sS -o /dev/null -w '%{http_code} %{url_effective}\n' -L https://www.nevarroapp.com/pricing
# expect: 200 https://nevarroapp.com/pricing   (path preserved, not dropped to /)

bash scripts/verify-live.sh
# expect: 10 passed, 0 failed
```

The path-preservation check matters — a redirect rule that sends everything to the bare apex
silently breaks every deep link, and §6 only checks the root, so it would still go green.

## Related

- `followups/cloudflare-proxy-api-trustproxy.md` — the other open Cloudflare item. Unrelated
  cause, but both are edge config that lives outside the repo.
- `scripts/verify-live.sh` — §6 is the check that surfaces this.
