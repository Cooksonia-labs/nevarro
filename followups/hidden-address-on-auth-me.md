# `GET /auth/me` returns the hidden delivery address

**Status: Completed 2026-08-01** — found while building the Subscription
Intelligence Engine (Phase 2), deferred out of that PR because the fix had a
mobile consequence, then fixed on explicit instruction in a follow-up pass.

**Resolution:** option 2 below — the address no longer leaves the server.
`flimsiAddress` dropped from `toUserResponse` and from both `UserResponse`
(API zod) and `AuthUser` (`@nevarro/api-client`); the "Your Nevarro address" card
removed from `apps/mobile/app/(app)/settings.tsx`. The web already didn't show
it, so the only user-visible change is on mobile — consistent with the standing
decision that forwarding is not a user-facing pathway.

`tests/subscription-email-privacy.test.ts` no longer carries a `/auth/me`
exception: it now asserts **no** delivery address of any kind appears in any
response on the route matrix. Three tests that read the address off the register
/me payload were repointed at the database rather than being weakened.

Original write-up below, kept for the audit trail.

---

## What was found

`CLAUDE.md` states the per-user delivery address is "**never shown in the UI** —
email forwarding is not a user-facing pathway", and the web app honours that: the
address was removed from Settings → Profile and the `/dashboard` stub during the
onboarding rework.

The **API** never stopped sending it. `GET /auth/me` → `toUserResponse(user)`
includes `flimsiAddress`, and `UserResponse` in
`packages/api-client/src/types.ts:6` declares it as a required field:

```json
{ "id": "…", "email": "…", "flimsiAddress": "u-xxxxxxxx@in.nevarroapp.com", … }
```

Caught by `apps/api/tests/subscription-email-privacy.test.ts`, which asserts the
address never appears in any response body. That test now carries an explicit
`/auth/me` exception pointing here rather than quietly narrowing its assertion.

## Why it wasn't fixed in that PR

`apps/mobile/app/(app)/settings.tsx:146` **renders it**:

```tsx
{
  user?.flimsiAddress ?? '—';
}
```

So dropping the field from the payload is not a pure hardening change — it
removes a value one client currently displays. That's a product decision about
whether mobile still surfaces a forwarding address at all, which is out of scope
for a subscription-provisioning phase and shouldn't be made as a side effect.

## Severity

**Low.** It is the owner seeing their own address over an authenticated,
`credentials`-scoped request — not another user's. But it is still avoidable
exposure: the value lands in the browser's JS heap, the React Query cache
(`['auth','me']`), devtools, and anything that serialises client state into an
error report. The address is functionally a shared secret — anyone holding it can
post mail into that user's inbox — so the smaller its blast radius, the better.

Note this is the _bare_ address only. The per-source ingest aliases added in
Phase 2 (`Subscription.ingestAddress`) are never serialised anywhere, which the
same test enforces unconditionally.

## How to resolve

1. Decide whether the mobile Settings screen should still show a delivery
   address. The web's answer has been "no" since the onboarding rework.
2. If no: drop `flimsiAddress` from `toUserResponse` in
   `apps/api/src/routes/auth.ts`, remove it from `UserResponse` in
   `packages/api-client/src/types.ts`, and delete the mobile Settings row.
3. Tighten `subscription-email-privacy.test.ts` — delete the `/auth/me`
   exception in `exposes the bare delivery address on /auth/me only` and make it
   assert `toBe(false)` for every route.
4. If yes (mobile keeps it): leave as-is and record the rationale here, since the
   test is already pinned to the current behaviour.
