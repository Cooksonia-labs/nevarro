import { escapeAttr, escapeText } from './runtime/h.js';

/**
 * The one place Nevarro's email branding lives.
 *
 * Before this, three independent style systems coexisted in this package and
 * none of them was the Nevarro palette: the string templates carried the warm
 * *stone* ramp from before the rebrand, the digest carried a plain neutral grey,
 * and `styles.ts`/`EmailLayout.tsx` carried a third with no importers at all.
 * The digest — the email a reader sees most often — had no mark on it.
 *
 * The rules encoded here are the ones that survive real mail clients, and they
 * were established by `PasswordResetEmail` (see its tests, and the ten mutations
 * proving each one bites):
 *
 * - **Tables, not divs.** Outlook's Word engine ignores `max-width` on a `div`,
 *   so a div-based card renders full-bleed at desktop width.
 * - **Inline CSS only.** Gmail strips `<style>` blocks in several contexts.
 * - **Explicit `bgcolor` on every painted cell, plus `color-scheme: light only`.**
 *   Otherwise dark-mode inversion recolours the background but not the inlined
 *   text, which is how you get black on black.
 * - **No load-bearing images.** Most clients block remote images by default, so
 *   anything the design *needs* has to be type: the wordmark below is, and the
 *   string templates carry no `<img>` at all. The digests are the one exception,
 *   and only because they earn it — a publisher's logo is worth showing and
 *   cannot be typed. Each one sits on a cell that already paints the fallback
 *   (see `templates/IssueRow.tsx`), so a blocked, 404'd or rate-limited image
 *   degrades to a coloured initials chip rather than a blank square. The rule an
 *   `<img>` must satisfy here: non-empty `alt`, explicit `width` and `height`,
 *   and a parent cell carrying its own `bgcolor`.
 * - **No web fonts.** `@font-face` is unsupported in most clients.
 * - **Absolute URLs.** There is no document base in an email client.
 */

/**
 * Cool-slate neutrals + accent, mirroring the light ramp in
 * `packages/ui/src/tokens.ts`. Restated as literals rather than imported: these
 * have to be inlined into style attributes as strings, and `@nevarro/email` is
 * consumed by the API, which should not pull in a React UI package to send mail.
 * Each entry names the token it mirrors — keep them in step.
 */
export const COLOR = {
  pageBg: '#F1F5F9', // n-100
  surface: '#FFFFFF',
  border: '#E2E8F0', // n-200
  heading: '#0B1220', // n-950
  body: '#334155', // n-700
  muted: '#475569', // n-600 — AA-safe for small text
  accent: '#0052D9', // accent.light
  onAccent: '#FFFFFF',
  // brand.ice — the one vivid brand token that may carry type, and only here.
  // It is the double-r reversed out of the accent masthead, where the usual
  // `accent`-on-white pairing would be invisible. 4.55:1 on `accent`, so it
  // clears AA for normal text even though it only ever sets a 20px semibold
  // wordmark. Everywhere else the vivid ramp stays logo-only.
  accentInk: '#BFD9FF',
  quote: '#F8FAFC', // n-50, for pull-quote / note blocks
} as const;

/**
 * System stack only. Matches the app's UI face without loading anything.
 *
 * **`Segoe UI` is single-quoted, and that is load-bearing.** The string templates
 * build `style="…"` by concatenation with no escaping, so a double-quoted family
 * name closes the attribute early: an HTML parser reads `style` as
 * `font-family:system-ui,-apple-system,BlinkMacSystemFont,` and treats the rest —
 * `font-size`, `color`, `line-height`, `font-weight`, `margin` — as stray
 * attribute names. Every string-built email rendered as default-serif black text
 * on that account, while the tests stayed green because they match the raw
 * string, which does contain the declarations it never applies.
 *
 * The react-email digests were never affected: React escapes attribute values.
 * `apps/api/tests/email-brand.test.ts` now parses every email and asserts the
 * style attribute survives, so this cannot come back as a quiet regression.
 */
export const FONT = "system-ui,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif";

export const SITE_URL = 'https://nevarroapp.com';

/**
 * The wordmark, as type: lowercase "nevarro" with the double-r reversed out in
 * brand ice, matching `packages/ui/src/brand/logo.tsx` and the digests' band in
 * `templates/styles.ts`. Deliberately not an image — see the module comment.
 *
 * Ice, not accent, because this only ever sits on the accent band: accent on
 * accent is invisible. `COLOR.accentInk` is 4.55:1 on `COLOR.accent`, so it
 * clears AA for normal text at this weight.
 *
 * `line-height` is stated rather than left to the client: the react-email side
 * inherits `Text`'s default, and a band whose height depends on a default is a
 * band that is 60px in one shell and something else in the other.
 */
export function mastheadWordmarkHtml(): string {
  return (
    `<p style="font-family:${FONT};font-size:20px;line-height:24px;font-weight:600;` +
    `letter-spacing:-0.01em;color:${COLOR.onAccent};margin:0;">` +
    `neva<span style="color:${COLOR.accentInk};">rr</span>o</p>`
  );
}

