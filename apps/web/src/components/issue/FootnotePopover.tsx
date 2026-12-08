import type { FootnotePopoverState } from '../../lib/reader/footnotes';

export interface FootnotePopoverProps {
  popover: FootnotePopoverState | null;
  onClose: () => void;
}

export function FootnotePopover({ popover, onClose }: FootnotePopoverProps) {
  if (!popover) return null;
  return (
    <div
      data-footnote-popover
      role="dialog"
      aria-label="Footnote"
      className="fixed z-50 w-[min(320px,calc(100vw-16px))] rounded-md border border-neutral-200 bg-neutral-50 p-3 text-xs leading-relaxed text-neutral-700 shadow-lg"
      style={{ top: `${popover.top}px`, left: `${popover.left}px` }}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close footnote"
        className="float-right ml-2 text-neutral-600 hover:text-neutral-700"
      >
        ×
      </button>
      <div className="footnote-body" dangerouslySetInnerHTML={{ __html: popover.html }} />
    </div>
  );
}
