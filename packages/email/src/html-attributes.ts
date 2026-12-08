/**
 * Lets `<td bgcolor="…">` typecheck.
 *
 * `bgcolor` is deprecated in HTML, so `@types/react` carries it on
 * `TableHTMLAttributes` and not on `TdHTMLAttributes`. In email it is not
 * deprecated at all — it is load-bearing. `brand.ts` states the rule this
 * package works to: *explicit `bgcolor` on every painted cell*, because a client
 * that applies its own dark-mode inversion recolours a CSS background and leaves
 * the inlined text alone, which is how a chip ends up as black on black. The
 * attribute is what those clients actually read.
 *
 * So the choice is between putting the colour where the renderer needs it and
 * putting it where React's types happen to allow it. This widens the type rather
 * than moving the attribute onto a wrapping `<table>`, which would satisfy the
 * compiler while quietly weakening what the markup guarantees.
 *
 * A `.ts` module rather than a `.d.ts`: `apps/api` typechecks this package
 * through its imports, and an ambient declaration nothing imports would never
 * enter that program — the augmentation would apply here and fail there. Import
 * it for its side effect wherever a painted `<td>` is written.
 */
import 'react';

declare module 'react' {
  interface TdHTMLAttributes<T> extends HTMLAttributes<T> {
    /** Background colour as a hex triplet, for clients that ignore CSS. */
    bgcolor?: string | undefined;
  }
}
