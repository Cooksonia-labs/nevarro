import { useEffect, useState } from 'react';

export interface FootnotePopoverState {
  html: string;
  top: number;
  left: number;
}

function isFootnoteAnchor(el: Element): el is HTMLAnchorElement {
  if (!(el instanceof HTMLAnchorElement)) return false;
  const href = el.getAttribute('href') ?? '';
  if (!href.startsWith('#')) return false;
  if (el.classList.contains('footnote-ref')) return true;
  if (el.parentElement?.tagName === 'SUP') return true;
  if (/^#fn[-_:]?\d/i.test(href)) return true;
  return false;
}

export function useFootnotePopovers(container: HTMLElement | null): {
  popover: FootnotePopoverState | null;
  close: () => void;
} {
  const [popover, setPopover] = useState<FootnotePopoverState | null>(null);

  useEffect(() => {
    if (!container) return;
    function onClick(e: MouseEvent) {
      const target = (e.target as HTMLElement).closest('a');
      if (!target || !isFootnoteAnchor(target)) return;
      const id = target.getAttribute('href')!.slice(1);
      const fn = container!.querySelector(`#${CSS.escape(id)}`) as HTMLElement | null;
      if (!fn) return;
      e.preventDefault();
      const html = stripBackref(fn.innerHTML);
      const rect = target.getBoundingClientRect();
      setPopover({
        html,
        top: rect.bottom + 8,
        left: Math.max(8, Math.min(window.innerWidth - 320, rect.left)),
      });
    }
    container.addEventListener('click', onClick);
    return () => container.removeEventListener('click', onClick);
  }, [container]);

  useEffect(() => {
    if (!popover) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setPopover(null);
    }
    function onClickAway(e: MouseEvent) {
      const t = e.target as HTMLElement;
      if (t.closest('[data-footnote-popover]')) return;
      setPopover(null);
    }
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClickAway);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClickAway);
    };
  }, [popover]);

  return { popover, close: () => setPopover(null) };
}

function stripBackref(html: string): string {
  return html
    .replace(/<a[^>]*class="[^"]*footnote-backref[^"]*"[^>]*>[\s\S]*?<\/a>/gi, '')
    .replace(/<a[^>]*href="#fnref[^"]*"[^>]*>[\s\S]*?<\/a>/gi, '')
    .trim();
}
