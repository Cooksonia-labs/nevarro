# Newsletter-Value Popup — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a user is on a newsletter's website or has one open in Gmail, show a quick verdict (subscribed / new / cheaper / better-value) via a toast + extension badge, using only a domain or sender address sent to a new API endpoint.

**Architecture:** Content scripts in `apps/extension` detect a `domain` (newsletter sites) or `senderEmail` (Gmail) and message the background worker; the worker (with the stored bearer token, throttled) calls `POST /extension/verdict`; the API composes the existing subscription/alternatives/recommendation services into a verdict; the worker sets the action badge and tells the content script to render a toast.

**Tech Stack:** Fastify + Prisma + zod (API), `@nevarro/api-client`, MV3 extension (TS + Vite), Vitest.

Spec: `docs/superpowers/specs/2026-06-09-newsletter-value-popup-design.md`.

---

### Task 1: API — verdict service

**Files:**

- Create: `apps/api/src/services/extension-verdict.ts`
- Test: `apps/api/tests/extension-verdict.test.ts`

The service resolves a `{ domain }` or `{ senderEmail }` signal to a verdict by composing existing logic. Read these first to match exact signatures:
`apps/api/src/services/` (subscription, alternatives, recommendation services) and how `apps/api/src/routes/alternatives.ts` + `subscriptions.ts` call them.

- [ ] **Step 1: Write failing tests** (`apps/api/tests/extension-verdict.test.ts`)

```ts
import { describe, expect, it, beforeEach } from 'vitest';
import { resetDb, makeUser, makeSender, subscribe } from './helpers/db'; // follow existing test-db helper pattern
import { computeVerdict } from '../src/services/extension-verdict.js';
import { prisma } from '../src/db.js';

describe('computeVerdict', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('returns "none" for an unknown domain', async () => {
    const user = await makeUser();
    const v = await computeVerdict({ prisma }, user.id, {
      kind: 'site',
      domain: 'unknown.example',
    });
    expect(v.kind).toBe('none');
  });

  it('returns "subscribed" when the user already subscribes to the sender', async () => {
    const user = await makeUser();
    const sender = await makeSender({
      domain: 'stratechery.com',
      fromEmail: 'ben@stratechery.com',
      costCents: 1200,
    });
    await subscribe(user.id, sender.id);
    const v = await computeVerdict({ prisma }, user.id, {
      kind: 'site',
      domain: 'stratechery.com',
    });
    expect(v.kind).toBe('subscribed');
    expect(v.newsletter?.name).toBe(sender.fromName);
  });

  it('returns "new" for a known sender the user does not subscribe to (no cheaper/better alt)', async () => {
    const user = await makeUser();
    await makeSender({
      domain: 'platformer.news',
      fromEmail: 'casey@platformer.news',
      costCents: 1000,
    });
    const v = await computeVerdict({ prisma }, user.id, {
      kind: 'mail',
      senderEmail: 'casey@platformer.news',
    });
    expect(v.kind).toBe('new');
  });
});
```

- [ ] **Step 2: Run tests to confirm they fail**

Run: `pnpm --filter @nevarro/api exec vitest run extension-verdict`
Expected: FAIL ("computeVerdict is not a function").

- [ ] **Step 3: Implement the service**