/**
 * The accent band across the top of the card.
 *
 * A table with `bgcolor` as well as the inline background: Outlook drops the CSS
 * and would leave the wordmark white-on-white. Padding rides the cell, not the
 * table — Outlook ignores it there.
 *
 * The radius is re-stated here at 11px, not the card's 12px: the band sits inset
 * by the card's 1px border. Clipping it with `overflow:hidden` on the card is not
 * an option, because Outlook ignores that too.
 */
export function mastheadHtml(): string {
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" ` +
    `bgcolor="${COLOR.accent}" style="background-color:${COLOR.accent};border-radius:11px 11px 0 0;">` +
    `<tr><td style="padding:18px 32px;">${mastheadWordmarkHtml()}</td></tr>` +
    `</table>`
  );
}

/**
 * Hidden inbox-preview line.
 *
 * Without one, Gmail and Apple Mail scrape the first body text — the wordmark —
 * and show "nevarro nevarro" beside the subject. The zero-width run after it
 * stops them pulling the body copy in behind it.
 */
export function preheaderHtml(text: string): string {
  const pad = '&#8199;&#65279;&nbsp;'.repeat(30);
  return (
    `<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;` +
    `overflow:hidden;mso-hide:all;color:transparent;">${escapeText(text)}${pad}</div>`
  );
}

/**
 * Collapse to a single clean line.
 *
 * Publication names and edition subjects both come from an inbound `From` /
 * `Subject` header, so neither is trusted to be one line of printable text —
 * and a subject line built from them goes on to become a mail header, where a
 * stray CR or LF is a header-injection vector rather than a cosmetic problem.
 * Written as a scan rather than a regex so there is no control-character class
 * to misread.
 */
