/**
 * The landing-page demo's subscribe intent. A logged-out visitor clicks
 * Subscribe on a demo result → we stash the newsletter here and send them to
 * /signup?subscribe=<id>; after the account exists, Signup completes the
 * subscription and clears the stash. sessionStorage on purpose: the intent
 * should not outlive the visit.
 */

export interface PendingSubscribe {
  id: string;
  name: string;
  domain: string;
  signupUrl: string;
  category: string | null;
}

const KEY = 'nevarro:pending-subscribe';

export function storePendingSubscribe(intent: PendingSubscribe): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(intent));
  } catch {
    // Storage unavailable (private mode quirks) — signup just proceeds plain.
  }
}

export function readPendingSubscribe(): PendingSubscribe | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return null;
    const p = parsed as Record<string, unknown>;
    if (typeof p.id !== 'string' || !p.id) return null;
    if (typeof p.name !== 'string' || !p.name) return null;
    if (typeof p.domain !== 'string' || typeof p.signupUrl !== 'string') return null;
    return {
      id: p.id,
      name: p.name,
      domain: p.domain,
      signupUrl: p.signupUrl,
      category: typeof p.category === 'string' ? p.category : null,
    };
  } catch {
    return null;
  }
}

export function clearPendingSubscribe(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}
