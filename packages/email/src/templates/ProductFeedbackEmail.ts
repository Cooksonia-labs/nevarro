import { escapeAttr, escapeText } from '../runtime/h.js';
import { COLOR, FONT, TEXT, renderShell, textFooter } from '../brand.js';

export interface ProductFeedbackEmailProps {
  /** Which bucket the submitter picked: IDEA / BUG / OTHER. */
  category: string;
  /** The submitter's message. Untrusted free text — always escaped. */
  message: string;
  /** Email of the account that sent it, so the reply goes somewhere. */
  submitterEmail: string;
  /** Account id, for looking the user up in /admin/feedback. */
  submitterId: string;
  /** ISO timestamp the submission was stored at. */
  createdAt: string;
}

/**
 * Internal notification only — never sent to a user, it goes to the private
 * feedback inbox. It wears the same shell as the rest anyway: one shell means
 * one place to fix a client-compatibility bug, and there is no upside to a
 * second layout that only one person ever sees.
 */
const META_STYLE = `font-family:${FONT};font-size:13px;line-height:1.7;color:${COLOR.body};margin:0;`;
const META_KEY_STYLE = `color:${COLOR.muted};`;

const CATEGORY_LABELS: Record<string, string> = {
  IDEA: 'Idea',
  BUG: 'Bug',
  OTHER: 'Other',
};

function categoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? category;
}

function formatSubmittedAt(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toISOString().replace('T', ' ').slice(0, 16);
}

export function ProductFeedbackEmail(props: ProductFeedbackEmailProps): string {
  const label = categoryLabel(props.category);
  const submittedAt = formatSubmittedAt(props.createdAt);
  const title = `${label} from ${props.submitterEmail}`;

  return renderShell({
    title,
    preheader: `${label} from ${props.submitterEmail}`,
    footerNote: `Reply to this email to answer ${props.submitterEmail} directly.`,
    body:
      `<p style="${TEXT.label}">${escapeText(label)}</p>` +
      `<p style="${TEXT.note}">${escapeText(props.message)}</p>` +
      `<p style="${META_STYLE}">` +
      `<span style="${META_KEY_STYLE}">From:</span> <a href="mailto:${escapeAttr(props.submitterEmail)}" style="${TEXT.link}">${escapeText(props.submitterEmail)}</a><br>` +
      `<span style="${META_KEY_STYLE}">User id:</span> ${escapeText(props.submitterId)}<br>` +
      `<span style="${META_KEY_STYLE}">Submitted:</span> ${escapeText(submittedAt)} UTC` +
      `</p>`,
  });
}

export function renderProductFeedbackEmail(props: ProductFeedbackEmailProps): string {
  return ProductFeedbackEmail(props);
}

/** Plain-text alternative. Postmark recommends one for deliverability. */
export function renderProductFeedbackEmailText(props: ProductFeedbackEmailProps): string {
  return [
    `${categoryLabel(props.category)} from ${props.submitterEmail}`,
    '',
    props.message,
    '',
    `From: ${props.submitterEmail}`,
    `User id: ${props.submitterId}`,
    `Submitted: ${formatSubmittedAt(props.createdAt)} UTC`,
    '',
    ...textFooter(),
  ].join('\n');
}

export function productFeedbackEmailSubject(
  props: Pick<ProductFeedbackEmailProps, 'category' | 'submitterEmail'>,
): string {
  return `[Feedback] ${categoryLabel(props.category)} from ${props.submitterEmail}`;
}
