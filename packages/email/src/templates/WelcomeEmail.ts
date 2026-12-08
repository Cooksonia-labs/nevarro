import { TEXT, ctaButtonHtml, renderShell, textFooter } from '../brand.js';

export interface WelcomeEmailProps {
  /** Base app URL the CTA + footer link to (the configured web origin). */
  appUrl: string;
}

const SUBJECT = 'Welcome to Nevarro — your newsletters, finally focused';
const PREHEADER = 'Your focused inbox is ready — add a newsletter and it starts filling up.';

export function welcomeEmailSubject(): string {
  return SUBJECT;
}

/** The three product pillars, shared by the HTML and plain-text renderers. */
const PERKS: ReadonlyArray<{ title: string; body: string }> = [
  {
    title: 'A focused inbox.',
    body: 'Read your newsletters away from the noise of email — save, snooze, archive, and search them like a pro.',
  },
  {
    title: 'Cost intelligence.',
    body: 'See what you actually pay across your paid subscriptions, and get nudged to cancel the ones you never open.',
  },
  {
    title: 'Reading habits.',
    body: 'Track open rates, streaks, and time-on-issue so your inbox works for your attention — not against it.',
  },
];

export function WelcomeEmail(props: WelcomeEmailProps): string {
  const perks = PERKS.map(
    (p) => `<p style="${TEXT.body}"><span style="${TEXT.strong}">${p.title}</span> ${p.body}</p>`,
  ).join('');

  return renderShell({
    title: SUBJECT,
    preheader: PREHEADER,
    footerNote: "You're receiving this because you just created a Nevarro account.",
    body:
      `<h1 style="${TEXT.h1}">Welcome to Nevarro</h1>` +
      `<p style="${TEXT.body}">Nevarro turns the newsletters scattered across your email into one calm, focused reading space. Here's what you get:</p>` +
      perks +
      `<p style="${TEXT.note}"><span style="${TEXT.strong}">Getting started is instant.</span> Open your inbox and hit <strong>Add new</strong> to search hundreds of newsletters and subscribe in one click — right inside Nevarro. Nothing else to set up.</p>` +
      `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:4px 0 0;">` +
      ctaButtonHtml(props.appUrl, 'Open your inbox') +
      `</td></tr></table>`,
  });
}

export function renderWelcomeEmail(props: WelcomeEmailProps): string {
  return WelcomeEmail(props);
}

/**
 * Plain-text alternative.
 *
 * This shipped HTML-only for a long time — the welcome email Postmark delivered
 * on the day outbound went live had `TextBody: 0`. A transactional message with
 * no text part scores worse with spam filters, and the welcome email is the one
 * that teaches a spam filter what "mail from Nevarro" looks like.
 */
export function renderWelcomeEmailText(props: WelcomeEmailProps): string {
  return [
    'Welcome to Nevarro',
    '',
    'Nevarro turns the newsletters scattered across your email into one calm,',
    "focused reading space. Here's what you get:",
    '',
    ...PERKS.flatMap((p) => [`* ${p.title} ${p.body}`, '']),
    'Getting started is instant. Open your inbox and hit "Add new" to search',
    'hundreds of newsletters and subscribe in one click — right inside Nevarro.',
    'Nothing else to set up.',
    '',
    'Open your inbox:',
    '',
    props.appUrl,
    '',
    ...textFooter(),
  ].join('\n');
}