```ts
// apps/api/src/services/extension-verdict.ts
import type { PrismaClient } from '@prisma/client';

export interface VerdictSignal {
  kind: 'site' | 'mail';
  domain?: string;
  senderEmail?: string;
}

export interface Verdict {
  kind: 'subscribed' | 'new' | 'cheaper' | 'better-value' | 'none';
  newsletter?: { id: string; name: string; domain: string; costCents: number | null };
  alternative?: { id: string; name: string; costCents: number | null; reason: string };
  monthlySavingsCents?: number;
}

export interface VerdictDeps {
  prisma: PrismaClient;
}

export async function computeVerdict(
  deps: VerdictDeps,
  userId: string,
  signal: VerdictSignal,
): Promise<Verdict> {
  const { prisma } = deps;

  // 1. Resolve the signal to a NewsletterSender.
  const sender = await resolveSender(prisma, signal);
  if (!sender) return { kind: 'none' };

  const newsletter = {
    id: sender.id,
    name: sender.fromName,
    domain: sender.domain,
    costCents: sender.costCents,
  };

  // 2. Already subscribed?
  const sub = await prisma.subscription.findFirst({
    where: { userId, senderId: sender.id, status: 'ACTIVE' },
  });
  if (sub) return { kind: 'subscribed', newsletter };

  // 3. Cheaper same-category alternative? (compose the existing alternatives service)
  const cheaper = await findCheaperAlternative(prisma, userId, sender);
  if (cheaper) {
    return {
      kind: 'cheaper',
      newsletter,
      alternative: {
        id: cheaper.id,
        name: cheaper.fromName,
        costCents: cheaper.costCents,
        reason: 'same category, lower cost',
      },
      monthlySavingsCents: (sender.costCents ?? 0) - (cheaper.costCents ?? 0),
    };
  }

  // 4. Better fit for the user's interests? (compose the existing recommendation service)
  const better = await findBetterValue(prisma, userId, sender);
  if (better) {
    return {
      kind: 'better-value',
      newsletter,
      alternative: {
        id: better.id,
        name: better.fromName,
        costCents: better.costCents,
        reason: 'better fit for your interests',
      },
    };
  }

  // 5. Known sender the user lacks → new.
  return { kind: 'new', newsletter };
}

async function resolveSender(prisma: PrismaClient, signal: VerdictSignal) {
  if (signal.kind === 'mail' && signal.senderEmail) {
    return prisma.newsletterSender.findUnique({
      where: { fromEmail: signal.senderEmail.toLowerCase() },
    });
  }
  if (signal.kind === 'site' && signal.domain) {
    return prisma.newsletterSender.findFirst({ where: { domain: signal.domain.toLowerCase() } });
  }
  return null;
}

// NOTE for implementer: prefer reusing the real alternatives/recommendation services.
// These are minimal, dependency-light stand-ins that satisfy the spec's ordering;
// swap to the existing service calls if their signatures fit.
async function findCheaperAlternative(
  prisma: PrismaClient,
  _userId: string,
  sender: { id: string; domain: string; category: string | null; costCents: number | null },
) {
  if (sender.costCents == null || !sender.category) return null;
  return prisma.newsletterSender.findFirst({
    where: {
      id: { not: sender.id },
      category: sender.category,
      costCents: { lt: sender.costCents },
    },
    orderBy: { costCents: 'asc' },
  });
}

async function findBetterValue(_prisma: PrismaClient, _userId: string, _sender: unknown) {
  return null; // wire to the recommendation service in a fast-follow; spec allows "new" fallback.
}
```

- [ ] **Step 4: Run tests to confirm they pass**

Run: `pnpm --filter @nevarro/api exec vitest run extension-verdict`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/services/extension-verdict.ts apps/api/tests/extension-verdict.test.ts
git commit -m "feat(api): add extension verdict service"
```

---

### Task 2: API — `POST /extension/verdict` route

**Files:**

- Create: `apps/api/src/routes/extension.ts`
- Modify: `apps/api/src/server.ts` (register the route, follow the `app.register(...Routes(...))` pattern used for the other routes)
- Test: `apps/api/tests/extension-route.test.ts`

- [ ] **Step 1: Write failing route test** (mirror an existing authed route test, e.g. `tests/clips.test.ts`)

```ts
import { describe, expect, it } from 'vitest';
import { buildTestServer, authedHeaders } from './helpers/test-server'; // existing helper
import { makeSenderViaApi } from './helpers/db';

