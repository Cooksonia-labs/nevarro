import { renderToString } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '@nevarro/api-client';
import { ApiProvider, AuthProvider, authQueryKey, createQueryClient } from '@nevarro/hooks';
import { LanguageProvider } from './lib/i18n/language';
import { routes } from './routes';
import { CANONICAL_ORIGIN } from './lib/config';

/**
 * The server half of the build. Imported only by `scripts/prerender.mjs`, never
 * by the app — it is a second entry point, not a replacement for `main.tsx`.
 *
 * It deliberately does NOT import `main.tsx`, which calls `initTheme()`,
 * `captureUtm()` and `captureRef()` at module scope (all three touch
 * `window`/`localStorage`), imports `./index.css`, and mounts nine providers
 * plus eight global widgets. Reusing it would mean making all of that
 * SSR-tolerant to render a marketing page.
 *
 * Four providers, not nine: no public page calls `useToast`, `useTTS`,
 * `useAsk` or `useSecurityCheck`, so `ToastProvider`, `TTSProvider`,
 * `AskProvider` and `SecurityCheckProvider` are omitted along with the delight
 * widgets. If a public page ever needs one, the render throws here rather than
 * silently emitting a broken page — which is the behaviour we want.
 */

/**
 * Any network call reached during render is a bug, not a slow path. Effects do
 * not run under `renderToString`, so nothing legitimate fetches; a request here
 * would mean the build depends on a live API, which is exactly what must not be
 * true inside `docker build`. Fail loudly instead of hanging or half-rendering.
 */
const forbiddenFetch: typeof fetch = (input) => {
  throw new Error(
    `pre-render attempted a network request to ${String(input)} — ` +
      'nothing should fetch during renderToString. Seed the query cache instead.',
  );
};

export interface RenderedRoute {
  /** Markup for the `<div id="root">`. */
  html: string;
  /** The route path that actually matched, so the caller can catch a silent fall-through to `*`. */
  leafPath: string | undefined;
}

export async function renderRoute(path: string): Promise<RenderedRoute> {
  const queryClient = createQueryClient();

  // The one piece of state a pre-render has to assert: nobody is signed in.
  // `AuthProvider` derives `isLoading` from a react-query `useQuery` for
  // `/auth/me`, and a cache entry present at first render makes that query
  // settled — so `Home.tsx` takes its `LandingPage` branch instead of rendering
  // a `LoadingState` no crawler can read. `authQueryKey()` is already the public
  // handle on this entry and `setQueryData(key, null)` is already the in-repo
  // idiom for "settled, signed out" (see the logout path in use-auth.tsx and
  // `onUnauthorized` in lib/api.ts), so this adds no new API to a shared package.
  queryClient.setQueryData(authQueryKey(), null);

  const apiClient = createApiClient({
    baseUrl: CANONICAL_ORIGIN,
    fetch: forbiddenFetch,
    onUnauthorized: () => {},
  });

  const handler = createStaticHandler(routes);
  const context = await handler.query(new Request(`${CANONICAL_ORIGIN}${path}`));

  if (context instanceof Response) {
    throw new Error(
      `pre-rendering ${path} produced a ${context.status} redirect rather than a page. ` +
        'A route that redirects has nothing to pre-render — remove it from PRERENDER_ROUTES.',
    );
  }

  const router = createStaticRouter(routes, context);
  const html = renderToString(
    <LanguageProvider>
      <QueryClientProvider client={queryClient}>
        <ApiProvider client={apiClient}>
          <AuthProvider>
            <StaticRouterProvider router={router} context={context} hydrate={false} />
          </AuthProvider>
        </ApiProvider>
      </QueryClientProvider>
    </LanguageProvider>,
  );

  return { html, leafPath: context.matches.at(-1)?.route.path };
}

export {
  ALL_PRERENDER_ROUTES,
  SITEMAP_ROUTES,
  NOT_FOUND_ROUTE,
  SHELL_FILE,
} from './lib/public-meta';
export { DEFAULT_TITLE, DEFAULT_DESCRIPTION } from './lib/page-meta';
/**
 * The pre-renderer needs this to build an `og:url` for a page that claims no
 * canonical. A noindex page still has one correct address; it just is not
 * asking to be indexed at it.
 */
export { CANONICAL_ORIGIN } from './lib/config';
