import { TEXT, ctaButtonHtml, dividerHtml, renderShell, textFooter } from '../brand.js';

export interface PasswordResetEmailProps {
  /** Public reset URL (web origin + /reset-password?token=…). */
  resetUrl: string;
  /** Minutes until the link expires, for the body copy. */
  expiresInMinutes: number;
}

/**
 * Password reset — for most people the first (and often only) email Nevarro ever
 * sends them, and the one that decides whether they get back into their account.
 *
 * The client-compatibility rules this is built on (tables, inline CSS, explicit
 * backgrounds, no images, no web fonts, a real text alternative) now live in
 * `../brand.ts` and are shared by every template, as do the blocks below. This
 * file keeps the copy and the order it appears in.
 *
 * That order is the design. The button is the message; the expiry line qualifies
 * it; and the reassurance sits under a rule because someone who did not request
 * this needs to find it, not to have it competing with the action.
 *
 * The button is the *only* way in from the HTML part — there is deliberately no
 * paste-in copy of the URL beside it. That makes `ctaButtonHtml`'s href the single
 * point of failure for the whole reset flow, so the assertions on it in
 * `apps/api/tests/password-reset-email.test.ts` are load-bearing, not stylistic.
 * The text alternative below still carries the URL bare, because a plain-text
 * client has no button to press.
 */

const SUBJECT = 'Reset your Nevarro password';
const PREHEADER = 'Choose a new password — this link expires shortly and can be used once.';

function expiryPhrase(minutes: number): string {
  const m = Math.max(1, Math.round(minutes));
  return `${m} minute${m === 1 ? '' : 's'}`;
}

export function PasswordResetEmail(props: PasswordResetEmailProps): string {
  const expiry = expiryPhrase(props.expiresInMinutes);

  return renderShell({
    title: SUBJECT,
    preheader: PREHEADER,
    footerNote: 'You received this because someone asked to reset the password for this address.',
    body:
      `<h1 style="${TEXT.h1}">Reset your password</h1>` +
      `<p style="${TEXT.body}">We received a request to reset the password for your Nevarro account. Choose a new one below.</p>` +
      // 12px here plus the lead paragraph's own 16px bottom margin. The button
      // used to sit 4px below the copy and 8px above the next line, which read
      // as one dense block rather than as an action.
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:12px 0 0;">` +
      ctaButtonHtml(props.resetUrl, 'Reset password') +
      `</td></tr></table>` +
      // Directly under the button, because it qualifies the button.
      `<p style="${TEXT.meta}">This link expires in ${expiry} and can only be used once.</p>` +
      dividerHtml() +
      `<p style="${TEXT.meta}">Didn't ask for this? You can ignore this email — your password won't change, and the link expires on its own.</p>`,
  });
}

export function renderPasswordResetEmail(props: PasswordResetEmailProps): string {
  return PasswordResetEmail(props);
}

/**
 * Plain-text alternative. Not a courtesy: a transactional message sent as
 * HTML-only scores worse with spam filters, and this is the one email that must
 * not land in spam. The URL is bare on its own line so every client's autolinker
 * finds it whole.
 */
export function renderPasswordResetEmailText(props: PasswordResetEmailProps): string {
  return [
    'Reset your Nevarro password',
    '',
    'We received a request to reset the password for your Nevarro account.',
    'Open this link to choose a new one:',
    '',
    props.resetUrl,
    '',
    `This link expires in ${expiryPhrase(props.expiresInMinutes)} and can only be used once.`,
    "Didn't ask for this? You can ignore this email — your password won't change, and the link expires on its own.",
    '',
    ...textFooter(),
  ].join('\n');
}

export function passwordResetEmailSubject(): string {
  return SUBJECT;
}
