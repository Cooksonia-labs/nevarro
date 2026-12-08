import { COLOR, FONT } from '../brand.js';

/**
 * The react-email face of the shared brand kit (`../brand.ts`).
 *
 * The string templates build HTML directly; the digests build it through
 * `@react-email/components`, which wants style *objects*. Same palette, same
 * type scale, two shapes.
 *
 * **Light-only, deliberately.** This file used to ship a `darkModeCss` block
 * keyed on `prefers-color-scheme`. It had no importers, and the approach is the
 * one the string templates rejected: Gmail and Outlook apply their own inversion
 * on top, so a partially-honoured dark stylesheet recolours some surfaces and
 * not the text sitting on them. Stating light backgrounds explicitly and
 * declaring `color-scheme: light only` is what those clients actually respect.
 */

export const fontFamily = FONT;

export const styles = {
  body: {
    backgroundColor: COLOR.pageBg,
    fontFamily,
    margin: 0,
    padding: 0,
    width: '100%',
  },
  outerCell: { padding: '40px 12px' },
  container: {
    maxWidth: '520px',
    margin: '0 auto',
    backgroundColor: COLOR.surface,
    border: `1px solid ${COLOR.border}`,
    borderRadius: '12px',
    // The card's own padding moved to `containerBody` so the masthead band can
    // run to the card's edges. `overflow: hidden` is not an option for clipping
    // it — Outlook ignores it — so the band re-states the radius itself, inset
    // by the 1px border (11px, not 12px).
    padding: '0',
  },
  containerBody: { padding: '32px' },
  masthead: { backgroundColor: COLOR.accent, borderRadius: '11px 11px 0 0' },
  /** Padding rides the cell, not the table — Outlook ignores it on a `table`. */
  mastheadCell: { padding: '18px 32px' },
  mastheadWordmark: {
    fontFamily,
    fontSize: '20px',
    // Stated, not left to the client. Without it this resolves to `normal` and
    // the band measures 59px here against 60px for the string shell's identical
    // masthead — the two are meant to be the same band, so the height cannot
    // depend on a default that differs between renderers.
    lineHeight: '24px',
    fontWeight: 600,
    letterSpacing: '-0.01em',
    color: COLOR.onAccent,
    margin: 0,
  },
  mastheadAccent: { color: COLOR.accentInk },
  h1: { fontFamily, fontSize: '22px', fontWeight: 600, margin: '0 0 6px 0', color: COLOR.heading },
  h2: {
    fontFamily,
    fontSize: '14px',
    fontWeight: 600,
    margin: '24px 0 12px 0',
    color: COLOR.heading,
  },
  text: { fontFamily, fontSize: '14px', color: COLOR.body, margin: '0 0 16px 0' },
  empty: { fontFamily, fontSize: '14px', color: COLOR.muted, margin: '24px 0' },
  snippet: { fontFamily, fontSize: '13px', color: COLOR.body, margin: '0 0 4px 0' },
  hr: { border: 'none', borderTop: `1px solid ${COLOR.border}`, margin: '24px 0' },
  link: { color: COLOR.accent, textDecoration: 'underline' },
  mutedLink: { color: COLOR.muted, textDecoration: 'underline' },
  subjectLink: {
    fontFamily,
    fontSize: '14px',
    fontWeight: 600,
    color: COLOR.heading,
    textDecoration: 'none',
    display: 'block',
    marginBottom: '4px',
  },
  sender: { fontFamily, fontSize: '12px', color: COLOR.muted, margin: '0 0 4px 0' },
  readTime: { fontFamily, fontSize: '11px', color: COLOR.muted, margin: '0' },
  rec: { fontFamily, fontSize: '13px', color: COLOR.body, margin: '0 0 8px 0' },
  /**
   * The newsletter name in a digest recommendation. Inline rather than
   * `display: block` like `subjectLink`, because it opens a sentence that
   * continues with the reason; otherwise it matches `subjectLink` so a linked
   * name reads the same wherever the reader meets one.
   */
  recLink: {
    fontFamily,
    fontSize: '13px',
    fontWeight: 600,
    color: COLOR.heading,
    textDecoration: 'none',
  },
  footer: {
    fontFamily,
    fontSize: '12px',
    color: COLOR.muted,
    textAlign: 'center' as const,
    margin: '24px 0 0 0',
  },
  issue: { marginBottom: '20px' },

  // ── Digest masthead furniture ─────────────────────────────────────────────
  /**
   * The dateline under the digest's own heading. It read
   * `SUN 7 SEP · 4 UNREAD` until the digest stopped counting the backlog; it is
   * the date alone now.
   */
  metaCaps: {
    fontFamily,
    fontSize: '11px',
    fontWeight: 600,
    letterSpacing: '0.08em',
    textTransform: 'uppercase' as const,
    color: COLOR.muted,
    margin: '0 0 24px 0',
  },
  /** "UNREAD ISSUES" — a quiet label over the list, not a second headline. */
  sectionLabel: {
    fontFamily,
    fontSize: '11px',
    fontWeight: 600,
    letterSpacing: '0.08em',
    textTransform: 'uppercase' as const,
    color: COLOR.muted,
    margin: '0 0 8px 0',
  },
  sectionRule: { border: 'none', borderTop: `1px solid ${COLOR.border}`, margin: '0 0 20px 0' },

  /**
   * The call to action, as a table cell rather than a styled anchor — the same
   * construction `ctaButtonHtml` uses in `../brand.ts`, and for the same reason:
   * Outlook drops padding and background on an inline-block `<a>`, leaving bare
   * blue link text where the button should be. This replaced a `button` style
   * that expressed it the unsafe way and had never had an importer.
   */
  ctaWrap: { margin: '28px auto 0' },
  ctaCell: { backgroundColor: COLOR.accent, borderRadius: '8px' },
  ctaLink: {
    display: 'inline-block',
    fontFamily,
    fontSize: '15px',
    fontWeight: 600,
    lineHeight: 1,
    color: COLOR.onAccent,
    textDecoration: 'none',
    padding: '14px 24px',
  },

  // ── The publisher logo chip ───────────────────────────────────────────────
  issueTable: { marginBottom: '20px' },
  issueChipCell: { width: '40px', paddingRight: '14px' },
  /**
   * Paints the monogram. `backgroundColor` and `color` are overridden per-sender
   * at the call site; what lives here is the geometry and the type, including
   * the `lineHeight` that centres the initials when they are showing as an
   * `<img>`'s alt text rather than as the cell's own content.
   */
  logoCell: {
    width: '40px',
    height: '40px',
    borderRadius: '10px',
    fontFamily,
    fontSize: '14px',
    fontWeight: 700,
    lineHeight: '40px',
    textAlign: 'center' as const,
  },
  logoImage: { display: 'block', borderRadius: '10px' },
} as const;
