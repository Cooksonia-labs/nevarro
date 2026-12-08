import { afterEach, describe, expect, it } from 'vitest';
import type { Config } from '../../src/config.js';
import { messagesRequest } from '../../src/services/ai/messages-endpoint.js';
import { needsSigning, resetCredentialProviderForTests } from '../../src/services/ai/sigv4.js';

/**
 * SigV4 for the AWS Claude surfaces.
 *
 * The signing itself is `@smithy/signature-v4` — the same implementation the
 * AWS SDKs use — so these tests are about *wiring*, not cryptography: that the
 * right surface signs under the right service name, that a static token opts
 * out entirely, and that the signature covers the exact bytes that get sent.
 * That last one is the failure worth guarding: sign one string, send another,
 * and AWS returns a 403 whose message says nothing about why.
 */
function cfg(over: Partial<Config> = {}): Config {
  return {
    ANTHROPIC_PROVIDER: 'anthropic',
    ANTHROPIC_API_KEY: 'sk-test',
    ANTHROPIC_MODEL: 'claude-haiku-4-5-20251001',
    ANTHROPIC_ASK_MODEL: 'claude-sonnet-5',
    ...over,
  } as Config;
}

const AWS_CREDS = {
  AWS_ACCESS_KEY_ID: 'AKIAIOSFODNN7EXAMPLE',
  AWS_SECRET_ACCESS_KEY: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
};

function withAwsCredentials<T>(run: () => Promise<T>): Promise<T> {
  const previous = { ...process.env };
  Object.assign(process.env, AWS_CREDS);
  delete process.env.AWS_PROFILE;
  resetCredentialProviderForTests();
  return run().finally(() => {
    process.env = previous;
    resetCredentialProviderForTests();
  });
}

afterEach(() => resetCredentialProviderForTests());

describe('needsSigning', () => {
  it('is false on the first-party API', () => {
    expect(needsSigning(cfg())).toBe(false);
  });

  it.each(['bedrock', 'aws'] as const)('is true on %s with no static token', (provider) => {
    expect(needsSigning(cfg({ ANTHROPIC_PROVIDER: provider, AWS_REGION: 'us-east-1' }))).toBe(true);
  });

  // A short-term API key is a complete auth path on its own; signing it as well
  // would send two competing credentials.
  it.each(['bedrock', 'aws'] as const)('is false on %s when a token is set', (provider) => {
    expect(
      needsSigning(
        cfg({ ANTHROPIC_PROVIDER: provider, AWS_REGION: 'us-east-1', ANTHROPIC_AUTH_TOKEN: 't' }),
      ),
    ).toBe(false);
  });
});

describe('messagesRequest', () => {
  it('leaves a first-party request unsigned', async () => {
    const { url, headers } = await messagesRequest(cfg(), '{"model":"x"}');
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(headers.authorization).toBeUndefined();
    expect(headers['x-api-key']).toBe('sk-test');
  });

  it('signs a Bedrock request under the bedrock service', async () => {
    await withAwsCredentials(async () => {
      const { headers } = await messagesRequest(
        cfg({
          ANTHROPIC_PROVIDER: 'bedrock',
          ANTHROPIC_API_KEY: undefined,
          AWS_REGION: 'us-east-1',
        }),
        '{"model":"anthropic.claude-opus-5"}',
      );
      expect(headers.authorization).toMatch(/^AWS4-HMAC-SHA256 /);
      expect(headers.authorization).toContain('/us-east-1/bedrock/aws4_request');
      expect(headers['x-amz-date']).toMatch(/^\d{8}T\d{6}Z$/);
    });
  });

  // The two surfaces are different services and sign differently. Getting this
  // wrong produces a valid-looking signature that AWS rejects.
  it('signs a Claude-Platform-on-AWS request under its own service name', async () => {
    await withAwsCredentials(async () => {
      const { headers } = await messagesRequest(
        cfg({ ANTHROPIC_PROVIDER: 'aws', ANTHROPIC_API_KEY: undefined, AWS_REGION: 'eu-west-1' }),
        '{"model":"claude-opus-5"}',
      );
      expect(headers.authorization).toContain('/eu-west-1/aws-external-anthropic/aws4_request');
    });
  });

  it('signs the host it is actually calling', async () => {
    await withAwsCredentials(async () => {
      const { url, headers } = await messagesRequest(
        cfg({
          ANTHROPIC_PROVIDER: 'bedrock',
          ANTHROPIC_API_KEY: undefined,
          AWS_REGION: 'us-east-1',
        }),
        '{}',
      );
      expect(headers.host).toBe(new URL(url).hostname);
      expect(headers.authorization).toContain('host');
    });
  });

  // The signature is over the payload hash. Two different bodies must not
  // produce the same signature, or the transport could send anything.
  it('binds the signature to the body', async () => {
    await withAwsCredentials(async () => {
      const base = cfg({
        ANTHROPIC_PROVIDER: 'bedrock',
        ANTHROPIC_API_KEY: undefined,
        AWS_REGION: 'us-east-1',
      });
      const a = await messagesRequest(base, '{"max_tokens":1}');
      const b = await messagesRequest(base, '{"max_tokens":2}');
      expect(a.headers.authorization).not.toBe(b.headers.authorization);
    });
  });

  it('refuses to sign without a region rather than signing for the wrong one', async () => {
    await withAwsCredentials(async () => {
      await expect(
        messagesRequest(cfg({ ANTHROPIC_PROVIDER: 'bedrock', ANTHROPIC_API_KEY: undefined }), '{}'),
      ).rejects.toThrow(/AWS_REGION/);
    });
  });
});
