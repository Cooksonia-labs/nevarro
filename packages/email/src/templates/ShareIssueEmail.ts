import { escapeText } from '../runtime/h.js';
import { TEXT, ctaButtonHtml, renderShell, textFooter } from '../brand.js';

export interface ShareIssueEmailProps {
  /** Name of the user sending the share, e.g. "Jane Reader". */
  senderName: string;
  /** Subject of the shared newsletter issue. */
  issueSubject: string;
  /** Display name of the newsletter sender, e.g. "Stratechery". */
  newsletterName: string;
  /** Optional personal note from the sharer. */
  personalNote?: string;
  /** Public /s/:token URL the recipient should open. */
  shareUrl: string;
  /** ISO timestamp string the share link expires at. */
  expiresAt: string;
}

/**
 * Often sent to someone who has never heard of Nevarro, which is why it wears
 * the wordmark and the same shell as everything else: it is the product's
 * introduction as much as the welcome email is.
 */

function expiryLabel(expiresAt: string): string | null {
  const expiry = new Date(expiresAt);
  return Number.isNaN(expiry.getTime())
    ? null
    : expiry.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}

export function ShareIssueEmail(props: ShareIssueEmailProps): string {
  const label = expiryLabel(props.expiresAt);
  const noteBlock = props.personalNote
    ? `<p style="${TEXT.note}">${escapeText(props.personalNote)}</p>`
    : '';

  return renderShell({
    title: `${props.senderName} shared a newsletter with you`,
    preheader: `${props.senderName} sent you "${props.issueSubject}" from ${props.newsletterName}.`,
    ...(label ? { footerNote: `This link expires on ${label}.` } : {}),
    body:
      `<p style="${TEXT.body}">${escapeText(props.senderName)} thought you'd enjoy this issue of <span style="${TEXT.strong}">${escapeText(props.newsletterName)}</span>.</p>` +
      noteBlock +
      `<h1 style="${TEXT.h1}">${escapeText(props.issueSubject)}</h1>` +
      `<p style="${TEXT.meta}">From ${escapeText(props.newsletterName)}</p>` +
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:20px 0 0;">` +
      ctaButtonHtml(props.shareUrl, 'Read the issue') +
      `</td></tr></table>`,
  });
}

export function renderShareIssueEmail(props: ShareIssueEmailProps): string {
  return ShareIssueEmail(props);
}

/** Plain-text alternative — this shipped HTML-only. */
export function renderShareIssueEmailText(props: ShareIssueEmailProps): string {
  const label = expiryLabel(props.expiresAt);
  return [
    `${props.senderName} shared a newsletter with you`,
    '',
    `${props.senderName} thought you'd enjoy this issue of ${props.newsletterName}.`,
    ...(props.personalNote ? ['', `"${props.personalNote}"`] : []),
    '',
    props.issueSubject,
    `From ${props.newsletterName}`,
    '',
    'Read it here:',
    '',
    props.shareUrl,
    '',
    ...(label ? [`This link expires on ${label}.`, ''] : []),
    ...textFooter(),
  ].join('\n');
}

export function shareIssueEmailSubject(
  props: Pick<ShareIssueEmailProps, 'senderName' | 'newsletterName'>,
): string {
  return `${props.senderName} shared "${props.newsletterName}" with you`;
}
