# Put `api.` / `search.` behind Cloudflare — needs `trustProxy` raised in the same change

**Status: Open** — deferred deliberately during the domain cutover
(`chore/domain-cutover`, 2026-08-16). The apex is proxied; `api.nevarroapp.com`
and `search.nevarroapp.com` are deliberately **DNS-only**.

## Why it was deferred

`apps/api/src/server.ts` pins `trustProxy` to exactly **one** hop:

```ts
trustProxy: config.NODE_ENV === 'production' ? 1 : false,
```

That one hop is Railway's edge. Cloudflare's proxy adds a second. With the hop
count too low, `request.ip` resolves to the **proxy** rather than the caller —
so every client in the world collapses into a single rate-limit bucket and the
global limiter in `apps/api/src/plugins/rate-limit.ts` trips for everyone at
once, on the first burst from anyone. With it too high, `request.ip` is the
caller's own `X-Forwarded-For` value and IP-keyed limiting is decorative again.
Both failure directions are silent.

`services/search` has the same shape — `_client_ip` was fixed on
`phase-8/11-ddos-hardening` to key on the trusted hop rather than the first
`X-Forwarded-For` entry.

So the change is one line in each service, but the **correct number is an
observation, not a deduction**. Turning the orange cloud on and assuming `2` is
how this breaks. It was left out of the cutover so the site could go live on a
configuration known to be correct.

## What is given up meanwhile

- **No edge/L3-L4 protection on the API** — the expensive surface. This is item
  1 of [`ddos-hardening-loose-ends.md`](ddos-hardening-loose-ends.md), still
  open for the same reason.
- **No `CF-IPCountry` header**, so `GET /geo` (`apps/api/src/routes/geo.ts`)
  returns nothing and public-page locale selection falls through to browser
  language. It already has that fallback, so this degrades rather than breaks.
- Railway's origin hostname is visible in DNS.

## Safe resume sequence

1. With `api.` still DNS-only, add a temporary route (or a `request.log` line on
   an existing one) that echoes the raw `x-forwarded-for` header and
   `request.ip`. Record both from a real external request. That is the baseline.
2. Flip `api.` to proxied in Cloudflare. Hit the same route from the same
   client. **Count the entries in the new `x-forwarded-for`** — the hop count is
   the difference, measured, not assumed.
3. Set `trustProxy` to that number in `apps/api/src/server.ts` and make the
   matching change in the search service's `_client_ip`. Same commit.
4. Verify `request.ip` now equals the real client IP, and that sending a forged
   `X-Forwarded-For: 1.2.3.4` from the client does **not** change it. Both
   directions, or the check proves nothing — a config read-back is not evidence.
5. Confirm rate limiting still keys per-client: two different clients must get
   independent budgets, and one client must still be able to exhaust its own.
6. Remove the temporary echo route.
7. Set SSL/TLS to **Full (strict)** for the proxied hosts if it is not already.

## Related

- [`ddos-hardening-loose-ends.md`](ddos-hardening-loose-ends.md) §1 — the edge
  protection this unblocks.
- `docs/DEPLOYMENT-READINESS.md` §4 — the same caveat in the accepted-risks
  register.
- `docs/DEPLOY.md` §3 — the record table and proxy column.
