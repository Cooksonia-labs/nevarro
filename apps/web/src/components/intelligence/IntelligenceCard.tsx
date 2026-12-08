import { useState } from 'react';
import type { IntelligenceItem, IntelligenceStory } from '@nevarro/api-client';
import { NewsletterLogo } from '../inbox/NewsletterLogo';
import { rowTimeLabel } from '../home/home-format';
import { ImportanceMeter } from './ImportanceMeter';

export interface IntelligenceCardProps {
  story: IntelligenceStory;
  onOpenReader: (issueId: string) => void;
}

/**
 * One story, reduced to what you actually need to know.
 *
 * Every card used to render its headline, summary, every key point and a boxed
 * "Worth doing" list, all at once. Twenty of those is a wall of text — on a real
 * production day the feed carried 21 editions averaging four key points each,
 * and the reader had to read everything to find anything.
 *
 * So the card leads with the two things that let someone triage — headline and
 * summary — and puts the detail one click away. The scan line stays constant
 * height whatever an edition happens to contain, which is what makes a column of
 * these readable.
 *
 * Every field is a plain React text node. Insight text comes from a language
 * model, so it is never markup and never goes near `dangerouslySetInnerHTML`.
 */
export function IntelligenceCard({ story, onOpenReader }: IntelligenceCardProps) {
  const [open, setOpen] = useState(false);
  const { lead, alsoIn, senderCount } = story;
  const hasDetail = lead.keyPoints.length > 0 || lead.actionItems.length > 0;

  return (
    <article
      data-testid={`intelligence-card-${lead.issueId}`}
      className="rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-5"
    >
      <div className="flex items-start justify-between gap-4">
        <h3 className="font-serif text-xl font-semibold leading-snug text-[color:var(--n-900)]">
          {lead.headline}
        </h3>
        <div className="shrink-0 pt-1">
          <ImportanceMeter score={lead.importanceScore} />
        </div>
      </div>

      {/* The summary is the card — it is what lets someone triage without
          opening anything — so it reads at a reading step in full-strength ink,
          not as a 15px caption in n-700. The headline moved up a step with it:
          at 17px under a 19px headline the two were within 2px of each other
          and the card had no lead at all. Key points below stay at 14px; they
          are detail behind a disclosure and must not compete with this. */}
      <p className="mt-2 text-prose-base leading-relaxed text-[color:var(--n-900)]">
        {lead.summary}
      </p>

      {/* Sources, time, and the two controls — one quiet row rather than a
          stack. `alsoIn` is what makes a story cross-newsletter, so it belongs
          on the scan line, not hidden behind the disclosure. */}
      <div className="mt-3.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <SourceRow lead={lead} alsoIn={alsoIn} senderCount={senderCount} />

        <span className="text-[13px] text-[color:var(--text-muted)]">
          {rowTimeLabel(lead.receivedAt)}
        </span>

        <div className="ml-auto flex items-center gap-3">
          {hasDetail && (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              data-testid={`intelligence-detail-${lead.issueId}`}
              className="text-[13px] font-medium text-[color:var(--text-muted)] transition-colors hover:text-[color:var(--n-900)]"
            >
              {open ? 'Less' : 'Details'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenReader(lead.issueId)}
            data-testid={`intelligence-read-${lead.issueId}`}
            className="text-[13px] font-semibold text-[color:var(--accent)] transition-opacity hover:opacity-80"
          >
            Read →
          </button>
        </div>
      </div>

      {open && hasDetail && (
        <div className="mt-4 border-t border-[color:var(--n-200)] pt-3.5">
          {lead.keyPoints.length > 0 && (
            <ul className="space-y-1.5">
              {lead.keyPoints.map((point) => (
                <li
                  key={point}
                  className="flex gap-2.5 text-[14px] leading-relaxed text-[color:var(--n-700)]"
                >
                  <span aria-hidden="true" className="select-none text-[color:var(--text-muted)]">
                    •
                  </span>
                  <span>{point}</span>
                </li>
              ))}
            </ul>
          )}

          {lead.actionItems.length > 0 && (
            <div className="mt-3.5">
              <h4 className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-[color:var(--text-muted)]">
                Worth doing
              </h4>
              <ul className="space-y-1">
                {lead.actionItems.map((action) => (
                  <li
                    key={action}
                    className="text-[14px] leading-relaxed text-[color:var(--n-700)]"
                  >
                    {action}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {alsoIn.length > 0 && (
            <ul className="mt-3.5 space-y-1.5 border-t border-[color:var(--n-200)] pt-3.5">
              {alsoIn.map((other) => (
                <li key={other.issueId} className="flex items-center gap-2.5">
                  <NewsletterLogo domain={other.senderDomain} name={other.senderName} size={16} />
                  <button
                    type="button"
                    onClick={() => onOpenReader(other.issueId)}
                    className="truncate text-left text-[13px] text-[color:var(--n-700)] hover:text-[color:var(--accent)]"
                  >
                    {other.headline}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </article>
  );
}

/**
 * Who covered it.
 *
 * Shows a logo per newsletter and names the count only when more than one
 * *publication* carried the story — `senderCount` is computed from sender
 * domains server-side, because one publication can own several sender rows and
 * "2 newsletters" would otherwise be a lie about a story one of them ran twice.
 */
function SourceRow({
  lead,
  alsoIn,
  senderCount,
}: {
  lead: IntelligenceItem;
  alsoIn: IntelligenceItem[];
  senderCount: number;
}) {
  if (senderCount > 1) {
    const seen = new Set<string>();
    const logos = [lead, ...alsoIn].filter((i) => {
      if (seen.has(i.senderDomain)) return false;
      seen.add(i.senderDomain);
      return true;
    });
    return (
      <span className="flex items-center gap-2">
        {/* A positive gap, not an overlapping stack. At 20px the usual
            negative overlap clips the first initial — "JN" rendered as "JI" —
            which only showed up in a raster, never in jsdom. */}
        <span className="flex gap-1">
          {logos.map((i) => (
            <span key={i.senderDomain} className="rounded-full" title={i.senderName}>
              <NewsletterLogo domain={i.senderDomain} name={i.senderName} size={20} />
            </span>
          ))}
        </span>
        <span className="text-[13px] font-medium text-[color:var(--n-700)]">
          {senderCount} newsletters
        </span>
      </span>
    );
  }

  return (
    <span className="flex items-center gap-2">
      <NewsletterLogo domain={lead.senderDomain} name={lead.senderName} size={20} />
      <span className="text-[13px] font-medium text-[color:var(--n-700)]">{lead.senderName}</span>
      {alsoIn.length > 0 && (
        <span className="text-[13px] text-[color:var(--text-muted)]">
          · {alsoIn.length + 1} editions
        </span>
      )}
    </span>
  );
}
