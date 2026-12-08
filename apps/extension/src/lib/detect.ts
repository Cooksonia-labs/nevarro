/**
 * Newsletter detection helpers (pure). Used by the content script to derive a
 * minimal signal (a domain on newsletter sites, a sender address in webmail)
 * to send to the verdict endpoint.
 */

const KNOWN_SUFFIXES = [
  '.substack.com',
  '.beehiiv.com',
  '.ghost.io',
  '.kit.com',
  '.convertkit.com',
];

/** The hostname for a URL, lowercased, with a leading `www.` stripped. */
export function registrableDomain(url: string): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    return host || null;
  } catch {
    return null;
  }
}

/** True if the host belongs to a known newsletter platform. */
export function isKnownNewsletterSite(host: string): boolean {
  return KNOWN_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

/**
 * Gmail renders the open message's sender with an `email` attribute on the
 * name span (and a `data-hovercard-id` fallback). Returns the lowercased
 * address, or null when no single message is open.
 */
export function gmailSenderFromDoc(doc: Document): string | null {
  const el = doc.querySelector('span[email], [data-hovercard-id*="@"]');
  const email = el?.getAttribute('email') ?? el?.getAttribute('data-hovercard-id') ?? null;
  return email && email.includes('@') ? email.toLowerCase() : null;
}

// In-session throttle so a given domain/sender is only queried once per page session.
const seen = new Set<string>();

/** Returns true the first time a key is seen, false thereafter. */
export function shouldQuery(key: string): boolean {
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}

// Hosts whose form actions mark a real newsletter signup, used to spot a
// newsletter on an *arbitrary* site (not just a known platform homepage).
const SIGNUP_FORM_HOSTS = [
  'substack.com',
  'list-manage.com', // Mailchimp
  'beehiiv.com',
  'buttondown.email',
  'buttondown.com',
  'convertkit.com',
  'kit.com',
  'ck.page',
  'getrevue.co',
  'aweber.com',
  'createsend.com',
];

/**
 * True if the page exposes a newsletter signup: a form posting to a known
 * newsletter platform, or an email input alongside "newsletter"/"subscribe"
 * copy. Conservative — meant to fire on real signups, not every contact form.
 */
export function pageHasNewsletterSignup(doc: Document): boolean {
  for (const form of Array.from(doc.querySelectorAll('form[action]'))) {
    const action = (form.getAttribute('action') ?? '').toLowerCase();
    if (SIGNUP_FORM_HOSTS.some((host) => action.includes(host))) return true;
  }
  const hasEmailInput = doc.querySelector('input[type="email"], input[name*="email" i]') !== null;
  if (!hasEmailInput) return false;
  const text = (doc.body?.textContent ?? '').toLowerCase();
  return text.includes('newsletter') || text.includes('subscribe');
}

/** A newsletter-having site is "frequent" after this many distinct visit days. */
export const FREQUENCY_THRESHOLD_DAYS = 3;

export function isFrequent(distinctDays: number): boolean {
  return distinctDays >= FREQUENCY_THRESHOLD_DAYS;
}
