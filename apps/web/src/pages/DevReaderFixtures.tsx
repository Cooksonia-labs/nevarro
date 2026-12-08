import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Prose } from '@nevarro/ui';
import { setThemePreference } from '../lib/theme';
import { sanitizeNewsletterHtml } from '../lib/reader/sanitize';

/**
 * Deterministic, API-free render of the reading surface for visual-regression
 * baselines (`e2e-visual/reader.spec.ts`) — the sibling of `/dev/home-fixtures`.
 *
 * The reader had no visual coverage at all: `e2e-visual/public-screens.spec.ts`
 * excludes authed screens because they need a session, and `prose.css` is the
 * one file styling every publisher's HTML. A change there is invisible to the
 * whole suite, which is how it stayed unexamined.
 *
 * The sample below is not a pretty document. It is deliberately the **ugly**
 * shapes real newsletters send, because those are the ones the stylesheet has
 * to survive:
 *
 *   - nested layout `<table>` scaffolding, the standard HTML-email chassis
 *   - a real data table alongside it, wide enough to exceed a 390px phone —
 *     narrow enough to fit and the width assertions prove nothing
 *   - h1 through h6, including the two that had no rules
 *   - an image carrying width/height, which the sanitizer now keeps so the
 *     browser can reserve the box
 *   - a 1×1 tracking remnant
 *   - a long unbroken URL, which newsletters are full of
 *   - blockquote, `<pre>`, lists, an `<hr>`, and an empty paragraph
 *
 * Rendered through `sanitizeNewsletterHtml`, exactly as the real reader does.
 *
 *   ?theme=light|dark  — page theme
 *   ?size=sm|base|lg   — the reader's type-size preference
 */

/**
 * Inline SVG as a data URI so the fixture never makes a network request and
 * never varies by a byte between runs.
 */
const SAMPLE_IMAGE =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 360">
       <rect width="800" height="360" fill="#c7d2e4"/>
       <circle cx="240" cy="180" r="90" fill="#7f9cc4"/>
       <rect x="380" y="120" width="320" height="120" rx="12" fill="#5b7aa8"/>
     </svg>`,
  );

const SAMPLE_HTML = `
<h1>The week in capital intensity</h1>
<p>The lead paragraph of an ordinary edition, long enough to wrap across
several lines so the measure, the line-height and the hanging punctuation are
all visible at once in a baseline.</p>

<table cellpadding="0" cellspacing="0" border="0" width="600">
  <tbody>
    <tr>
      <td>
        <table cellpadding="0" cellspacing="0" border="0">
          <tbody>
            <tr>
              <td>
                <h2>A section inside two layout tables</h2>
                <p>This is the shape every HTML email arrives in. Nothing here
                is tabular data — it is a chassis for a 600-pixel column that no
                longer exists once the sanitizer has stripped the widths.</p>
                <p><a href="https://example.com/a-very-long-tracking-link-that-would-otherwise-overflow-the-reading-column-entirely">https://example.com/a-very-long-tracking-link-that-would-otherwise-overflow-the-reading-column-entirely</a></p>
              </td>
            </tr>
          </tbody>
        </table>
      </td>
    </tr>
  </tbody>
</table>

<p></p>

<h3>A real data table</h3>
<table>
  <caption>Quarterly figures</caption>
  <thead>
    <tr><th>Quarter</th><th>Revenue</th><th>Change</th><th>Gross margin</th><th>Headcount</th><th>Net retention</th><th>Cash runway</th></tr>
  </thead>
  <tbody>
    <tr><td>Q1</td><td>$1.2M</td><td>+4%</td><td>71.4%</td><td>128</td><td>112%</td><td>19 months</td></tr>
    <tr><td>Q2</td><td>$1.4M</td><td>+17%</td><td>73.1%</td><td>141</td><td>118%</td><td>21 months</td></tr>
    <tr><td>Q3</td><td>$1.1M</td><td>−21%</td><td>69.8%</td><td>147</td><td>104%</td><td>16 months</td></tr>
  </tbody>
</table>

<h4>Heading four</h4>
<h5>Heading five, which had no rule at all</h5>
<h6>Heading six, likewise</h6>

<blockquote>A pulled quote, set in italic against a rule, running long enough
to wrap so the left rule and the indent can both be judged.</blockquote>

<img src="${SAMPLE_IMAGE}" alt="A placeholder illustration with no intrinsic dimensions" />

<ul>
  <li>An unordered item</li>
  <li>A second item, with <code>inline code</code> in it</li>
  <li>A third, containing a nested list
    <ul><li>Nested one</li><li>Nested two</li></ul>
  </li>
</ul>

<ol><li>First</li><li>Second</li><li>Third</li></ol>

<pre><code>const solved = await solveSignupForm(page, {
  email: alias,
  timeoutMs: 30_000,
});</code></pre>

<hr />

<p>A closing paragraph after the rule.<sup><a href="#fn1">1</a></sup></p>
<img src="${SAMPLE_IMAGE}" width="1" height="1" alt="" />
<section role="doc-endnotes">
  <p id="fn1">1. The footnote, in the muted endnote block.</p>
</section>
`;

const SIZES = { sm: 'sm', base: 'base', lg: 'lg' } as const;

export function DevReaderFixturesPage() {
  const [params] = useSearchParams();
  const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
  const sizeParam = params.get('size') ?? 'base';
  const size = (sizeParam in SIZES ? sizeParam : 'base') as keyof typeof SIZES;

  useEffect(() => {
    setThemePreference(theme);
  }, [theme]);

  return (
    <div className="min-h-screen bg-[color:var(--n-50)] py-10">
      <article className="mx-auto px-6" style={{ maxWidth: 720 }}>
        <Prose size={SIZES[size]}>
          {/* Sanitized, exactly as `useIssueBody` does before the real reader
              renders it — not for safety (a module constant is not untrusted)
              but for **fidelity**.

              This used to render `SAMPLE_HTML` raw while noting that production
              sanitizes, which made every baseline a picture of a document the
              reader never sees. The divergence was not cosmetic: the fixture's
              `width="600"` layout tables and `width="1"` pixels reached the CSS
              with their attributes intact, so the screenshots exercised rules
              that could not fire against a real edition, and would have hidden a
              regression in the ones that do. */}
          <div dangerouslySetInnerHTML={{ __html: sanitizeNewsletterHtml(SAMPLE_HTML) }} />
        </Prose>
      </article>
    </div>
  );
}
