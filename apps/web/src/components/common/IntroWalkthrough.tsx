import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { HomeIcons } from '@nevarro/ui';
import { useMotionEnabled } from '../../lib/delight/motion';

export interface WalkthroughStep {
  title: string;
  body: string;
  /** Decorative miniature — token-driven CSS, never an image fetch. */
  mock: ReactNode;
}

type Glyph = ComponentType<{ size?: number | string; className?: string; strokeWidth?: number }>;

export interface IntroWalkthroughProps {
  open: boolean;
  onClose: () => void;
  /** Header eyebrow; renders as "<eyebrow> · N of M". */
  eyebrow: string;
  Icon: Glyph;
  steps: WalkthroughStep[];
  /** Label on the button that closes from the last beat. */
  finalCta: string;
  /**
   * Prefix for the dialog's `data-testid`s and its `aria-labelledby` target —
   * `<prefix>`, `<prefix>-close`, `<prefix>-back`, `<prefix>-next`,
   * `<prefix>-title`. Each walkthrough keeps its own stable selectors.
   */
  testIdPrefix: string;
}

/**
 * The shared shell for a first-run walkthrough: a small modal that steps through
 * a handful of beats, each pairing a decorative miniature with a sentence.
 *
 * Extracted from the Stacks intro so a second walkthrough doesn't mean a second
 * dialog implementation. Callers supply only the copy, the glyph and the mocks;
 * the chrome — modal semantics, Escape, backdrop dismiss, step dots, Back/Next,
 * motion gating — lives here once.
 */
export function IntroWalkthrough({
  open,
  onClose,
  eyebrow,
  Icon,
  steps,
  finalCta,
  testIdPrefix,
}: IntroWalkthroughProps) {
  const [step, setStep] = useState(0);
  const motion = useMotionEnabled();

  useEffect(() => {
    if (open) setStep(0);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const current = steps[step]!;
  const isLast = step === steps.length - 1;
  const titleId = `${testIdPrefix}-title`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-testid={testIdPrefix}
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="material-strong w-full max-w-lg rounded-2xl border border-[color:var(--material-border)] p-6 shadow-xl"
      >
        <div className="flex items-start gap-3">
          <span
            aria-hidden
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-[color:var(--accent)]"
            style={{ backgroundColor: 'color-mix(in srgb, var(--accent) 12%, transparent)' }}
          >
            <Icon size={20} strokeWidth={1.8} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
              {`${eyebrow} · ${step + 1} of ${steps.length}`}
            </div>
            <h2
              id={titleId}
              className="mt-1 text-lg font-semibold tracking-tight text-[color:var(--n-900)]"
            >
              {current.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            data-testid={`${testIdPrefix}-close`}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-[color:var(--text-muted)] hover:bg-[color:var(--n-200)] hover:text-[color:var(--n-900)]"
          >
            <HomeIcons.Plus size={16} strokeWidth={2} className="rotate-45" />
          </button>
        </div>

        <div
          aria-hidden
          className={`mt-5 flex h-44 items-center justify-center overflow-hidden rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] p-4 ${
            motion ? 'transition-opacity duration-200' : ''
          }`}
        >
          {current.mock}
        </div>

        <p className="mt-4 text-sm leading-relaxed text-[color:var(--text-muted)]">
          {current.body}
        </p>

        <div className="mt-6 flex items-center gap-3">
          <div className="flex gap-1.5" aria-hidden>
            {steps.map((s, i) => (
              <span
                key={s.title}
                className={`h-1.5 rounded-full ${
                  i === step ? 'w-5 bg-[color:var(--accent)]' : 'w-1.5 bg-[color:var(--n-300)]'
                }`}
              />
            ))}
          </div>
          <div className="ml-auto flex items-center gap-2">
            {step > 0 ? (
              <button
                type="button"
                onClick={() => setStep((s) => s - 1)}
                data-testid={`${testIdPrefix}-back`}
                className="rounded-full px-3 py-2 text-[13px] font-semibold text-[color:var(--text-muted)] hover:text-[color:var(--n-900)]"
              >
                Back
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => (isLast ? onClose() : setStep((s) => s + 1))}
              data-testid={`${testIdPrefix}-next`}
              className="inline-flex items-center gap-1.5 rounded-full bg-[color:var(--accent)] px-4 py-2 text-[13px] font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90"
            >
              {isLast ? finalCta : 'Next'}
              {isLast ? null : <HomeIcons.ChevronRight size={15} strokeWidth={2} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
