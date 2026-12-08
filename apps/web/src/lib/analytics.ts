/**
 * PostHog product analytics — opt-in, per deployment.
 *
 * This used to be the PostHog dashboard snippet inlined in `index.html` with the
 * nevarroapp.com project key hard-coded. In an open-source tree that is wrong
 * twice over: every self-hosted copy, and every `pnpm dev` on a contributor's
 * laptop, would have reported its users' clicks to the upstream project. So the
 * key is now a build variable, and with no key nothing loads at all.
 *
 *   VITE_POSTHOG_KEY   the project's public client key (`phc_…`). Unset = off.
 *   VITE_POSTHOG_HOST  ingestion host. Default `https://us.i.posthog.com`.
 *
 * Like every `VITE_*` value it is baked in at build time: set it as a build arg
 * (`apps/web/Dockerfile`) and rebuild — restarting the service does nothing.
 *
 * CSP: the loader below injects `array.js` from the host's `-assets` twin. The
 * Caddyfile allowlists `https://us-assets.i.posthog.com`; a deployment using
 * another PostHog region or a self-hosted PostHog adds its own assets host to
 * `script-src` there.
 */

type Properties = Record<string, unknown>;

interface PostHogStub {
  __SV?: number;
  __loaded?: boolean;
  _i: unknown[];
  init: (key: string, options: Record<string, unknown>, name?: string) => void;
  [method: string]: unknown;
}

declare global {
  interface Window {
    posthog?: PostHogStub;
  }
}

/**
 * Share and stack tokens are credentials, not identifiers: possession of
 * `/s/<token>` IS permission to read that edition. They ride in the URL, and
 * PostHog captures `$current_url` on every pageview — so without this, every
 * shared link a recipient opens would be replayable by anyone with PostHog
 * access. Redact the token segment out of every URL-shaped property.
 *
 * Same rule the API applies to its own logs (`scrubUrl` in
 * apps/api/src/logger.ts). The event still says a share was viewed; it stops
 * carrying the key.
 */
export function sanitizeProperties(properties: Properties): Properties {
  const redact = (value: unknown) =>
    typeof value === 'string'
      ? value.replace(/\/(s|stack|shares)\/[^/?#]+/g, '/$1/[redacted]')
      : value;
  for (const key of Object.keys(properties)) {
    // Page titles and element text carry what the reader is reading: the
    // reader sets the tab title to the edition's subject, and a click on an
    // inbox row would send its subject and sender. Those are the contents of
    // someone's private newsletters, not product analytics (F-13). Dropped
    // here as well as masked in the config below, so neither layer has to be
    // trusted alone.
    if (/^\$?title$|\$el_text|\$elements_chain/i.test(key)) {
      properties[key] = '[redacted]';
    } else if (/url|pathname|href|referrer/i.test(key)) {
      properties[key] = redact(properties[key]);
    }
  }
  return properties;
}

/** The methods the snippet queues until `array.js` arrives (PostHog's own list). */
const STUB_METHODS =
  'capture identify alias register register_once register_for_session unregister unregister_for_session getFeatureFlag getFeatureFlagPayload isFeatureEnabled reloadFeatureFlags onFeatureFlags onSessionId setPersonProperties group resetGroups reset get_distinct_id get_session_id opt_in_capturing opt_out_capturing has_opted_in_capturing has_opted_out_capturing clear_opt_in_out_capturing set_config startSessionRecording stopSessionRecording captureException'.split(
    ' ',
  );

/**
 * Load PostHog if, and only if, this build was given a key.
 *
 * Returns whether it started, so callers (and tests) can tell. Safe to call
 * more than once; the second call is a no-op.
 */
export function initAnalytics(
  env: { key?: string | undefined; host?: string | undefined } = {
    key: import.meta.env.VITE_POSTHOG_KEY as string | undefined,
    host: import.meta.env.VITE_POSTHOG_HOST as string | undefined,
  },
): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const key = env.key?.trim();
  if (!key) return false;
  if (window.posthog?.__SV) return false;

  const apiHost = env.host?.trim() || 'https://us.i.posthog.com';

  // The dashboard snippet, de-minified: a queueing stub on `window.posthog`
  // plus one async <script> for the real library.
  const stub: PostHogStub = (window.posthog ?? {
    _i: [],
  }) as PostHogStub;
  window.posthog = stub;
  stub._i = stub._i ?? [];
  for (const method of STUB_METHODS) {
    stub[method] = (...args: unknown[]) => {
      (stub._i as unknown[]).push([method, ...args]);
    };
  }
  stub.init = (k, options, name) => {
    stub._i.push([k, options, name]);
  };
  stub.__SV = 1;

  const script = document.createElement('script');
  script.type = 'text/javascript';
  script.crossOrigin = 'anonymous';
  script.async = true;
  script.src = `${apiHost.replace('.i.posthog.com', '-assets.i.posthog.com')}/static/array.js`;
  document.head.appendChild(script);

  stub.init(key, {
    api_host: apiHost,
    defaults: '2026-05-30',
    person_profiles: 'identified_only',
    // Clicks and pageviews are still captured; what an element *says* is not.
    // Autocapture otherwise records the text and attributes of whatever was
    // clicked, which on the inbox is a private newsletter's subject line and
    // sender (F-13).
    mask_all_text: true,
    mask_all_element_attributes: true,
    // Session replay is switched on in the PostHog project, not here, so this
    // code cannot know whether it is running. If it is, record layout and
    // interaction only: the reading surface is newsletter bodies, and PostHog's
    // default masking covers form inputs, not article text.
    session_recording: { maskAllInputs: true, maskTextSelector: '*' },
    sanitize_properties: sanitizeProperties,
  });
  return true;
}