describe('POST /extension/verdict', () => {
  it('401s without a token', async () => {
    const app = await buildTestServer();
    const res = await app.inject({
      method: 'POST',
      url: '/extension/verdict',
      payload: { kind: 'site', domain: 'x.com' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('returns a verdict for an authed user', async () => {
    const app = await buildTestServer();
    const headers = await authedHeaders(app); // signs up + extension token
    const res = await app.inject({
      method: 'POST',
      url: '/extension/verdict',
      headers,
      payload: { kind: 'site', domain: 'unknown.example' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().kind).toBe('none');
  });

  it('422s on a bad payload', async () => {
    const app = await buildTestServer();
    const headers = await authedHeaders(app);
    const res = await app.inject({
      method: 'POST',
      url: '/extension/verdict',
      headers,
      payload: { kind: 'bogus' },
    });
    expect(res.statusCode).toBe(400);
  });
});
```

- [ ] **Step 2: Run to confirm fail**

Run: `pnpm --filter @nevarro/api exec vitest run extension-route`
Expected: FAIL (route 404s).

- [ ] **Step 3: Implement route + register**

```ts
// apps/api/src/routes/extension.ts
import type { PrismaClient } from '@prisma/client';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { computeVerdict } from '../services/extension-verdict.js';

const VerdictBody = z
  .object({
    kind: z.enum(['site', 'mail']),
    domain: z.string().min(1).max(255).optional(),
    senderEmail: z.string().email().max(320).optional(),
  })
  .refine((b) => (b.kind === 'site' ? !!b.domain : !!b.senderEmail), {
    message: 'site requires domain; mail requires senderEmail',
  });

export function extensionRoutes(opts: { prisma: PrismaClient }): FastifyPluginAsync {
  return async (app) => {
    app.post('/extension/verdict', async (request) => {
      const user = request.requireUser();
      const body = VerdictBody.parse(request.body);
      return computeVerdict({ prisma: opts.prisma }, user.id, body);
    });
  };
}
```

In `apps/api/src/server.ts`, next to the other `app.register(...)` calls:

```ts
import { extensionRoutes } from './routes/extension.js';
// ...
await app.register(extensionRoutes({ prisma }));
```

- [ ] **Step 4: Run to confirm pass**

Run: `pnpm --filter @nevarro/api exec vitest run extension-route`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/api/src/routes/extension.ts apps/api/src/server.ts apps/api/tests/extension-route.test.ts
git commit -m "feat(api): add POST /extension/verdict route"
```

---

### Task 3: api-client — `getVerdict()`

**Files:**

- Modify: `packages/api-client/src/client.ts` (add the method to the `ApiClient` interface + the returned object — follow the existing `createClipByUrl` shape)
- Test: `packages/api-client/tests/client.test.ts` (if one exists; else add a focused test)

- [ ] **Step 1: Add types + method**

```ts
// in the ApiClient interface
getVerdict(signal: VerdictSignal): Promise<Verdict>;

// types (export from the package)
export interface VerdictSignal { kind: 'site' | 'mail'; domain?: string; senderEmail?: string }
export interface Verdict {
  kind: 'subscribed' | 'new' | 'cheaper' | 'better-value' | 'none';
  newsletter?: { id: string; name: string; domain: string; costCents: number | null };
  alternative?: { id: string; name: string; costCents: number | null; reason: string };
  monthlySavingsCents?: number;
}

// in createApiClient's returned object
getVerdict: (signal) => request<Verdict>('/extension/verdict', { method: 'POST', body: JSON.stringify(signal) }),
```

- [ ] **Step 2: Typecheck**

Run: `pnpm --filter @nevarro/api-client exec tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add packages/api-client/src/client.ts
git commit -m "feat(api-client): add getVerdict()"
```

---

### Task 4: Extension — settings + detection helpers (pure, tested)

**Files:**

- Modify: `apps/extension/src/lib/storage.ts` (add feature settings)
- Create: `apps/extension/src/lib/detect.ts`
- Test: `apps/extension/tests/detect.test.ts`

- [ ] **Step 1: Add settings fields** (`storage.ts`, extend `StoredSettings`)

```ts
export interface StoredSettings {
  apiBaseUrl: string;
  verdictEnabled: boolean; // master switch (default true)
  verdictSites: boolean; // newsletter sites (default true)
  verdictWebmail: boolean; // Gmail (default true)
}
// update DEFAULT used in getSettings():
return (
  raw ?? {
    apiBaseUrl: DEFAULT_API_BASE_URL,
    verdictEnabled: true,
    verdictSites: true,
    verdictWebmail: true,
  }
);
```

- [ ] **Step 2: Write failing tests** (`apps/extension/tests/detect.test.ts`)

```ts
import { describe, expect, it } from 'vitest';
import { registrableDomain, isKnownNewsletterSite, gmailSenderFromDoc } from '../src/lib/detect';

describe('registrableDomain', () => {
  it('strips subdomain + www', () => {
    expect(registrableDomain('https://www.stratechery.com/2024/x')).toBe('stratechery.com');
    expect(registrableDomain('https://casey.substack.com/p/y')).toBe('casey.substack.com');
  });
});

describe('isKnownNewsletterSite', () => {
  it('matches known platforms', () => {
    expect(isKnownNewsletterSite('casey.substack.com')).toBe(true);
    expect(isKnownNewsletterSite('foo.beehiiv.com')).toBe(true);
    expect(isKnownNewsletterSite('example.com')).toBe(false);
  });
});

describe('gmailSenderFromDoc', () => {
  it('reads the open message From email', () => {
    document.body.innerHTML = '<span email="ben@stratechery.com">Ben</span>';
    expect(gmailSenderFromDoc(document)).toBe('ben@stratechery.com');
  });
  it('returns null when none open', () => {
    document.body.innerHTML = '<div>no email</div>';
    expect(gmailSenderFromDoc(document)).toBeNull();
  });
});
```

- [ ] **Step 3: Run to confirm fail**

Run: `pnpm --filter @nevarro/extension exec vitest run detect`
Expected: FAIL.

- [ ] **Step 4: Implement `detect.ts`**

```ts
// apps/extension/src/lib/detect.ts
const KNOWN_SUFFIXES = [
  '.substack.com',
  '.beehiiv.com',
  '.ghost.io',
  '.kit.com',
  '.convertkit.com',
];

export function registrableDomain(url: string): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return host || null;
  } catch {
    return null;
  }
}

export function isKnownNewsletterSite(host: string): boolean {
  return KNOWN_SUFFIXES.some((s) => host.endsWith(s));
}

// Gmail renders the open message's sender with an `email` attribute on the name span.
export function gmailSenderFromDoc(doc: Document): string | null {
  const el = doc.querySelector('span[email], [data-hovercard-id*="@"]');
  const email = el?.getAttribute('email') ?? el?.getAttribute('data-hovercard-id');
  return email && email.includes('@') ? email.toLowerCase() : null;
}

// In-session throttle: one verdict per key.
const seen = new Set<string>();
export function shouldQuery(key: string): boolean {
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}
```

- [ ] **Step 5: Run to confirm pass + commit**

Run: `pnpm --filter @nevarro/extension exec vitest run detect`
Expected: PASS.

```bash
git add apps/extension/src/lib/storage.ts apps/extension/src/lib/detect.ts apps/extension/tests/detect.test.ts
git commit -m "feat(extension): newsletter detection helpers + verdict settings"
```

---

### Task 5: Extension — content-script detectors + verdict toast

**Files:**

- Modify: `apps/extension/src/content.ts`

- [ ] **Step 1: Add a `flimsi:verdict` message type + a verdict toast, and run detection on load + SPA changes**

Append to `content.ts` (reuse the existing `showToast` for the link-clip case; add a richer verdict toast):

```ts
import {
  registrableDomain,
  isKnownNewsletterSite,
  gmailSenderFromDoc,
  shouldQuery,
} from './lib/detect.js';

interface VerdictToastMessage {
  type: 'flimsi:verdict-toast';
  title: string;
  body: string;
  href?: string;
}

// extend IncomingMessage union with VerdictToastMessage and handle it:
//   if (message.type === 'flimsi:verdict-toast') { showVerdictToast(message); sendResponse({ok:true}); return false; }

function showVerdictToast(m: VerdictToastMessage): void {
  const prev = document.getElementById('flimsi-verdict');
  if (prev) prev.remove();
  const el = document.createElement('div');
  el.id = 'flimsi-verdict';
  el.style.cssText =
    'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:320px;background:#0f172a;color:#f8fafc;padding:12px 14px;border-radius:10px;font:13px/1.45 -apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.3)';
  const h = document.createElement('div');
  h.textContent = m.title;
  h.style.cssText = 'font-weight:600;margin-bottom:2px';
  const b = document.createElement('div');
  b.textContent = m.body;
  b.style.cssText = 'color:#cbd5e1';
  el.append(h, b);
  if (m.href) {
    const a = document.createElement('a');
    a.href = m.href;
    a.target = '_blank';
    a.rel = 'noreferrer';
    a.textContent = 'Open in Flimsi';
    a.style.cssText =
      'display:inline-block;margin-top:8px;color:#93a4fa;font-weight:600;text-decoration:underline';
    el.append(a);
  }
  const x = document.createElement('button');
  x.textContent = '×';
  x.setAttribute('aria-label', 'Dismiss');
  x.style.cssText =
    'position:absolute;top:6px;right:8px;background:none;border:0;color:#94a3b8;font-size:16px;cursor:pointer';
  x.onclick = () => el.remove();
  el.append(x);
  document.body.appendChild(el);
}

function detect(): void {
  const host = registrableDomain(location.href);
  if (location.hostname === 'mail.google.com') {
    const sender = gmailSenderFromDoc(document);
    if (sender && shouldQuery(`mail:${sender}`))
      chrome.runtime.sendMessage({ type: 'flimsi:detect', kind: 'mail', senderEmail: sender });
    return;
  }
  if (host && isKnownNewsletterSite(host) && shouldQuery(`site:${host}`)) {
    chrome.runtime.sendMessage({ type: 'flimsi:detect', kind: 'site', domain: host });
  }
}

// Run on load; on Gmail, re-run when the open message changes.
detect();
if (location.hostname === 'mail.google.com') {
  const mo = new MutationObserver(() => detect());
  mo.observe(document.body, { subtree: true, childList: true });
}
```

- [ ] **Step 2: Typecheck**

Run: `pnpm --filter @nevarro/extension exec tsc --noEmit`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add apps/extension/src/content.ts
git commit -m "feat(extension): detect newsletters + render verdict toast"
```

---

### Task 6: Extension — background worker verdict handling

**Files:**

- Modify: `apps/extension/src/background.ts`

- [ ] **Step 1: Handle `flimsi:detect`, call the API, set badge, send the toast**

```ts
import { getSettings } from './lib/storage.js';

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === 'flimsi:detect') {
    void handleDetect(msg, sender.tab?.id);
  }
  return false;
});

async function handleDetect(
  msg: { kind: 'site' | 'mail'; domain?: string; senderEmail?: string },
  tabId: number | undefined,
): Promise<void> {
  const settings = await getSettings();
  if (!settings.verdictEnabled) return;
  if (msg.kind === 'site' && !settings.verdictSites) return;
  if (msg.kind === 'mail' && !settings.verdictWebmail) return;
  const auth = await getAuth();
  if (!auth) return;

  try {
    const client = await buildClient();
    const v = await client.getVerdict(msg);
    if (v.kind === 'none' || v.kind === 'subscribed') {
      if (tabId !== undefined && v.kind === 'subscribed') await setBadge(tabId, 'ON');
      return;
    }
    await setBadge(tabId, '•');
    const inbox = `${settings.apiBaseUrl.replace(/\/$/, '')}/inbox`;
    if (tabId !== undefined) {
      const { title, body } = renderVerdict(v);
      await chrome.tabs.sendMessage(tabId, {
        type: 'flimsi:verdict-toast',
        title,
        body,
        href: inbox,
      });
    }
  } catch {
    // silent — never interrupt the user on failure
  }
}

function renderVerdict(v: import('@nevarro/api-client').Verdict): { title: string; body: string } {
  const dollars = (c?: number) => `$${((c ?? 0) / 100).toFixed(2)}`;
  if (v.kind === 'cheaper')
    return {
      title: 'Cheaper option',
      body: `${v.alternative?.name} saves ${dollars(v.monthlySavingsCents)}/mo vs ${v.newsletter?.name}.`,
    };
  if (v.kind === 'better-value')
    return {
      title: 'Better value for you',
      body: `${v.alternative?.name} — ${v.alternative?.reason}.`,
    };
  return { title: 'New to you', body: `${v.newsletter?.name} isn't in your Flimsi yet.` };
}

async function setBadge(tabId: number | undefined, text: string): Promise<void> {
  if (tabId === undefined) return;
  await chrome.action.setBadgeText({ tabId, text });
  await chrome.action.setBadgeBackgroundColor({ tabId, color: '#3a4dd0' });
}
```

- [ ] **Step 2: Typecheck + commit**

Run: `pnpm --filter @nevarro/extension exec tsc --noEmit`
Expected: PASS.

```bash
git add apps/extension/src/background.ts
git commit -m "feat(extension): verdict worker (token, throttle, badge, toast)"
```

---

### Task 7: Extension — manifest host scoping for Gmail

**Files:**

- Modify: `apps/extension/manifest.json`

- [ ] **Step 1: Ensure Gmail is covered + badge usable**

The existing `content_scripts` already match `<all_urls>` (covers newsletter sites and `mail.google.com`). Confirm `host_permissions` includes the API origin if `getVerdict` needs it cross-origin (it already lists `<all_urls>`). No manifest change is required for MVP beyond confirming this; if `<all_urls>` is later tightened, add `"https://mail.google.com/*"` and the API origin explicitly. Document this in the PR description.

- [ ] **Step 2: Commit (if changed)**

```bash
git add apps/extension/manifest.json
git commit -m "chore(extension): confirm manifest host scope for verdict"
```

---

### Task 8: Extension — Options toggles + action popup verdict

**Files:**

- Modify: `apps/extension/src/options/Options.tsx` (three switches: enabled / sites / webmail, persisted via `setSettings`)
- Modify: `apps/extension/src/popup/Popup.tsx` (on open, query the active tab's last verdict from the worker via a `flimsi:last-verdict` message and show it + a CTA)

- [ ] **Step 1: Add the Options switches** (follow the existing Options form pattern; bind to the new `StoredSettings` fields via `getSettings`/`setSettings`).

- [ ] **Step 2: Add a worker `flimsi:last-verdict` cache** (store the last verdict per tabId in `background.ts` memory; respond to the popup's query) and render it in `Popup.tsx`.

- [ ] **Step 3: Typecheck both, commit**

Run: `pnpm --filter @nevarro/extension typecheck`
Expected: PASS.

```bash
git add apps/extension/src/options/Options.tsx apps/extension/src/popup/Popup.tsx apps/extension/src/background.ts
git commit -m "feat(extension): options toggles + popup verdict detail"
```

---

### Task 9: Verify end-to-end + open PR

- [ ] **Step 1: Gates**

Run: `pnpm --filter @nevarro/api test && pnpm --filter @nevarro/extension typecheck && pnpm --filter @nevarro/api-client exec tsc --noEmit`
Expected: all green.

- [ ] **Step 2: Manual smoke** — `pnpm --filter @nevarro/extension build`, load unpacked in Chrome, sign in via the popup, visit a `*.substack.com` page and an open Gmail message; confirm badge + toast for a `new`/`cheaper` sender (seed one via `pnpm db:seed`), and silence for an unknown site.

- [ ] **Step 3: Commit + PR**

```bash
git push -u origin phase-4/20-newsletter-value-extension
gh pr create --base main --title "feat(extension): newsletter-value popup (verdict)" --body "Implements docs/superpowers/specs/2026-06-09-newsletter-value-popup-design.md"
```

---

## Fast-follows (not in this plan)

- Outlook webmail host + sender extraction.
- Signup-form heuristic for non-platform newsletter sites.
- Wire `findBetterValue` to the real recommendation service.
- "Add to Flimsi" one-click subscribe from the toast.
