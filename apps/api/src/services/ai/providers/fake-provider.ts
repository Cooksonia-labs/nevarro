/**
 * A deterministic in-process `AIProvider`.
 *
 * Its job is to let Assistant and Stack Review logic — retrieval, grounding,
 * parsing, citation validation, caching, persistence — be exercised end to end
 * with no external API and no credential. Every existing test injects a
 * `fetchImpl` to fake one specific HTTP call; this fakes the whole provider, so
 * a test can assert on what the domain does with a model answer rather than on
 * the bytes of a request.
 *
 * It is also a real local affordance: `AI_PROVIDER=fake` boots the app with
 * every AI surface populated. `assertProductionReady` refuses it in production.
 *
 * **Feature-shaped output is deliberate, and is the one legitimate place to
 * branch on `AIRequest.feature`.** A double whose job is to stand in for a
 * model has to return something each surface's parser accepts, or it only
 * proves the transport works. It never inspects prompt text beyond echoing a
 * stable excerpt, so output stays deterministic for identical input.
 */
import type { AIProvider, AIRequest, AIResponse } from '../types.js';

/** Split into three so a streaming consumer proves it reassembles chunks. */
const STREAM_CHUNKS = 3;

/**
 * The last user turn, trimmed — enough to make the canned answer visibly
 * related to the question without making it depend on prompt wording.
 */
function lastUserText(request: AIRequest): string {
  const last = [...request.messages].reverse().find((m) => m.role === 'user');
  return (last?.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

function cannedText(request: AIRequest): string {
  switch (request.feature) {
    case 'ask':
      // Cites [1] because Ask always renders the retrieved set as the citation
      // list. With no sources retrieved the marker is invalid, and the citation
      // validator strips it — which is the behaviour worth exercising.
      return `This is a canned answer from the fake AI provider [1]. No model was called.`;

    case 'digest-subject':
      // Plain text, one line, and deliberately a string the real validator
      // accepts: under the 68-character budget, no exclamation mark, no emoji,
      // and no `N new issues` count. A canned value the validator would reject
      // would make every fake-provider digest silently fall back, which is the
      // opposite of what a development double is for.
      return 'A quiet week, and one loud opinion about databases';

    case 'stack-review':
      return JSON.stringify({
        topics: [
          { label: 'Fake topic', trend: 'new', sourceIndices: [1] },
          { label: 'Second fake topic', trend: 'steady', sourceIndices: [1] },
        ],
        narrative: 'A canned review from the fake AI provider. No model was called.',
      });

    case 'insight':
      return JSON.stringify({
        headline: 'Canned insight from the fake provider',
        summary: 'This edition was summarised by the fake AI provider. No model was called.',
        importance_score: 5,
        category: 'other',
        key_points: ['The fake provider is selected', 'No external request was made'],
        entities: ['Nevarro'],
        action_items: [],
      });

    case 'ask-memory':
      // One memory of each kind, shaped to survive the real `parseMemories`:
      // known kinds, slug keys, third-person values, and nothing that trips the
      // PII filter. A local `AI_PROVIDER=fake` run therefore actually
      // accumulates reader memories and exercises the upsert and prune paths.
      return JSON.stringify({
        memories: [
          {
            kind: 'context',
            key: 'fake-provider',
            value: 'Their memories came from the fake AI provider. No model was called.',
          },
          { kind: 'preference', key: 'fake-answer-length', value: 'Prefers concise answers.' },
        ],
      });

    case 'summary':
      return 'A canned summary from the fake AI provider. No model was called.';
  }
}

export function createFakeProvider(): AIProvider {
  return {
    name: 'fake',

    generate(request: AIRequest): Promise<AIResponse> {
      const text = cannedText(request);
      return Promise.resolve({
        text,
        provider: 'fake',
        model: request.model,
        // Fixed, not measured: a real elapsed time would make the response
        // non-deterministic, which is the one property this provider sells.
        latencyMs: 0,
        usage: {
          inputTokens: lastUserText(request).length,
          outputTokens: text.length,
        },
      });
    },

    async *stream(request: AIRequest): AsyncGenerator<string> {
      const text = cannedText(request);
      const size = Math.ceil(text.length / STREAM_CHUNKS);
      for (let i = 0; i < text.length; i += size) {
        yield text.slice(i, i + size);
      }
    },
  };
}
