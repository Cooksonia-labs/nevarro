import { Wordmark } from '@nevarro/ui';

/**
 * Print-only footer (Task 4.14 step 6). Hidden on screen, revealed when
 * the user hits Cmd+P on /issue/:id or the stats pages, so a printed
 * sheet carries the brand mark instead of trailing off into white.
 *
 * The mark inks via `currentColor`; print.css forces the page to
 * black-on-white, so it lands as a clean black lockup on paper.
 */
export function PrintFooter() {
  return (
    <footer
      aria-hidden
      className="hidden items-center justify-between border-t border-black/20 pt-3 text-black print:mt-10 print:flex"
    >
      <Wordmark size={18} />
      <span className="text-[10px] uppercase tracking-[0.14em] text-black/60">
        Printed from Nevarro · nevarroapp.com
      </span>
    </footer>
  );
}
