export interface StoredAuth {
  token: string;
  expiresAt: string;
  userEmail: string;
}

export interface StoredSettings {
  apiBaseUrl: string;
  /** Web app origin, used for "open in Nevarro" links. */
  webBaseUrl: string;
  /** Master switch for the newsletter-value popup. */
  verdictEnabled: boolean;
  /** Show verdicts on newsletter websites. */
  verdictSites: boolean;
  /** Show verdicts in webmail (Gmail). */
  verdictWebmail: boolean;
  /** Prompt to subscribe when you frequently visit a site that has a newsletter. */
  frequencyPromptEnabled: boolean;
}

/** Per-domain visit history for the "you're here often" subscribe prompt. */
export interface VisitRecord {
  /** Distinct visit days (YYYY-MM-DD), most recent last, capped. */
  days: string[];
  /** The user said "don't ask again" for this site. */
  dismissed: boolean;
}

const AUTH_KEY = 'nevarro:auth';
const SETTINGS_KEY = 'nevarro:settings';
const VISITS_KEY = 'nevarro:visits';
const MAX_TRACKED_DOMAINS = 200;

export const DEFAULT_API_BASE_URL = 'http://localhost:3000';
export const DEFAULT_WEB_BASE_URL = 'http://localhost:5173';

export async function getAuth(): Promise<StoredAuth | null> {
  const out = await chrome.storage.local.get(AUTH_KEY);
  const raw = out[AUTH_KEY] as StoredAuth | undefined;
  if (!raw) return null;
  if (new Date(raw.expiresAt).getTime() < Date.now()) {
    await clearAuth();
    return null;
  }
  return raw;
}

export async function setAuth(auth: StoredAuth): Promise<void> {
  await chrome.storage.local.set({ [AUTH_KEY]: auth });
}

export async function clearAuth(): Promise<void> {
  await chrome.storage.local.remove(AUTH_KEY);
}

export async function getSettings(): Promise<StoredSettings> {
  const out = await chrome.storage.local.get(SETTINGS_KEY);
  const raw = out[SETTINGS_KEY] as Partial<StoredSettings> | undefined;
  return {
    apiBaseUrl: DEFAULT_API_BASE_URL,
    webBaseUrl: DEFAULT_WEB_BASE_URL,
    verdictEnabled: true,
    verdictSites: true,
    verdictWebmail: true,
    frequencyPromptEnabled: true,
    ...raw,
  };
}

/**
 * Record a visit to a newsletter-having `domain` on `today` (YYYY-MM-DD),
 * deduped by day. Returns the updated record so the caller can decide whether
 * the site is now "frequent". Storage is bounded to the most-recent domains.
 */
export async function recordVisit(domain: string, today: string): Promise<VisitRecord> {
  const out = await chrome.storage.local.get(VISITS_KEY);
  const all = (out[VISITS_KEY] as Record<string, VisitRecord> | undefined) ?? {};
  const rec: VisitRecord = all[domain] ?? { days: [], dismissed: false };
  if (!rec.days.includes(today)) rec.days = [...rec.days, today].slice(-10);
  all[domain] = rec;
  const keys = Object.keys(all);
  if (keys.length > MAX_TRACKED_DOMAINS) {
    for (const stale of keys.slice(0, keys.length - MAX_TRACKED_DOMAINS)) delete all[stale];
  }
  await chrome.storage.local.set({ [VISITS_KEY]: all });
  return rec;
}

/** Suppress the frequency prompt for a site ("don't ask again"). */
export async function dismissSite(domain: string): Promise<void> {
  const out = await chrome.storage.local.get(VISITS_KEY);
  const all = (out[VISITS_KEY] as Record<string, VisitRecord> | undefined) ?? {};
  const rec: VisitRecord = all[domain] ?? { days: [], dismissed: false };
  rec.dismissed = true;
  all[domain] = rec;
  await chrome.storage.local.set({ [VISITS_KEY]: all });
}

export async function setSettings(patch: Partial<StoredSettings>): Promise<StoredSettings> {
  const current = await getSettings();
  const next = { ...current, ...patch };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}
