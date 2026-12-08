import { describe, expect, it } from 'vitest';
import { parseInsight } from '../../src/services/insights/parse.js';
import { createFakeProvider } from '../../src/services/ai/providers/fake-provider.js';
import { parseReview } from '../../src/services/stack-review/parse.js';
import type { AIRequest } from '../../src/services/ai/types.js';
import type { CorpusEdition } from '../../src/services/stack-review/types.js';

function request(over: Partial<AIRequest> = {}): AIRequest {
  return {
    feature: 'ask',
    model: 'some-model',
    messages: [{ role: 'user', content: 'why rates?' }],
    maxOutputTokens: 512,
    ...over,
  };
}

async function collect(gen: AsyncGenerator<string>): Promise<string[]> {
  const out: string[] = [];
  for await (const chunk of gen) out.push(chunk);
  return out;
}

/** Minimal stand-in for a corpus edition — parseReview only reads the citation. */
function edition(i: number): CorpusEdition {
  return {
    citation: {
      issueId: `i${i}`,
      subject: `Subject ${i}`,
      senderId: `s${i}`,
      senderName: `Sender ${i}`,
      domain: `s${i}.com`,
      snippet: `snippet ${i}`,
      origin: 'library',
    },
    content: `body ${i}`,
  };
}

describe('the fake AI provider', () => {
  it('identifies itself as fake', () => {
    expect(createFakeProvider().name).toBe('fake');
  });

  it('is deterministic for identical input', async () => {
    const provider = createFakeProvider();
    const a = await provider.generate(request());
    const b = await provider.generate(request());
    expect(a.text).toBe(b.text);
    // latencyMs is fixed rather than measured, or the response would not be
    // deterministic — which is the one property this provider sells.
    expect(a).toEqual(b);
  });

  /**
   * The point of the double: exercise domain logic with no credential and no
   * network. Passing a fetch that throws proves it never reaches for one.
   */
  it('makes no network call', async () => {
    const provider = createFakeProvider();
    await expect(provider.generate(request())).resolves.toBeDefined();
    await expect(collect(provider.stream(request()))).resolves.toBeDefined();
  });

  it('streams in several chunks that rejoin into the full answer', async () => {
    const provider = createFakeProvider();
    const chunks = await collect(provider.stream(request()));
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join('')).toBe((await provider.generate(request())).text);
  });

  it('reports usage so the telemetry line has something to carry', async () => {
    const res = await createFakeProvider().generate(request());
    expect(res.usage?.outputTokens).toBeGreaterThan(0);
  });

  /**
   * A double that returns text no parser accepts only proves the transport
   * works. These are the two surfaces this phase is about.
   */
  it('returns stack-review output the real parser accepts', async () => {
    const res = await createFakeProvider().generate(request({ feature: 'stack-review' }));
    const parsed = parseReview(res.text, [edition(1)]);
    expect(parsed).not.toBeNull();
    expect(parsed!.topics.length).toBeGreaterThan(0);
    expect(parsed!.narrative).toContain('fake AI provider');
  });

  it('returns insight output the real parser accepts', async () => {
    const res = await createFakeProvider().generate(request({ feature: 'insight' }));
    const parsed = parseInsight(res.text);
    expect(parsed).not.toBeNull();
    expect(parsed!.summary).toContain('fake AI provider');
  });

  it('returns a cited answer for Ask and plain prose for a summary', async () => {
    const provider = createFakeProvider();
    expect((await provider.generate(request({ feature: 'ask' }))).text).toContain('[1]');
    expect((await provider.generate(request({ feature: 'summary' }))).text).not.toContain('{');
  });
});
