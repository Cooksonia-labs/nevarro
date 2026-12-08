import DOMPurify from 'dompurify';

const ALLOWED_TAGS = [
  'a',
  'abbr',
  'address',
  'article',
  'aside',
  'b',
  'blockquote',
  'br',
  'caption',
  'cite',
  'code',
  'col',
  'colgroup',
  'data',
  'dd',
  'del',
  'details',
  'dfn',
  'div',
  'dl',
  'dt',
  'em',
  'figcaption',
  'figure',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'i',
  'img',
  'ins',
  'kbd',
  'li',
  'mark',
  'nav',
  'ol',
  'p',
  'pre',
  'q',
  's',
  'samp',
  'section',
  'small',
  'span',
  'strong',
  'sub',
  'summary',
  'sup',
  'table',
  'tbody',
  'td',
  'tfoot',
  'th',
  'thead',
  'time',
  'tr',
  'u',
  'ul',
  'var',
  'wbr',
];

const ALLOWED_ATTR = [
  'href',
  'name',
  'target',
  'rel',
  'src',
  'srcset',
  'sizes',
  'alt',
  'title',
  'id',
  'class',
  'role',
  'aria-label',
  'aria-labelledby',
  'aria-describedby',
  'colspan',
  'rowspan',
  // Intrinsic image size. Both are inert — no script vector, no URL — and
  // without them the browser has no ratio to reserve, so every image in an
  // edition pops the text down as it decodes. Browsers derive `aspect-ratio`
  // from this pair, which is the actual fix for that shift; `prose.css` keeps
  // `max-width: 100%` and `height: auto` so the image still scales down.
  //
  // They also reach non-image tags — a publisher's `<table width="600">` keeps
  // its attribute now. That is contained by `max-width: 100%` on
  // `.prose-nevarro table`, and `reader-width.test.ts` pins it: a 600px table in
  // a 390px viewport must not scroll the page.
  'width',
  'height',
  'data-footnote-ref',
  'data-footnote-id',
];

export function sanitizeNewsletterHtml(html: string): string {
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    // `data-*` attributes, not `data:` URLs — a different axis, and very easy to
    // misread as covering both.
    //
    // On `data:` URLs specifically, the measured behaviour is: DOMPurify strips
    // them from `<a href>` (both `text/html` and image types) because `a` is not
    // in its built-in `DATA_URI_TAGS`, and keeps them on `<img src>` because
    // `img` is. That is the right split and it needs no intervention. An `<img>`
    // pointed at `data:text/html` is not a document — it fails to decode and
    // nothing runs; an SVG loaded through `<img src>` has scripting disabled by
    // the browser, so an `onload` inside it never fires. The navigable case is
    // the one that is already closed.
    //
    // Closing the inert `<img>` case would take a DOMPurify lifecycle hook, and
    // `tests/sanitizer-invariants.test.ts` forbids those for a good reason:
    // they live on a module-level singleton and make five open advisories
    // reachable. Five real advisories for no gain is a bad trade — do not add
    // one here. (That test scans this file for the API name as a literal
    // string, so it is deliberately not spelled out.)
    ALLOW_DATA_ATTR: false,
    FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'input', 'button'],
    FORBID_ATTR: ['style', 'onerror', 'onload', 'onclick'],
  });
}
