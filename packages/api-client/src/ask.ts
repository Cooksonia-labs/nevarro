/**
 * Ask assistant — shared types + the SSE parser for the streamed messages
 * endpoint. The client methods live in `client.ts` (they need the configured
 * baseUrl + auth); the wire types and the pure `parseAskSse` reader live here so
 * web, mobile, and tests share one source of truth.
 */

export type AskModeName = 'this_issue' | 'library' | 'discover';

/**
 * The catalog facts behind a `kind: 'newsletter'` citation.
 *
 * Present only for catalog-sourced Discover results. Shaped to map 1:1 onto the
 * web app's `DiscoverItem`, so the assistant can render the *same*
 * `DiscoverCard` the Discover space does — with a real subscribe button —
 * rather than a lookalike that drifts from it.
 *
 * Every value here comes from the catalog. The model never supplies one, which
 * is what stops it inventing a newsletter, a reader count or a signup link.
 */
export interface CitationNewsletter {
  id: string;
  name: string;
  domain: string;
  description: string;
  signupUrl: string;
  subscribed: boolean;
  paid: boolean;
  plans: { label: string | null; priceCents: number; period: string | null; url: string | null }[];
  source: 'catalog' | 'web';
  category?: string | undefined;
  subscribers?: number | undefined;
  hot?: boolean | undefined;
  founded?: string | undefined;
  author?: string | undefined;
}

/**
 * A source an answer cites.
 *
 * `issue` — an edition in the reader's library. `newsletter` — a subscribe-able
 * publication (Discover). `web` — a public news article blended into a
 * `library` answer when the question named a time window; it has no `issueId`,
 * only a `url`.
 */
export interface AskCitation {
  issueId: string;
  subject: string;
  senderId: string;
  senderName: string;
  snippet: string;
  kind: 'issue' | 'newsletter' | 'web';
  receivedAt?: string;
  url?: string;
  /** Catalog facts for a Discover hit — lets the UI render a real card. */
  newsletter?: CitationNewsletter;
}

export interface AskConversationSummary {
  id: string;
  mode: AskModeName;
  boundIssueId: string | null;
  title: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AskMessageDto {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: AskCitation[];
  createdAt: string;
}

export interface AskConversationDetail extends AskConversationSummary {
  messages: AskMessageDto[];
}

/** A durable fact Ask learned about the reader. The internal dedupe key is never sent. */
export interface AskMemoryDto {
  id: string;
  kind: 'CONTEXT' | 'INTEREST' | 'PREFERENCE';
  value: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAskConversationInput {
  mode: AskModeName;
  /** The issue a `this_issue` chat is pinned to; ignored in other modes. */
  issueId?: string;
}

/**
 * What sort of turn the server decided this was. `social`/`meta` mean it
 * skipped retrieval, so there are no citations and none are coming.
 */
export type AskTurnKind = 'social' | 'meta' | 'content';

/** One event on the messages SSE stream. */
export type AskStreamEvent =
  | { type: 'sources'; citations: AskCitation[]; kind: AskTurnKind }
  | { type: 'token'; text: string }
  | { type: 'warming_up'; message: string }
  | { type: 'error'; message: string }
  | { type: 'done'; messageId: string };

/** Narrow an untrusted `kind` off the wire, defaulting to the pre-existing behaviour. */
function asTurnKind(value: unknown): AskTurnKind {
  return value === 'social' || value === 'meta' ? value : 'content';
}

/** Map a named SSE frame + its JSON data to a typed event, or null to skip. */
export function mapAskEvent(name: string, data: string): AskStreamEvent | null {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(data) as Record<string, unknown>;
  } catch {
    return null;
  }
  switch (name) {
    case 'sources':
      return {
        type: 'sources',
        citations: (parsed.citations as AskCitation[]) ?? [],
        // An API that predates the field sends no `kind`. `content` is the
        // right default: it is what every turn was before the distinction
        // existed, and it keeps the panel's copy honest about retrieval.
        kind: asTurnKind(parsed.kind),
      };
    case 'token':
      return { type: 'token', text: String(parsed.text ?? '') };
    case 'warming_up':
      return { type: 'warming_up', message: String(parsed.message ?? '') };
    case 'error':
      return { type: 'error', message: String(parsed.message ?? '') };
    case 'done':
      return { type: 'done', messageId: String(parsed.messageId ?? '') };
    default:
      return null;
  }
}

/**
 * Parse an `event:`/`data:` SSE body into typed Ask events. Buffers across chunk
 * boundaries and resets the event name on the blank line between frames.
 */
export async function* parseAskSse(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<AskStreamEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let eventName = 'message';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '');
        buffer = buffer.slice(newline + 1);
        if (line === '') {
          eventName = 'message'; // frame boundary
        } else if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          const evt = mapAskEvent(eventName, line.slice(5).trim());
          if (evt) yield evt;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
