# Nevarro Mobile App — Build & Develop Guide

How to run, extend, and ship the Expo app at [`apps/mobile`](../apps/mobile), and how it
reuses the rest of this repo. Grounded in the current code — when in doubt, the files cited
here are the source of truth.

- **Stack:** Expo SDK ~54, React Native 0.81, `expo-router` (file-based routing, typed routes),
  New Architecture **on** (`app.json` → `newArchEnabled: true`), Hermes.
- **App id / scheme:** `com.nevarroapp.mobile`, scheme `nevarro`.

---

## The core idea: the mobile app is mostly _shared_ code

The mobile app is deliberately thin. Almost all behavior comes from the same workspace
packages the web app uses — you write a small React Native screen on top of them.

| Layer                | Where                                                                               | Shared with web? |
| -------------------- | ----------------------------------------------------------------------------------- | ---------------- |
| API client + types   | `@nevarro/api-client` (`createApiClient`, `ApiClient`, all DTOs)                    | Yes, identical   |
| Data/React hooks     | `@nevarro/hooks` (`ApiProvider`, `AuthProvider`, `createQueryClient`, every `useX`) | Yes, identical   |
| Platform glue        | `apps/mobile/src/lib/*` (token storage, push, haptics, theme, swipe prefs)          | No, mobile-only  |
| Screens / navigation | `apps/mobile/app/*` (expo-router)                                                   | No, mobile-only  |

The provider stack in [`app/_layout.tsx`](../apps/mobile/app/_layout.tsx) is the same
`ApiProvider` / `AuthProvider` / `QueryClientProvider` as web — wrapped in
`SafeAreaProvider`, `BottomSheetModalProvider`, and `SwipePrefsProvider`:

```
SafeAreaProvider → BottomSheetModalProvider → QueryClientProvider
  → ApiProvider(createMobileApiClient) → AuthProvider(persistAuthToken) → SwipePrefsProvider
```

**Auth differs from web on purpose.** Web uses an http-only session cookie; mobile sends an
`x-client-type: mobile` header, receives a **bearer token** in the response body, and stores
it in `expo-secure-store`. See [`src/lib/api.ts`](../apps/mobile/src/lib/api.ts):
`createMobileApiClient` builds the shared client with `credentials: 'omit'`,
`getToken: readAuthToken`, and an `onUnauthorized` that clears the `['auth','me']` cache.

---

## Prerequisites

- **Node 20** (`.nvmrc`) and **pnpm**; run `pnpm install` once at the repo root (the mobile
  app resolves the workspace packages from there).
- A way to run the app: **Expo Go** on a physical device (fastest), or the **iOS Simulator**
  (Xcode) / **Android Emulator** (Android Studio).
- The **backend running locally** — the app talks to `http://localhost:3000` by default.

---

## Run it locally

1. **Install:** `pnpm install` (repo root).
2. **Start the backend** the app talks to:
   - `pnpm db:up` (Postgres + Redis), then `pnpm dev:api` (Fastify on `:3000`).
   - For push testing, also run the worker: `pnpm --filter @nevarro/api worker`.
3. **Point the app at your API.** Default is `http://localhost:3000`, read from
   `app.json` → `extra.apiUrl` (see `resolveBaseUrl()` in `src/lib/api.ts`).
   - **Physical device:** `localhost` means the _device_, not your dev machine — set
     `extra.apiUrl` to your machine's LAN IP, e.g. `http://192.168.1.20:3000`.
   - **Android emulator:** use `http://10.0.2.2:3000`. **iOS simulator:** `localhost` works.
4. **Start Expo:** `pnpm --filter @nevarro/mobile start` (or `…start --ios` / `--android`).
   Scan the QR with Expo Go, or press `i` / `a`.
5. **Sign up / log in.** The bearer token is persisted to secure-store; the inbox, reader,
   and settings then run entirely on the shared hooks.

---

## Project layout

```
apps/mobile/
├── app/                          # expo-router routes
│   ├── _layout.tsx               # provider stack (shared @nevarro/hooks)
│   ├── index.tsx                 # entry gate → auth or app
│   ├── (auth)/login.tsx, signup.tsx
│   └── (app)/                    # bottom tabs (Inbox / Settings)
│       ├── (home)/index.tsx          # inbox (native large-title list)
│       ├── (home)/issues/[id].tsx    # reader (WebView + edge zones)
│       └── settings.tsx
├── src/
│   ├── lib/  api.ts (token+client) · push.ts · haptics.ts · elevation.ts
│   │         · swipe-prefs.tsx · theme.ts
│   └── components/  SwipeableRow.tsx · IssueActionsSheet.tsx
├── app.json                      # Expo config (name/slug/scheme, plugins, extra.apiUrl)
├── babel.config.js               # babel-preset-expo
└── tsconfig.json
```

