/**
 * The internal AI contract — what Nevarro asks a model for, and what it gets back.
 *
 * Every AI feature (issue summaries, Ask, per-edition insights, stack reviews)
 * speaks these types and nothing else. No vendor SDK type, no vendor request or
 * response shape, and no vendor-specific field name crosses this boundary: a
 * provider that took an Anthropic-shaped body would not be an abstraction, it
 * would be a rename, and Gemini could never consume it.
 *
 * The shape is deliberately the intersection of what the four existing call
 * sites already send — model, token cap, optional system instruction, a message
 * list — rather than a superset invented for a provider we haven't written yet.
 * Anything a single provider needs and the others don't belongs in that
 * provider, keyed off `Config`.
 */

/**
 * Vendors that can implement `AIProvider`.
 *
 * A *different axis* from `ANTHROPIC_PROVIDER`, which picks which Anthropic
 * surface (first-party / Bedrock / Claude Platform on AWS) the Anthropic
 * provider talks to. This one picks the vendor; that one picks the door.
 *
 * `fake` is the deterministic in-process double; production refuses it.
 */
export type AIProviderName = 'anthropic' | 'gemini' | 'fake';

/**
 * Which product surface a request came from. Carried on the request purely so
 * errors and the telemetry line can name it — a provider must never branch on
 * it, or features start drifting apart inside the layer meant to unify them.
 */
export type AIFeature =
  | 'ask'
  | 'ask-memory'
  | 'stack-review'
  | 'insight'
  | 'summary'
  | 'digest-subject';

export interface AIMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AIRequest {
  feature: AIFeature;
  /**
   * The bare model id, as the feature's own config var holds it. Providers apply
   * their own namespacing (Bedrock's `anthropic.` prefix, say) — callers pass
   * what they read from config and never pre-transform it.
   */
  model: string;
  /** Optional: `summary` sends none, and the wire body must then omit the field. */
  system?: string;
  messages: AIMessage[];
  maxOutputTokens: number;
  /**
   * Optional, and omitted from the wire when absent rather than defaulted here.
   * No feature sets it today; every existing request must stay byte-identical.
   */
  temperature?: number;
  /**
   * Ask the provider to constrain decoding to a JSON object.
   *
   * A *capability* request, not a vendor detail: the feature knows it is going
   * to `JSON.parse` the answer, and each provider decides how (or whether) to
   * honour it. This exists so a provider never has to branch on `feature` to
   * work out whether JSON was wanted — see the note on `AIFeature`.
   *
   * It is a guardrail, never a substitute for validation. A provider may ignore
   * it entirely, and even an honoured one only promises *parseable*, not
   * *correct* — so `parseReview` / `parseInsight` and the citation validators
   * still run on everything that comes back.
   */
  responseFormat?: 'json';
}

/**
 * Token usage, when the provider reports it.
 *
 * Both fields are optional because the streaming path genuinely cannot supply
 * them: Anthropic carries usage on `message_start`/`message_delta` events that
 * the text-delta reader deliberately ignores, and threading a second channel
 * out of an `AsyncGenerator` costs more than the numbers are worth right now.
 * Non-streaming calls always populate both.
 */
export interface AIUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface AIResponse {
  text: string;
  provider: AIProviderName;
  /** The id actually sent on the wire, after any provider-specific namespacing. */
  model: string;
  latencyMs: number;
  usage?: AIUsage;
}

/**
 * One generation, two ways.
 *
 * `stream` is **required**, not optional-with-a-capability-flag. Making it
 * optional would force Ask to carry a "this provider can't stream" branch that
 * no provider takes and no test can reach. A genuinely non-streaming vendor
 * implements `stream` over `generate` in three lines, inside the provider —
 * which is where that adaptation belongs.
 */
export interface AIProvider {
  readonly name: AIProviderName;
  generate(request: AIRequest): Promise<AIResponse>;
  stream(request: AIRequest): AsyncGenerator<string>;
  /**
   * The id this provider will actually send for `request`, before sending it.
   *
   * `generate` reports the wire id on `AIResponse.model`, but `stream` yields
   * bare text and has nowhere to put it — so the telemetry line for a streamed
   * call had to fall back to `request.model`. That was harmless only while every
   * provider sent the id it was given. It stopped being true with Gemini, which
   * ignores `request.model` and reads `AI_MODEL`: the Ask telemetry line
   * attributed a live Gemini call to `claude-sonnet-5`, which is exactly the
   * field you would group by to attribute spend.
   *
   * Optional so a provider that sends `request.model` verbatim needs no code;
   * `ai-service` falls back to `request.model` when it is absent.
   */
  resolveModel?(request: AIRequest): string;
}
