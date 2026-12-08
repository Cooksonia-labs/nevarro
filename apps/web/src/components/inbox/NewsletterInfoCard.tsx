import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { byDomain } from '@nevarro/catalog';
import { useNewsletterAbout } from '@nevarro/hooks';
import type { DiscoverItem } from '../../lib/discover/merge';
import { formatReaders } from '../../lib/discover/format';
import { publicationPath } from '../../lib/directory';

const CARD_WIDTH = 320; // px — matches max-w below; used to clamp horizontal position.
const EST_PANEL_HEIGHT = 300; // px — rough height, only to decide below-vs-above placement.

/**
 * The "about this newsletter" hover card on a discovery result — a brief,
 * Wikipedia-style read on what the newsletter is (founder, launch year, a short
 * blurb, topics) so a reader knows what they're subscribing to.
 *
 * It opens on **hovering/tapping the whole result card** (`anchorRef`), not just
 * a tiny target — the visible "ⓘ" stays as the keyboard/focus affordance. The
 * richer blurb is fetched lazily the first time the card opens (`useNewsletterAbout`,
 * a free Wikipedia lookup, cached per domain); until it arrives — or when there's
 * no confident match — the card shows the catalog facts we already have, so it's
 * always useful.
 *
 * The panel is portaled to <body> and fixed-positioned from the anchor's rect so
 * it's never clipped by the scrolling results list. Scroll/resize repositions it
 * to follow the anchor; it closes on mouse-leave, blur, Escape, or when the
 * anchor scrolls out of view or unmounts.
 */