Plugins enabled in `app.json`: `expo-router`, `expo-secure-store`, `expo-notifications`.

---

## Add a feature — the repeatable recipe

Do the data layer **once** in the shared packages, then write a thin RN screen. Maximize
shared code; keep `apps/mobile` files small.

1. **API** (if needed): add the endpoint in `apps/api`, expose it on `@nevarro/api-client`
   (an `ApiClient` method + types), and add a hook in `@nevarro/hooks`.
2. **Screen:** import the shared hook and render React Native primitives.

**Worked example — account username + timezone (PR #140, mobile parity for #137):** the API
(`PUT /auth/username`, `SignupInput.timezone`), the client method (`updateUsername`), and the
hook (`useUpdateUsername`) already existed from the web feature. Mobile needed only two thin
edits, **no new dependencies**:

- `app/(auth)/signup.tsx` — send the device IANA zone via `Intl.DateTimeFormat().resolvedOptions().timeZone`
  in the existing `signup({ … })` call (login-resync already works because `use-auth` is shared).
- `app/(app)/settings.tsx` — a "Username" card calling `useUpdateUsername`, surfacing
  taken (409) / not-allowed (400) errors inline.

That's the model: the heavy lifting lives in shared code; the platform screen is a thin view.

---

## Conventions (match the existing app)

- **Native feel** (see CLAUDE.md → "Mobile (Expo) — native feel"): fire `haptics` (`src/lib/haptics`)
  on actions; swipe actions via `SwipeableRow` + `swipe-prefs`; the action menu is the
  `IssueActionsSheet` bottom sheet; the reader toggles chrome on center-tap and pages on edge
  zones; back the root view with `BRAND_BG` so there's no launch flash.
- **Babel:** `babel.config.js` uses `babel-preset-expo`, which **auto-injects**
  `react-native-worklets/plugin` for Reanimated — **never add that plugin manually** (double
  registration breaks the build).
- **Prefer shared hooks + RN/`Intl` core over new Expo deps.** When you genuinely need an Expo
  API, read the exact v54 docs first (`apps/mobile/AGENTS.md` → https://docs.expo.dev/versions/v54.0.0/).

---

## Verify

Mobile is **eslint-ignored and has no test suite**, so `pnpm lint` / `pnpm test` skip it. The
gate is a typecheck, run from the app dir:

```bash
cd apps/mobile && npx tsc --noEmit -p tsconfig.json
```

Run it before every commit. The manual bar is Expo Go on a device (or a dev build).

---

## Build & ship with EAS (not configured yet)

There is **no `eas.json`** in the repo today, so installable/store builds are a setup step:

1. Install + sign in: `npm i -g eas-cli` (or `npx eas-cli`), `eas login`.
2. `eas build:configure` — creates `eas.json` and an EAS project. Set the resulting
   `extra.eas.projectId` in `app.json` (also **required for push** — the Settings screen warns
   "Expo project id missing — set extra.eas.projectId in app.json").
3. **Production API URL:** override `extra.apiUrl` per build profile (via `eas.json` env) so
   release builds hit the deployed API instead of `localhost`.
4. Cloud builds: `eas build -p ios` / `-p android`. Store submission: `eas submit`.
5. **Push notifications:** with the `projectId` set and `expo-notifications` configured, the
   backend already stores Expo push tokens (`PushToken` model) and the worker sends on new
   editions — no extra mobile work needed beyond enabling the toggle in Settings.

---

## Gotchas

- `localhost` on a **physical device** points at the device, not your dev box → use a LAN IP in
  `extra.apiUrl`.
- **New Architecture is on** — keep native deps New-Arch compatible.
- Auth is **bearer-token via secure-store**, not cookies — don't port web cookie assumptions.
- This repo is often edited by **parallel sessions / multiple terminals**; isolate mobile work
  in a `git worktree` off `origin/main` if the working tree is contested (see CLAUDE.md).