export function oneLine(value: string): string {
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    out += code < 0x20 || code === 0x7f ? ' ' : ch;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Roughly what a client shows of the preview line beside the subject. */
export const PREVIEW_BUDGET = 100;

/**
 * The preview line for an email that lists things: the things.
 *
 * Both digests used to spend this line restating what the reader was about to
 * see anyway — the daily's said `Your Nevarro digest — <date>`, which was its
 * subject in different words, and the weekly's said `What you saved — <window>`,
 * which is its own heading followed by its own meta line. A preview line is the
 * one chance to say *what arrived*, and naming the editions is the only thing
 * that does.
 *
 * No `+N more` tail. The subject already carries the count, and a second count
 * taken over a different set is how two honest numbers come to disagree.
 */
export function previewLineFrom(subjects: string[], max = 3): string {
  const clean = subjects.map(oneLine).filter(Boolean);
  const parts: string[] = [];
  let used = 0;
  for (const subject of clean.slice(0, max)) {
    const cost = parts.length === 0 ? subject.length : subject.length + 3;
    // The first one goes in whatever its length — a client truncating one long
    // subject still says more than a line about the brand.
    if (parts.length > 0 && used + cost > PREVIEW_BUDGET) break;
    parts.push(subject);
    used += cost;
  }
  return parts.join(' · ');
}

/**
 * A call to action.
 *
 * Rendered as a table cell rather than a styled `<a>`: Outlook drops padding and
 * background on an inline-block anchor, leaving bare blue link text where the
 * button should be.
 */
export function ctaButtonHtml(url: string, label: string): string {
  return (
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0">` +
    `<tr><td bgcolor="${COLOR.accent}" style="background-color:${COLOR.accent};border-radius:8px;">` +
    `<a href="${escapeAttr(url)}" style="display:inline-block;font-family:${FONT};font-size:15px;` +
    `font-weight:600;line-height:1;color:${COLOR.onAccent};text-decoration:none;padding:14px 24px;">` +
    `${escapeText(label)}</a>` +
    `</td></tr></table>`
  );
}

/** Shared type scale, so every template's body copy matches. */
export const TEXT = {
  // 22px, matching `styles.h1` on the react-email side. The 20px this replaced
  // was an unintentional divergence in the one file that exists to prevent
  // divergence, and 20px over 15px body copy reads as two sizes of the same
  // thing rather than as a heading.
  h1: `font-family:${FONT};font-size:22px;line-height:1.3;font-weight:600;color:${COLOR.heading};margin:0 0 12px;`,
  body: `font-family:${FONT};font-size:15px;line-height:1.55;color:${COLOR.body};margin:0 0 16px;`,
  meta: `font-family:${FONT};font-size:13px;line-height:1.55;color:${COLOR.muted};margin:16px 0 0;`,
  link: `color:${COLOR.accent};text-decoration:underline;word-break:break-all;`,
  strong: `font-weight:600;color:${COLOR.heading};`,
  note: `font-family:${FONT};font-size:15px;line-height:1.55;color:${COLOR.body};margin:0 0 20px;padding:14px 16px;background-color:${COLOR.quote};border-left:3px solid ${COLOR.accent};white-space:pre-wrap;`,
  /**
   * A quiet uppercase cap over a block — not a second headline. Mirrors
   * `styles.sectionLabel`; 600 because 11px uppercase at regular weight is too
   * faint to read as a label at all.
   */
  label: `font-family:${FONT};font-size:11px;line-height:1.4;font-weight:600;letter-spacing:0.06em;text-transform:uppercase;color:${COLOR.muted};margin:0 0 6px;`,
} as const;

/**
 * A hairline between a block of action and the fine print under it.
 *
 * Not an `<hr>`: Word renders one as a fixed etched 3D rule that ignores
 * `border-color`, so the divider would be grey-on-grey in Outlook and slate
 * everywhere else. A painted 1px cell states its own colour, which is what the
 * module's explicit-background rule requires anyway.
 *
 * `font-size:0;line-height:0` plus an `&nbsp;` is the pair that makes the cell
 * actually 1px — Outlook collapses a genuinely empty `<td>`, and a non-empty one
 * inherits a ~20px line box without the reset.
 *
 * Owns the space above it and none below: the block that follows supplies its
 * own top margin, the way `TEXT.meta` does.
 */
export function dividerHtml(): string {
  return (
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">` +
    `<tr><td height="28" style="height:28px;font-size:0;line-height:0;">&nbsp;</td></tr>` +
    `<tr><td height="1" bgcolor="${COLOR.border}" style="height:1px;` +
    `background-color:${COLOR.border};font-size:0;line-height:0;">&nbsp;</td></tr>` +
    `</table>`
  );
}

export interface ShellOptions {
  /** `<title>`, and the accessible document title. */
  title: string;
  /** Inbox preview line. Required — an unset preheader shows the wordmark. */
  preheader: string;
  /** Card contents: the caller's own `<tr><td>` rows are not needed, just HTML. */
  body: string;
  /** Extra line above the standard sign-off, e.g. why this email was sent. */
  footerNote?: string;
}

/**
 * The shared shell every string-rendered email is built from: page table, accent
 * masthead, white card, footer.
 *
 * One function rather than a copied block per template, because the properties
 * above are easy to drop one at a time and impossible to notice until a specific
 * client renders it wrong.
 *
 * The masthead is unconditional, and is the same band `templates/EmailLayout.tsx`
 * paints for the digests. Transactional mail used to carry a quiet 15px
 * accent-on-white wordmark instead, which meant the password reset — the only
 * route back into a locked-out account, and for most people the only message
 * Nevarro ever sends them — was the least branded thing the product sent. A
 * `masthead?: boolean` would only add a branch nobody renders, and an unrendered
 * branch in this package is what let the digest go unbranded for so long.
 */
export function renderShell(opts: ShellOptions): string {
  const footerNote = opts.footerNote ? `${escapeText(opts.footerNote)}<br>` : '';
  return (
    `<!doctype html><html lang="en"><head>` +
    `<meta charset="utf-8">` +
    `<meta name="viewport" content="width=device-width,initial-scale=1">` +
    // Tells Gmail/Apple Mail the design is light-only so they leave the stated
    // background colours alone instead of inverting them.
    `<meta name="color-scheme" content="light only">` +
    `<meta name="supported-color-schemes" content="light only">` +
    `<title>${escapeText(opts.title)}</title>` +
    `</head>` +
    `<body style="margin:0;padding:0;width:100%;background-color:${COLOR.pageBg};font-family:${FONT};color:${COLOR.body};-webkit-font-smoothing:antialiased;">` +
    preheaderHtml(opts.preheader) +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLOR.pageBg}" style="background-color:${COLOR.pageBg};">` +
    `<tr><td align="center" style="padding:40px 12px;">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;">` +
    // The card's own padding lives on the body cell below, not here, so the
    // masthead band can run to the card's edges.
    `<tr><td bgcolor="${COLOR.surface}" style="background-color:${COLOR.surface};border:1px solid ${COLOR.border};border-radius:12px;padding:0;">` +
    mastheadHtml() +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">` +
    `<tr><td style="padding:32px;">${opts.body}</td></tr>` +
    `</table>` +
    `</td></tr>` +
    `<tr><td style="padding:0 8px;">` +
    `<p style="font-family:${FONT};font-size:12px;line-height:1.5;color:${COLOR.muted};text-align:center;margin:24px 0 0;">` +
    `${footerNote}Sent by <a href="${SITE_URL}" style="color:${COLOR.muted};text-decoration:underline;">Nevarro</a> — the focused newsletter inbox.` +
    `</p>` +
    `</td></tr>` +
    `</table>` +
    `</td></tr></table>` +
    `</body></html>`
  );
}

/** Plain-text sign-off, so the text alternatives end the same way too. */
export function textFooter(): string[] {
  return ['—', 'Nevarro — the focused newsletter inbox', SITE_URL, ''];
}
