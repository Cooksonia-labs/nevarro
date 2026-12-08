/**
 * Senders the product invents for itself, rather than ones a publisher owns.
 *
 * The API mints synthetic `NewsletterSender` rows on `*.flimsi.local` so that
 * things which are not really newsletters — the welcome issue, web clips,
 * imported `.eml` files, shared issues — can hang off the same table as real
 * ones. That host is internal plumbing and resolves nowhere.
 *
 * It was reaching the UI: the Subscriptions list rendered
 * `welcome.flimsi.local` as the domain of "The Nevarro Team", which reads as a
 * broken record on a product that is no longer called Nevarro. Anywhere a
 * publisher domain is shown to a reader, run it past `isSyntheticSenderDomain`
 * first and show nothing rather than the host.
 *
 * Mirrors the `*.flimsi.local` hosts minted in `apps/api/src/services`
 * (welcome, web-clips, import, shared, discovered).
 */
const SYNTHETIC_SUFFIX = '.flimsi.local';

export function isSyntheticSenderDomain(domain: string | null | undefined): boolean {
  if (!domain) return false;
  const host = domain.trim().toLowerCase();
  return host === 'flimsi.local' || host.endsWith(SYNTHETIC_SUFFIX);
}

/** The domain to show a reader, or null when it is ours and means nothing. */
export function publicSenderDomain(domain: string | null | undefined): string | null {
  if (!domain || isSyntheticSenderDomain(domain)) return null;
  return domain;
}
