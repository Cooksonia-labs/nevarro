import { useMemo, useSyncExternalStore } from 'react';
import { resolveTheme, subscribeTheme, type ResolvedTheme } from '../lib/theme';

export interface IssueBodyProps {
  /** Sanitised HTML. Caller is responsible for sanitisation — server-side for shares. */
  html: string;
  /**
   * Optional override for the iframe's title (a11y). Defaults to "Issue body".
   */
  title?: string;
  /**
   * Wrapper className. The iframe inside fills the wrapper.
   */
  className?: string;
}

/**
 * Renders newsletter HTML inside a sandboxed iframe. Scripts, forms, and
 * top-navigation are disallowed by the `sandbox` attribute even if a
 * sanitiser miss lets something through. Anchors inside are allowed to
 * open in a new tab via the proxied HTML's target=_blank rewrite.
 */
/**
 * Light and dark palettes for the iframe document.
 *
 * The iframe is a separate document, so it cannot inherit `html.dark` or any
 * `--n-*` token from the app. The values are therefore duplicated here — the one
 * place in the app where that is unavoidable — and kept deliberately close to
 * `--n-50` / `--n-900` at each end.
 */
const IFRAME_PALETTE: Record<ResolvedTheme, { bg: string; fg: string; link: string }> = {
  light: { bg: '#f8fafc', fg: '#111111', link: '#0052d9' },
  dark: { bg: '#0b1220', fg: '#e2e8f0', link: '#6ea8ff' },
};

export function IssueBody({ html, title = 'Issue body', className }: IssueBodyProps) {
  /*
   * Follow the *app's* theme, not the OS.
   *
   * This used to be a bare `@media (prefers-color-scheme: dark)` inside the
   * srcDoc, with a hardcoded `color:#111` and a permanently-light
   * `bg-neutral-50` on the iframe element. Nevarro's theme is a `class` strategy
   * with an explicit three-way preference (`system` / `light` / `dark`), so any
   * reader who overrides their OS got the opposite of what they asked for: a
   * white page inside a dark app, or a dark one inside a light app. It is most
   * visible on `/s/:token`, where this iframe is the whole screen.
   */
  const theme = useSyncExternalStore<ResolvedTheme>(
    subscribeTheme,
    () => resolveTheme(),
    () => 'light',
  );

  const srcDoc = useMemo(() => {
    // `color-scheme` on the iframe's own `:root`, not just a background colour.
    // The iframe is a separate document with its own scrollbar and canvas, and
    // those follow `color-scheme` rather than anything painted on `body` — so
    // without it a dark reading pane kept a light scrollbar down its edge. Most
    // visible on `/s/:token`, where this iframe is the whole screen.
    const { bg, fg, link } = IFRAME_PALETTE[theme];
    return `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>:root{color-scheme:${theme}}body{margin:0;padding:24px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:${bg};color:${fg};line-height:1.55}img{max-width:100%;height:auto}a{color:${link}}table{max-width:100%}pre{max-width:100%;overflow-x:auto}</style></head><body>${html}</body></html>`;
  }, [html, theme]);

  return (
    <div className={className ?? 'h-full w-full'}>
      <iframe
        title={title}
        srcDoc={srcDoc}
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        className="h-full w-full border-0"
        style={{ background: IFRAME_PALETTE[theme].bg }}
        referrerPolicy="no-referrer"
      />
    </div>
  );
}
