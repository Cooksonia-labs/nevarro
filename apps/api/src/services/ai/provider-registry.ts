/**
 * `AI_PROVIDER` → an `AIProvider`.
 *
 * The whole point of the layer: this is the only switch on vendor identity in
 * the codebase. Adding a vendor means a case here and a file in `providers/`;
 * no feature, route, or component changes.
 */
import type { Config } from '../../config.js';
import { AIError } from './errors.js';
import { createAnthropicProvider } from './providers/anthropic-provider.js';
import { createFakeProvider } from './providers/fake-provider.js';
import { createGeminiProvider } from './providers/gemini-provider.js';
import type { AIProvider } from './types.js';

export interface ProviderRegistryDeps {
  config: Config;
  /** The existing test seam. Providers that make no request ignore it. */
  fetchImpl?: typeof fetch;
  /** Bypass selection entirely — used by tests that supply their own double. */
  provider?: AIProvider;
}

export function resolveProvider(deps: ProviderRegistryDeps): AIProvider {
  if (deps.provider) return deps.provider;

  // `?? 'anthropic'` rather than a bare switch on the field: the hand-written
  // Config literals in tests aren't typechecked and carry no AI_PROVIDER, so an
  // unguarded switch would fall to `default:` and throw on every AI call in the
  // suite. zod supplies the same default for real config.
  const name = deps.config.AI_PROVIDER ?? 'anthropic';

  switch (name) {
    case 'anthropic': {
      const providerDeps: { config: Config; fetchImpl?: typeof fetch } = { config: deps.config };
      if (deps.fetchImpl) providerDeps.fetchImpl = deps.fetchImpl;
      return createAnthropicProvider(providerDeps);
    }
    case 'fake':
      return createFakeProvider();
    case 'gemini':
      // No `fetchImpl`: the Gemini SDK owns its own transport, so the fetch seam
      // every other provider takes has nothing to inject into. Its tests double
      // the provider (or the SDK client) instead.
      return createGeminiProvider({ config: deps.config });
    default:
      // Unreachable through zod, which rejects an unknown AI_PROVIDER at boot.
      // Reachable through a hand-built Config — i.e. every test — so it stays.
      throw new AIError(
        'unsupported_provider',
        `AI_PROVIDER=${String(name)} has no implementation.`,
        { provider: String(name) },
      );
  }
}
