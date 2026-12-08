import { createBrowserRouter } from 'react-router-dom';
import { routes } from './routes';

let instance: ReturnType<typeof createBrowserRouter> | undefined;

/**
 * The browser router, constructed on first use.
 *
 * Lazy on purpose, and the reason is a real cycle rather than a style
 * preference. `AskCitations` imports this module for imperative navigation (it
 * renders outside the router tree), this module imports the route table, and
 * the route table imports every page — including `AskCitations`. A cycle is
 * harmless while nothing runs at module scope, and fatal the moment something
 * does: whichever side is entered first hands the other a half-initialised
 * module, so an eager `createBrowserRouter(routes)` here saw `routes` as
 * `undefined` and threw. It happened to work only because the app was always
 * entered through `main.tsx`. Building on demand makes both entry orders fine,
 * which is what lets `tests/caddy-spa-fallback.test.ts` import the real routes.
 *
 * The table lives in `routes.tsx` for a second reason — see the note there.
 */
export function getRouter(): ReturnType<typeof createBrowserRouter> {
  return (instance ??= createBrowserRouter(routes));
}
