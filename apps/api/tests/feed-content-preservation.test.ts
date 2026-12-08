import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { sanitizeEmailHtml } from '../src/services/email/content-sanitizer.js';
import { parseFeed } from '../src/services/newsletter-feed.js';

/**
 * Regression guard for "the edition renders half its body".
 *
 * That symptom was investigated against production on 2026-08-20 and traced to
 * Morning Brew's own RSS feed shipping a partial body — the parse → sanitize →
 * store path was measured lossless end to end (feed 2783 B → sanitized 3113 B →
 * the exact 3113 B held in R2). Nothing here was broken. These tests exist so
 * that stays true, because a silent truncation is indistinguishable from a
 * publisher's short feed unless something is asserting the difference.
 *
 * The fixture is a real, unedited `<item>` captured from
 * https://morningbrew.com/feed on 2026-08-20.
 */

const FIXTURE = readFileSync(
  path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    'fixtures',
    'feed',
    'morningbrew-item.xml',
  ),
  'utf8',
);

/** Visible text only — the thing a reader would notice going missing. */
function textOf(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function words(html: string): string[] {
  return textOf(html).split(' ').filter(Boolean);
}

describe('feed body content preservation', () => {
  it('prefers content:encoded over the much shorter description', () => {
    // The real failure mode this guards: Morning Brew's <description> is a
    // 152-character stub while <content:encoded> carries the ~2.8 KB body.
    // Picking the wrong tag renders as "half the content" with nothing logged.
    const [item] = parseFeed(FIXTURE);

    const description = /<description>([\s\S]*?)<\/description>/.exec(FIXTURE)?.[1] ?? '';

    expect(item!.contentHtml.length).toBeGreaterThan(2000);
    expect(item!.contentHtml.length).toBeGreaterThan(description.length * 5);
  });

  it('sanitizing never drops body text', () => {
    const [item] = parseFeed(FIXTURE);
    const { sanitizedHtml } = sanitizeEmailHtml(item!.contentHtml);

    // Compare *text*, not bytes: the sanitizer legitimately rewrites markup
    // (image URLs get proxied, `style` attributes are stripped), so a byte
    // comparison would fail for reasons that have nothing to do with content.
    const before = words(item!.contentHtml);
    const after = new Set(words(sanitizedHtml));

    const dropped = before.filter((w) => !after.has(w));
    expect(dropped).toEqual([]);
    expect(words(sanitizedHtml).length).toBeGreaterThanOrEqual(before.length);
  });

  it('keeps the end of the body, not just the beginning', () => {
    // A truncation bug characteristically keeps the head and loses the tail,
    // so assert the last real sentence specifically rather than trusting a
    // length check to notice.
    const [item] = parseFeed(FIXTURE);
    const { sanitizedHtml } = sanitizeEmailHtml(item!.contentHtml);

    const tail = words(item!.contentHtml).slice(-8).join(' ');
    expect(textOf(sanitizedHtml)).toContain(tail);
  });

  it('keeps content nested inside table layout', () => {
    // The specific hypothesis raised when this was reported: a sanitizer that
    // strips an unrecognised wrapper takes everything nested inside it. Table
    // layout with inline styles is the shape that would expose it, and no RSS
    // fixture exercises it — email-delivered editions do.
    const tableLayout = [
      '<table role="presentation" width="600"><tbody><tr>',
      '<td style="padding:20px"><h1>Headline</h1><p>Opening paragraph.</p></td>',
      '</tr><tr><td><table><tbody><tr><td>',
      '<p>Deeply nested closing paragraph.</p>',
      '</td></tr></tbody></table></td></tr></tbody></table>',
    ].join('');

    const { sanitizedHtml } = sanitizeEmailHtml(tableLayout);

    expect(sanitizedHtml).toContain('Headline');
    expect(sanitizedHtml).toContain('Opening paragraph.');
    expect(sanitizedHtml).toContain('Deeply nested closing paragraph.');
    expect(sanitizedHtml).toContain('<table');
    expect(words(sanitizedHtml)).toEqual(words(tableLayout));
  });
});
