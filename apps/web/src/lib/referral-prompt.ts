/**
 * One-time "share Nevarro" nudge shown after a user opens their first issue.
 * Gated by localStorage so it only ever appears once per browser. Honest by
 * design — it invites a share, it does not promise a reward that doesn't exist.
 */
const KEY = 'nevarro:referral-prompt-seen';

export function hasSeenReferralPrompt(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    // Storage blocked (private mode, etc.) — fail closed so we never nag.
    return true;
  }
}

export function markReferralPromptSeen(): void {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    /* ignore — worst case the prompt shows again next session */
  }
}
