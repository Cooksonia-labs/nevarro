import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X } from '@nevarro/ui';
import type { Milestone } from '../../lib/delight/milestones';
import { useMotionEnabled } from '../../lib/delight/motion';
import { popConfetti } from '../../lib/delight/confetti';
import { renderMilestoneImage } from '../../lib/delight/milestone-image';

/**
 * The shareable milestone card (Task 4.13, step 5).
 *
 * A small celebratory modal: confetti on entry (no-op when motion is off),
 * Escape / backdrop to dismiss, and two share affordances — the native
 * share sheet (clipboard fallback) and a "Save card" that downloads a
 * canvas-rendered PNG.
 */
export function MilestoneCard({
  milestone,
  onClose,
}: {
  milestone: Milestone;
  onClose: () => void;
}) {
  const motionEnabled = useMotionEnabled();

  useEffect(() => {
    void popConfetti();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handleShare = async () => {
    const text = `${milestone.title} — on Nevarro`;
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({ title: 'Nevarro', text });
        return;
      }
      await navigator.clipboard?.writeText(text);
    } catch {
      /* user dismissed the share sheet, or neither API is available */
    }
  };

  const handleSave = () => {
    const url = renderMilestoneImage(milestone);
    if (!url) return;
    const link = document.createElement('a');
    link.href = url;
    link.download = `nevarro-${milestone.id}.png`;
    link.click();
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Milestone reached"
      data-testid="milestone-card"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={[
          'w-full max-w-sm overflow-hidden rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] shadow-xl',
          motionEnabled ? 'animate-milestone-pop' : '',
        ].join(' ')}
      >
        <div className="h-1.5 w-full" style={{ background: 'var(--accent)' }} />
        <div className="p-6">
          <div className="flex items-start justify-between">
            <p className="text-xs font-semibold uppercase tracking-wide text-[color:var(--text-muted)]">
              Milestone
            </p>
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="rounded p-1 text-[color:var(--text-muted)] hover:text-[color:var(--n-900)]"
            >
              <X size={16} />
            </button>
          </div>
          <h2 className="mt-2 text-2xl font-bold text-[color:var(--n-900)]">{milestone.title}</h2>
          <p className="mt-2 text-sm text-[color:var(--n-600)]">{milestone.subtitle}</p>
          <div className="mt-5 flex gap-2">
            <button
              type="button"
              onClick={handleShare}
              className="rounded-md px-3 py-1.5 text-sm font-medium text-[color:var(--n-50)]"
              style={{ background: 'var(--accent)' }}
            >
              Share
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="rounded-md border border-[color:var(--n-300)] px-3 py-1.5 text-sm text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
            >
              Save card
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
