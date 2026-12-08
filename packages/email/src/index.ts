import { render } from '@react-email/render';
import { createElement } from 'react';
import {
  DigestEmail,
  digestEmailSubject,
  SUBJECT_BUDGET,
  type DigestEmailProps,
  type DigestIssueProps,
  type DigestRecommendationProps,
} from './DigestEmail.js';
import {
  SavedDigestEmail,
  savedDigestEmailSubject,
  formatTotalReadTime,
  type SavedDigestEmailProps,
  type SavedDigestIssueProps,
} from './SavedDigestEmail.js';

export { DigestEmail, digestEmailSubject, SUBJECT_BUDGET };
export type { DigestEmailProps, DigestIssueProps, DigestRecommendationProps };

/**
 * The header-safety guard, re-exported for anything that produces a subject.
 *
 * A digest subject becomes a mail header, so whatever writes one — including a
 * model — has to be flattened through the same scan the template already uses.
 * Reusing it is the point: a second implementation is a second place for a
 * control character to survive.
 */
export { oneLine } from './brand.js';

export { SavedDigestEmail, savedDigestEmailSubject, formatTotalReadTime };
export type { SavedDigestEmailProps, SavedDigestIssueProps };

export async function renderDigestEmail(
  props: DigestEmailProps,
): Promise<{ html: string; text: string }> {
  const element = createElement(DigestEmail, props);
  const [html, text] = await Promise.all([
    render(element, { pretty: false }),
    render(element, { plainText: true }),
  ]);
  return { html, text };
}

export async function renderSavedDigestEmail(
  props: SavedDigestEmailProps,
): Promise<{ html: string; text: string }> {
  const element = createElement(SavedDigestEmail, props);
  const [html, text] = await Promise.all([
    render(element, { pretty: false }),
    render(element, { plainText: true }),
  ]);
  return { html, text };
}

export {
  ShareIssueEmail,
  renderShareIssueEmail,
  renderShareIssueEmailText,
  shareIssueEmailSubject,
  type ShareIssueEmailProps,
} from './templates/ShareIssueEmail.js';
export {
  WelcomeEmail,
  renderWelcomeEmail,
  renderWelcomeEmailText,
  welcomeEmailSubject,
  type WelcomeEmailProps,
} from './templates/WelcomeEmail.js';
export {
  PasswordResetEmail,
  renderPasswordResetEmail,
  renderPasswordResetEmailText,
  passwordResetEmailSubject,
  type PasswordResetEmailProps,
} from './templates/PasswordResetEmail.js';
export {
  ProductFeedbackEmail,
  renderProductFeedbackEmail,
  renderProductFeedbackEmailText,
  productFeedbackEmailSubject,
  type ProductFeedbackEmailProps,
} from './templates/ProductFeedbackEmail.js';
export { logoProxyUrl, monogramColors, monogramInitials, type MonogramColors } from './monogram.js';
export { h, Fragment, escapeText, escapeAttr, raw } from './runtime/h.js';
export type { EmailNode } from './runtime/h.js';
