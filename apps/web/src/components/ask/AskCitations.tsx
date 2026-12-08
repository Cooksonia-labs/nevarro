import type { AskCitation } from '@nevarro/api-client';
import { getRouter } from '../../router';
import { AskNewsletterResults } from './AskNewsletterResults';

export interface AskCitationsProps {
  citations: AskCitation[];
  /** Called after a citation is followed (e.g. to close the panel). */
  onNavigate?: (() => void) | undefined;
}

/**
 * The numbered sources an answer drew from. Issue citations deep-link into the
 * reader (`/issue/:id`); newsletter citations (Discover) open their source URL.
 * The numbers line up with the `[n]` markers in the answer text.
 *
 * Navigation goes through the `router` singleton, not `useNavigate()` — the Ask
 * panel is mounted globally (outside `<RouterProvider>`), so it has no Router
 * hook context.
 */
export function AskCitations({ citations, onNavigate }: AskCitationsProps) {
  if (citations.length === 0) return null;

  // A citation carrying catalog facts is a newsletter the reader could
  // subscribe to, and gets the real Discover card rather than a chip that only
  // links out. The payload's presence is the signal — no mode has to be
  // threaded down here, and an edition-index fallback (which has no catalog
  // facts) still renders as chips.
  const newsletters = citations.filter((c) => c.newsletter);
  if (newsletters.length > 0) {
    return <AskNewsletterResults citations={newsletters} />;
  }

  function follow(citation: AskCitation) {
    if (citation.kind === 'issue') {
      void getRouter().navigate(`/issue/${citation.issueId}`);
      onNavigate?.();
    } else if (citation.url) {
      window.open(citation.url, '_blank', 'noopener,noreferrer');
    }
  }

  // Number FIRST, then group. `[n]` in the answer text indexes the array the
  // server sent, so the displayed number has to come from the original
  // position — renumbering within a group would silently point every marker at
  // the wrong source, and it would look perfectly tidy while doing it.
  const numbered = citations.map((citation, i) => ({ citation, n: i + 1 }));
  const fromLibrary = numbered.filter((x) => x.citation.kind !== 'web');
  const fromWeb = numbered.filter((x) => x.citation.kind === 'web');

  // Only label when both origins are present. On the ordinary library answer —
  // which is nearly every answer — a lone "From your newsletters" heading is
  // noise restating what the panel already is.
  const grouped = fromWeb.length > 0 && fromLibrary.length > 0;

  function renderRow({ citation, n }: { citation: AskCitation; n: number }) {
    return (
      <li key={`${citation.issueId || citation.url || citation.senderId}-${n}`}>
        <button
          type="button"
          onClick={() => follow(citation)}
          className="group flex w-full items-baseline gap-2 rounded-lg border border-[color:var(--material-border)] bg-[color:var(--n-50)] px-2.5 py-1.5 text-left transition-colors hover:bg-[color:var(--n-100)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]"
        >
          <span className="mt-px shrink-0 text-xs font-semibold tabular-nums text-[color:var(--accent)]">
            [{n}]
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-[color:var(--n-900)]">
              {citation.subject}
            </span>
            <span className="block truncate text-xs text-[color:var(--text-muted)]">
              {citation.senderName}
            </span>
          </span>
        </button>
      </li>
    );
  }

  if (!grouped) {
    return (
      <ul className="mt-2 flex flex-col gap-1" aria-label="Sources">
        {numbered.map(renderRow)}
      </ul>
    );
  }

  return (
    <div className="mt-2 flex flex-col gap-2">
      <Group label="From your newsletters" rows={fromLibrary} render={renderRow} />
      <Group label="From the web" rows={fromWeb} render={renderRow} />
    </div>
  );
}

function Group({
  label,
  rows,
  render,
}: {
  label: string;
  rows: { citation: AskCitation; n: number }[];
  render: (row: { citation: AskCitation; n: number }) => React.ReactNode;
}) {
  if (rows.length === 0) return null;
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-[color:var(--text-muted)]">{label}</p>
      <ul className="flex flex-col gap-1" aria-label={label}>
        {rows.map(render)}
      </ul>
    </div>
  );
}
