/**
 * "Which Ask conversation is this browser in?" — the pointer that makes a chat
 * survive a reload, a mode toggle, and closing the panel.
 *
 * The transcript itself is already on the server (`ask_conversations` /
 * `ask_messages`); only the id lives here, per scope, so reopening Ask resumes the
 * chat you were in instead of silently starting a new one and orphaning the old.
 *
 * Two deliberate choices:
 *
 * - **Keyed by user.** A second account on the same browser must not inherit the
 *   first one's pointer. It would only 404 (the read route scopes by `userId`),
 *   but that is a wasted round-trip to learn something the client already knew.
 * - **Fails closed.** Blocked storage (private mode, hardened settings) means no
 *   resume — a fresh chat every time. Resuming the wrong conversation is worse
 *   than not resuming, and nothing here is unrecoverable: History lists every
 *   saved chat regardless of what this key says.
 */
import { askScopeKey } from '@nevarro/hooks';

const KEY = 'nevarro:ask:active:v1';

interface StoredPointer {
  userId: string;
  /** `askScopeKey(mode, issueId)` → conversation id. */
  byScope: Record<string, string>;
}

export { askScopeKey };

function read(userId: string): StoredPointer {
  const empty: StoredPointer = { userId, byScope: {} };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<StoredPointer> | null;
    // A different account owns this blob — discard it wholesale rather than
    // merging two users' pointers together.
    if (!parsed || parsed.userId !== userId || typeof parsed.byScope !== 'object') return empty;
    return { userId, byScope: { ...parsed.byScope } as Record<string, string> };
  } catch {
    return empty;
  }
}

/** The conversation to resume for this scope, or null to start fresh. */
export function readActiveAsk(userId: string, scopeKey: string): string | null {
  if (!userId) return null;
  return read(userId).byScope[scopeKey] ?? null;
}

/** Remember (or, with null, forget) the conversation this scope is in. */
export function writeActiveAsk(
  userId: string,
  scopeKey: string,
  conversationId: string | null,
): void {
  if (!userId) return;
  const next = read(userId);
  if (conversationId) {
    next.byScope[scopeKey] = conversationId;
  } else {
    delete next.byScope[scopeKey];
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Nothing to persist; the chat still works, it just won't survive a reload.
  }
}

/** Drop a conversation from every scope — used when it is deleted server-side. */
export function forgetActiveAsk(userId: string, conversationId: string): void {
  if (!userId) return;
  const next = read(userId);
  let changed = false;
  for (const [scope, id] of Object.entries(next.byScope)) {
    if (id === conversationId) {
      delete next.byScope[scope];
      changed = true;
    }
  }
  if (!changed) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // See above — best effort.
  }
}
