import { type ReactNode } from 'react';
import { type QuizOption } from '../../lib/quiz';
import { useCopy } from '../../lib/i18n/language';

const COPY = {
  en: {
    stepAria: (n: number, total: number) => `Step ${n} of ${total}`,
    question: (n: number, total: number) => `Question ${n} of ${total}`,
    back: '← Back',
  },
  fr: {
    stepAria: (n: number, total: number) => `Étape ${n} sur ${total}`,
    question: (n: number, total: number) => `Question ${n} sur ${total}`,
    back: '← Retour',
  },
};

interface QuizStepProps {
  /** 0-based index of this step. */
  stepIndex: number;
  /** Total number of steps, for the progress bar caption. */
  totalSteps: number;
  /** The question — rendered as the step's primary heading. */
  question: string;
  /** Multiple-choice answers. When present, tapping one advances the quiz. */
  options?: QuizOption[];
  /** The value the user picked last time they were on this step, if any. */
  selected?: number | undefined;
  onSelect?: (value: number) => void;
  /** Rendered when the previous step is revisitable. */
  onBack?: (() => void) | undefined;
  /** Used by the final step, which captures an email instead of an option. */
  children?: ReactNode;
}

/**
 * The reusable shell every quiz step shares: a progress bar, the question, and
 * either a list of tappable options or a custom body (the email capture). One
 * step is mounted at a time, so the question is the view's single `<h1>`.
 */
export function QuizStep({
  stepIndex,
  totalSteps,
  question,
  options,
  selected,
  onSelect,
  onBack,
  children,
}: QuizStepProps) {
  const headingId = `quiz-step-${stepIndex}`;
  const stepNumber = stepIndex + 1;
  const t = useCopy(COPY);

  return (
    <div className="w-full max-w-md">
      {/* Progress bar — one segment per step, filled through the current one. */}
      <div
        className="flex gap-1.5"
        role="progressbar"
        aria-valuemin={1}
        aria-valuemax={totalSteps}
        aria-valuenow={stepNumber}
        aria-label={t.stepAria(stepNumber, totalSteps)}
      >
        {Array.from({ length: totalSteps }, (_, i) => (
          <span
            key={i}
            className={`h-1.5 flex-1 rounded-full ${
              i <= stepIndex ? 'bg-[color:var(--accent)]' : 'bg-[color:var(--n-200)]'
            }`}
          />
        ))}
      </div>

      <p className="mt-6 text-sm font-medium text-[color:var(--text-muted)]">
        {t.question(stepNumber, totalSteps)}
      </p>
      <h1
        id={headingId}
        className="mt-2 text-balance text-2xl font-semibold leading-tight tracking-tight text-[color:var(--n-900)] sm:text-3xl"
      >
        {question}
      </h1>

      {options ? (
        <div className="mt-7 flex flex-col gap-3" role="group" aria-labelledby={headingId}>
          {options.map((option) => {
            const isSelected = selected === option.value;
            return (
              <button
                key={option.label}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelect?.(option.value)}
                className={`w-full rounded-2xl border px-5 py-4 text-left text-base font-medium transition-colors ${
                  isSelected
                    ? 'border-[color:var(--accent)] bg-[color:var(--accent)] text-[color:var(--n-50)]'
                    : 'border-[color:var(--n-300)] bg-[color:var(--n-50)] text-[color:var(--n-900)] hover:border-[color:var(--accent)]'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {children ? <div className="mt-7">{children}</div> : null}

      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          className="mt-6 text-sm font-medium text-[color:var(--text-muted)] hover:text-[color:var(--n-900)] hover:underline"
        >
          {t.back}
        </button>
      ) : null}
    </div>
  );
}
