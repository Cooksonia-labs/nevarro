/**
 * Where a Messages API request goes, and what it carries.
 *
 * Internal to the Anthropic provider — `providers/anthropic-provider.ts` is its
 * only caller. It used to be called directly by all four AI services, each of
 * which had hardcoded the same URL, `x-api-key` header and API version; those
 * services now speak `AIRequest` and name no vendor at all, so this file's job
 * narrowed from "the one place that knows the endpoint" to "which of the three
 * Anthropic surfaces the Anthropic provider talks to, and with which
 * credential".
 *
 * Still a pure function returning `{ url, headers }` rather than a client
 * object: the provider takes the injectable `fetchImpl` that every call site
 * already threaded, and is tested by asserting the exact request it builds.
 * Handing back the two pieces it would otherwise hardcode keeps that seam — and
 * those tests — intact.
 *
 * `messagesRequest` at the bottom is the async wrapper that adds SigV4 on the
 * AWS surfaces. **That is the one the provider calls** — signing hashes the
 * payload, so the signature and the request must be over the same bytes.
 * Calling `messagesEndpoint` directly from the provider would compile, pass
 * every non-AWS test, and 403 on the AWS surfaces only.
 *
 * Note `ANTHROPIC_PROVIDER` (first-party / bedrock / aws) is a different axis
 * from `AI_PROVIDER` (which vendor): this one picks the door, that one picks
 * the vendor.
 */
import type { Config } from '../../config.js';
import { needsSigning, signAwsRequest } from './sigv4.js';

/** Pinned; the wire format these services parse is the 2023-06-01 shape. */
export const ANTHROPIC_VERSION = '2023-06-01';

export interface MessagesEndpoint {
  url: string;
  headers: Record<string, string>;
}

/**
 * Amazon Bedrock namespaces Claude under the vendor that supplies it, so every
 * model id gains an `anthropic.` prefix there. The first-party API and Claude
 * Platform on AWS (Anthropic-operated, same-day parity) both take the bare id.
 *
 * Applied here rather than in the config defaults so one deployment can change
 * `ANTHROPIC_PROVIDER` without also rewriting every model env var.
 */
export function modelFor(config: Config, model: string): string {
  if (config.ANTHROPIC_PROVIDER !== 'bedrock') return model;
  return model.startsWith('anthropic.') ? model : `anthropic.${model}`;
}

/**
 * Build the endpoint for the configured provider.
 *
 * Callers must gate on `isSummaryConfigured` / `isAskConfigured` / etc. first —
 * this assumes credentials are present and does not check them, matching the
 * behaviour the call sites already relied on.
 */
export function messagesEndpoint(config: Config): MessagesEndpoint {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'anthropic-version': ANTHROPIC_VERSION,
  };

  // Exactly one credential goes on the request. Sending both an api key and a
  // bearer token is an authentication error, not a fallback.
  if (config.ANTHROPIC_AUTH_TOKEN) {
    headers.authorization = `Bearer ${config.ANTHROPIC_AUTH_TOKEN}`;
    // On the first-party API a bearer token is an OAuth token, and /v1/messages
    // rejects it without this beta opt-in — so the "just swap the credential"
    // path fails 401 with a valid token unless the header rides along. The AWS
    // surfaces authenticate differently and don't take it.
    if (config.ANTHROPIC_PROVIDER === 'anthropic') {
      headers['anthropic-beta'] = 'oauth-2025-04-20';
    }
  } else {
    headers['x-api-key'] = config.ANTHROPIC_API_KEY ?? '';
  }

  switch (config.ANTHROPIC_PROVIDER) {
    case 'bedrock':
      return {
        url: `https://bedrock-mantle.${requireRegion(config)}.api.aws/anthropic/v1/messages`,
        headers,
      };
    case 'aws':
      return {
        url: `https://aws-external-anthropic.${requireRegion(config)}.api.aws/v1/messages`,
        headers,
      };
    default:
      return { url: 'https://api.anthropic.com/v1/messages', headers };
  }
}

/**
 * Both AWS surfaces put the region in the hostname and neither has a default —
 * unlike the legacy Bedrock client, which fell back to `us-east-1`. Failing
 * loudly beats resolving `https://bedrock-mantle.undefined.api.aws`.
 */
function requireRegion(config: Config): string {
  if (!config.AWS_REGION) {
    throw new Error(
      `ANTHROPIC_PROVIDER=${config.ANTHROPIC_PROVIDER} requires AWS_REGION (no default exists).`,
    );
  }
  return config.AWS_REGION;
}

/**
 * The endpoint plus, on the AWS surfaces, a SigV4-signed header set.
 *
 * Call sites use this rather than `messagesEndpoint` directly, because signing
 * needs the serialized body and must sign exactly the bytes that get sent.
 * `messagesEndpoint` stays pure and synchronous — it is what the request-shape
 * tests assert against — and this is the thin async wrapper over it.
 */
export async function messagesRequest(config: Config, body: string): Promise<MessagesEndpoint> {
  const endpoint = messagesEndpoint(config);
  if (!needsSigning(config)) return endpoint;
  return {
    url: endpoint.url,
    headers: await signAwsRequest(config, {
      url: endpoint.url,
      headers: endpoint.headers,
      body,
    }),
  };
}
