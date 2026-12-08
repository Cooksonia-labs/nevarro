import type { AskCitation, AskMessageDto, AskTurnKind } from '@nevarro/api-client';
import { AskCitations } from './AskCitations.js';

/**
 * What to say above a bare source list.
 *
 * Discover results are newsletters the reader does *not* have, so "in your
 * newsletters" is wrong for them — it describes the library corpus. Keyed off
 * the citations themselves rather than the mode, for the same reason
 * `AskCitations` is: the payload already knows what it is.
 */
function introFor(citations: AskCitation[]): string {
  return citations.some((c) => c.newsletter)
    ? 'Newsletters you could subscribe to:'
    : 'Here\u2019s what I found in your newsletters:';
}

/** A finalized turn. */
export function AskMessage({
  message,
  onNavigate,
}: {
  message: AskMessageDto;
  onNavigate?: () => void;
}) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-[color:var(--accent)] px-3.5 py-2 text-sm text-[color:var(--n-50)]">
          {message.content}
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col">
      {message.content ? (
        <div className="max-w-[92%] whitespace-pre-wrap rounded-2xl rounded-bl-sm bg-[color:var(--n-100)] px-3.5 py-2 text-sm text-[color:var(--n-900)]">
          {message.content}
        </div>
      ) : (
        // Only when there is something to introduce. This line used to render
        // for any empty assistant turn, so a greeting — which retrieves
        // nothing — announced a find and then showed an empty list.
        message.citations.length > 0 && (
          <p className="text-sm italic text-[color:var(--text-muted)]">
            {introFor(message.citations)}
          </p>
        )
      )}
      <AskCitations citations={message.citations} onNavigate={onNavigate} />
    </div>
  );
}

/** The in-flight assistant answer as it streams (or the pre-key warming preview). */
export function AskStreamingMessage({
  text,
  citations,
  warming,
  kind = 'content',
  onNavigate,
}: {
  text: string;
  citations: AskCitation[];
  warming: string | null;
  /** Small talk skips retrieval, so the placeholder must not claim otherwise. */
  kind?: AskTurnKind;
  onNavigate?: () => void;
}) {
  return (
    <div className="flex flex-col">
      {text ? (
        <div className="max-w-[92%] whitespace-pre-wrap rounded-2xl rounded-bl-sm bg-[color:var(--n-100)] px-3.5 py-2 text-sm text-[color:var(--n-900)]">
          {text}
          <span className="ml-0.5 inline-block h-3.5 w-1.5 translate-y-0.5 animate-pulse bg-[color:var(--accent)] motion-reduce:animate-none" />
        </div>
      ) : warming ? (
        <p className="text-sm text-[color:var(--text-muted)]">{warming}</p>
      ) : (
        <p className="text-sm italic text-[color:var(--text-muted)]">
          {kind === 'content' ? 'Reading your newsletters…' : 'One moment…'}
        </p>
      )}
      <AskCitations citations={citations} onNavigate={onNavigate} />
    </div>
  );
}
