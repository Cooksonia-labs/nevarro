/**
 * A logged-out visitor's "subscribe to this shared stack" intent. Clicking
 * "Subscribe to all" on a public stack stashes the token here and sends them to
 * /signup?stack=<token>; after the account exists, Signup subscribes them to the
 * whole stack and clears the stash. sessionStorage on purpose — the intent
 * shouldn't outlive the visit.
 */

const KEY = 'nevarro:pending-stack';

export function storePendingStack(token: string): void {
  try {
    sessionStorage.setItem(KEY, token);
  } catch {
    // Storage unavailable (private mode) — the ?stack= URL param still carries it.
  }
}

export function readPendingStack(): string | null {
  try {
    return sessionStorage.getItem(KEY) || null;
  } catch {
    return null;
  }
}

export function clearPendingStack(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to clear if storage is unavailable.
  }
}