export function NewsletterInfoCard({
  item,
  anchorRef,
}: {
  item: DiscoverItem;
  /** The whole result card — hovering it opens the panel; the panel anchors to it. */
  anchorRef: React.RefObject<HTMLElement | null>;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cardId = useId();

  // Enrichment: fetched only while open, cached per domain. Never throws for us —
  // the response carries its own status, and any hiccup just leaves `about` null.
  const { data } = useNewsletterAbout(
    {
      domain: item.domain,
      name: item.name,
      description: item.description || undefined,
      author: item.author,
      founded: item.founded,
      category: item.category,
      region: item.region,
    },
    open,
  );
  const about = data?.status === 'ok' ? data.about : null;

  const place = useCallback(() => {
    const el = anchorRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    // Left-aligned to the card, clamped to the viewport.
    const left = Math.min(Math.max(8, r.left), window.innerWidth - CARD_WIDTH - 8);
    // Open below by default; flip above when a card near the bottom edge wouldn't
    // leave room for the panel and there's more space above. Anchoring by `bottom`
    // (not a guessed height) keeps the flipped panel glued to the card.
    const roomBelow = window.innerHeight - r.bottom;
    if (roomBelow < EST_PANEL_HEIGHT && r.top > roomBelow) {
      setPos({ bottom: window.innerHeight - r.top + 6, left });
    } else {
      setPos({ top: r.bottom + 6, left });
    }
  }, [anchorRef]);

  const show = useCallback(() => {
    place();
    setOpen(true);
  }, [place]);

  const hide = useCallback(() => setOpen(false), []);

  // Hover the whole result card (after a short delay) to open; leaving closes.
  useEffect(() => {
    const el = anchorRef.current;
    if (!el) return;
    const onEnter = () => {
      if (openTimer.current) clearTimeout(openTimer.current);
      openTimer.current = setTimeout(show, 250);
    };
    const onLeave = () => {
      if (openTimer.current) clearTimeout(openTimer.current);
      hide();
    };
    el.addEventListener('mouseenter', onEnter);
    el.addEventListener('mouseleave', onLeave);
    return () => {
      el.removeEventListener('mouseenter', onEnter);
      el.removeEventListener('mouseleave', onLeave);
    };
  }, [anchorRef, show, hide]);

  // While open, scroll/resize repositions the panel rather than closing it. A
  // trailing trackpad-momentum tick used to close the card while the pointer
  // was still resting on the row — and it could never reopen without fully
  // leaving and re-hovering, since opening is keyed to mouseenter. The panel
  // only closes when its anchor genuinely goes away (scrolled out of view or
  // unmounted) or on Escape.
  useEffect(() => {
    if (!open) return;
    const reposition = () => {
      const el = anchorRef.current;
      if (!el || !el.isConnected) {
        setOpen(false);
        return;
      }
      const r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) {
        setOpen(false);
        return;
      }
      place();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, place, anchorRef]);

  useEffect(() => () => void (openTimer.current && clearTimeout(openTimer.current)), []);

  // Facts prefer verified catalog values, then the (confident-only) model values.
  const founder = item.author ?? about?.founder ?? null;
  const launchYear = item.founded ?? about?.launchYear ?? null;
  const readers = item.subscribers && item.subscribers > 0 ? formatReaders(item.subscribers) : null;
  const blurb = about?.summary || item.description || '';
  const overview = byDomain(item.domain, { signupUrl: item.signupUrl, name: item.name });
  const overviewPath = overview ? publicationPath(overview.slug) : null;

  const meta: Array<[string, string]> = [];
  if (founder) meta.push(['Founder', founder]);
  if (launchYear) meta.push(['Launched', launchYear]);
  if (readers) meta.push(['Readers', readers]);
  if (item.category) meta.push(['Category', item.category]);
  if (item.region) meta.push(['Region', item.region]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={`About ${item.name}`}
        aria-expanded={open}
        aria-describedby={open ? cardId : undefined}
        data-testid={`discover-info-${item.id}`}
        onFocus={show}
        onBlur={hide}
        onClick={() => (open ? hide() : show())}
        className="grid h-4 w-4 shrink-0 place-items-center rounded-full border border-[color:var(--n-300)] text-xs font-semibold leading-none text-[color:var(--text-muted)] hover:border-[color:var(--accent)] hover:text-[color:var(--accent)]"
      >
        i
      </button>
      {open && pos
        ? createPortal(
            <div
              id={cardId}
              role="tooltip"
              data-testid={`discover-infocard-${item.id}`}
              style={{ top: pos.top, bottom: pos.bottom, left: pos.left, width: CARD_WIDTH }}
              className="material-strong fixed z-50 rounded-xl border border-[color:var(--material-border)] p-3 shadow-xl"
            >
              <p className="text-sm font-semibold text-[color:var(--n-900)]">{item.name}</p>
              {blurb ? (
                <p className="mt-1 line-clamp-3 text-xs text-[color:var(--n-700)]">{blurb}</p>
              ) : (
                <p className="mt-1 text-xs italic text-[color:var(--text-muted)]">
                  Gathering a quick summary…
                </p>
              )}
              {about?.sourceUrl && about.sourceLabel ? (
                <a
                  href={about.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="mt-1 inline-block text-xs uppercase tracking-wide text-[color:var(--text-muted)] hover:text-[color:var(--accent)]"
                >
                  From {about.sourceLabel} ↗
                </a>
              ) : null}
              {meta.length > 0 ? (
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
                  {meta.map(([label, value]) => (
                    <div key={label} className="flex items-baseline justify-between gap-2">
                      <dt className="text-xs text-[color:var(--text-muted)]">{label}</dt>
                      <dd className="truncate text-xs font-medium text-[color:var(--n-800)]">
                        {value}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              {about && about.topics.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-1">
                  {about.topics.map((topic) => (
                    <span
                      key={topic}
                      className="rounded-full bg-[color:var(--n-100)] px-2 py-0.5 text-xs text-[color:var(--text-muted)]"
                    >
                      {topic}
                    </span>
                  ))}
                </div>
              ) : null}
              <p className="mt-2 truncate text-xs text-[color:var(--text-muted)]">{item.domain}</p>
              {/* The way out of a 320px panel.

                  This card is where a reader goes to ask "what is this?", and
                  for three hundred characters it was also where the answer
                  stopped — the panel has no room for editorial, related
                  publications or a category, and `/newsletter/:slug` has all
                  three. Rendered only when we publish a page for this
                  publication; see `byDomain` for why that can be "no" even for a
                  domain we know. */}
              {overviewPath ? (
                <Link
                  to={overviewPath}
                  data-testid={`info-overview-${item.id}`}
                  className="mt-3 inline-block text-xs font-semibold text-[color:var(--accent)] hover:underline"
                >
                  Full overview →
                </Link>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
