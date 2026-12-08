import { Sha256 } from '@aws-crypto/sha256-js';
import { defaultProvider } from '@aws-sdk/credential-provider-node';
import { HttpRequest } from '@smithy/protocol-http';
import { SignatureV4 } from '@smithy/signature-v4';
import type { Config } from '../../config.js';

/**
 * SigV4 signing for the AWS Claude surfaces.
 *
 * The transport is plain `fetch` — four services share it, each with an
 * injectable `fetchImpl` their tests assert against — so this signs a request
 * rather than replacing the transport with an SDK client. That keeps the
 * streaming path in `services/ask/service.ts`, which reads SSE straight off a
 * `ReadableStream`, exactly as it is.
 *
 * The signing itself is **not** hand-rolled. `@smithy/signature-v4` is the same
 * implementation the AWS SDKs use, and `defaultProvider` resolves
 * credentials the standard way — environment variables, shared config, SSO,
 * container and IMDS roles — so an operator can supply credentials however
 * their deployment already does, rather than however this file guessed.
 *
 * Not used when `ANTHROPIC_AUTH_TOKEN` is set: a short-term API key is its own
 * complete auth path and must not also be signed.
 */

/** Service names the two AWS surfaces sign under. They are not the same. */
const SIGNING_SERVICE = {
  bedrock: 'bedrock',
  aws: 'aws-external-anthropic',
} as const;

/**
 * Resolved once per process. The provider chain caches and refreshes
 * credentials itself; constructing it per request would re-walk the chain —
 * including, on an instance role, an IMDS round trip — on every model call.
 */
let credentials: ReturnType<typeof defaultProvider> | null = null;

function credentialProvider(): ReturnType<typeof defaultProvider> {
  credentials ??= defaultProvider();
  return credentials;
}

/** Exposed for tests; the cached provider would otherwise leak between cases. */
export function resetCredentialProviderForTests(): void {
  credentials = null;
}

export interface SignableRequest {
  url: string;
  headers: Record<string, string>;
  /** The exact serialized body that will be sent. */
  body: string;
}

/**
 * Return `headers` signed for the configured AWS surface.
 *
 * The body must be byte-identical to what is actually sent — SigV4 hashes the
 * payload, so serializing twice (or letting `fetch` re-serialize an object)
 * produces a signature that does not match and a 403 that says nothing useful.
 */
export async function signAwsRequest(
  config: Config,
  request: SignableRequest,
): Promise<Record<string, string>> {
  const service = SIGNING_SERVICE[config.ANTHROPIC_PROVIDER as keyof typeof SIGNING_SERVICE];
  if (!service) return request.headers;
  if (!config.AWS_REGION) {
    // `loadConfig` rejects this at boot, so reaching here means the config was
    // built by hand. Fail loudly rather than sign for the wrong region.
    throw new Error(`AWS_REGION is required to sign requests for ${config.ANTHROPIC_PROVIDER}`);
  }

  const url = new URL(request.url);
  const signer = new SignatureV4({
    service,
    region: config.AWS_REGION,
    credentials: credentialProvider(),
    sha256: Sha256,
  });

  const signed = await signer.sign(
    new HttpRequest({
      method: 'POST',
      protocol: url.protocol,
      hostname: url.hostname,
      path: url.pathname,
      // SigV4 requires a `host` header, and it must match what is signed.
      headers: { ...request.headers, host: url.hostname },
      body: request.body,
    }),
  );

  return signed.headers as Record<string, string>;
}

/** Whether this configuration needs a signed request at all. */
export function needsSigning(config: Config): boolean {
  if (config.ANTHROPIC_PROVIDER === 'anthropic') return false;
  // A short-term key or auth token authenticates on its own.
  return !config.ANTHROPIC_AUTH_TOKEN;
}
