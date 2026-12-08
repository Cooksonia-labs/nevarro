import { describe, expect, it } from 'vitest';
import type { Config } from '../../src/config.js';
import {
  ANTHROPIC_VERSION,
  messagesEndpoint,
  modelFor,
} from '../../src/services/ai/messages-endpoint.js';

/**
 * The one place that knows where a Messages API request goes. Four services
 * share it, so a mistake here is a mistake in summaries, Ask, insights and
 * stack reviews at once.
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

describe('messagesEndpoint', () => {
  it('defaults to the first-party API with an api-key header', () => {
    const { url, headers } = messagesEndpoint(cfg());
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(headers['x-api-key']).toBe('sk-test');
    expect(headers['anthropic-version']).toBe(ANTHROPIC_VERSION);
    expect(headers.authorization).toBeUndefined();
  });

  it('sends a bearer token instead of an api key when one is set', () => {
    const { headers } = messagesEndpoint(cfg({ ANTHROPIC_AUTH_TOKEN: 'tok-123' }));
    expect(headers.authorization).toBe('Bearer tok-123');
    // Sending both is an auth error at the API, so the token has to win outright.
    expect(headers['x-api-key']).toBeUndefined();
  });

  // A bearer token on the first-party API is an OAuth token, and /v1/messages
  // rejects it with a 401 unless this beta opt-in rides along — so "just swap
  // the credential" fails with a perfectly valid token and no clue why.
  it('opts into the OAuth beta when bearing a token against the first-party API', () => {
    const { headers } = messagesEndpoint(cfg({ ANTHROPIC_AUTH_TOKEN: 'tok-123' }));
    expect(headers['anthropic-beta']).toBe('oauth-2025-04-20');
  });

  it('omits the OAuth beta on the AWS surfaces, which authenticate differently', () => {
    for (const provider of ['bedrock', 'aws'] as const) {
      const { headers } = messagesEndpoint(
        cfg({ ANTHROPIC_PROVIDER: provider, AWS_REGION: 'us-east-1', ANTHROPIC_AUTH_TOKEN: 't' }),
      );
      expect(headers['anthropic-beta'], provider).toBeUndefined();
    }
  });

  it('sends no api-key header at all when only a token is configured', () => {
    const { headers } = messagesEndpoint(
      cfg({ ANTHROPIC_API_KEY: undefined, ANTHROPIC_AUTH_TOKEN: 'tok-123' }),
    );
    expect(headers['x-api-key']).toBeUndefined();
  });

  it('targets the Bedrock host for the bedrock provider', () => {
    const { url } = messagesEndpoint(
      cfg({ ANTHROPIC_PROVIDER: 'bedrock', AWS_REGION: 'us-east-1' }),
    );
    expect(url).toBe('https://bedrock-mantle.us-east-1.api.aws/anthropic/v1/messages');
  });

  it('targets the Claude-Platform-on-AWS host for the aws provider', () => {
    const { url } = messagesEndpoint(cfg({ ANTHROPIC_PROVIDER: 'aws', AWS_REGION: 'eu-west-1' }));
    expect(url).toBe('https://aws-external-anthropic.eu-west-1.api.aws/v1/messages');
  });

  // Neither AWS surface has a default region. Without this the hostname
  // silently becomes `...undefined.api.aws` and every call fails at DNS with
  // nothing pointing at the missing env var.
  it.each(['bedrock', 'aws'] as const)('refuses to build a %s URL with no region', (provider) => {
    expect(() => messagesEndpoint(cfg({ ANTHROPIC_PROVIDER: provider }))).toThrow(/AWS_REGION/);
  });
});

describe('modelFor', () => {
  it('leaves the id alone on the first-party API', () => {
    expect(modelFor(cfg(), 'claude-sonnet-5')).toBe('claude-sonnet-5');
  });

  it('leaves the id alone on Claude Platform on AWS', () => {
    expect(
      modelFor(cfg({ ANTHROPIC_PROVIDER: 'aws', AWS_REGION: 'us-east-1' }), 'claude-opus-5'),
    ).toBe('claude-opus-5');
  });

  it('prefixes the vendor namespace on Bedrock', () => {
    expect(
      modelFor(cfg({ ANTHROPIC_PROVIDER: 'bedrock', AWS_REGION: 'us-east-1' }), 'claude-opus-5'),
    ).toBe('anthropic.claude-opus-5');
  });

  // An operator who already wrote the Bedrock-style id into the env var should
  // not end up calling `anthropic.anthropic.claude-opus-5`.
  it('does not double-prefix an id that already carries the namespace', () => {
    expect(
      modelFor(
        cfg({ ANTHROPIC_PROVIDER: 'bedrock', AWS_REGION: 'us-east-1' }),
        'anthropic.claude-opus-5',
      ),
    ).toBe('anthropic.claude-opus-5');
  });
});
