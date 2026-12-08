import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Wordmark } from '@nevarro/ui';
import { BetaChip } from '../../components/BetaChip';
import {
  calcQuizResult,
  COST_OPTIONS,
  READ_OPTIONS,
  SUBS_OPTIONS,
  type QuizEstimate,
  type QuizOption,
} from '../../lib/quiz';
import { QuizStep } from './QuizStep';
import { QuizResult, QuizZeroResult } from './QuizResult';
import { useCopy } from '../../lib/i18n/language';
import { usePageMeta, type PageMeta } from '../../lib/page-meta';

export const META: Record<'en' | 'fr', PageMeta> = {
  en: {
    title: 'Newsletter cost quiz — Nevarro',
    description:
      'Three quick questions to estimate what your paid newsletters really cost per year — and how much of that spend goes to issues you never open.',
  },
  fr: {
    title: 'Quiz sur le coût de vos infolettres — Nevarro',
    description:
      'Trois questions rapides pour estimer ce que vos infolettres payantes coûtent vraiment par année — et la part dépensée pour des numéros jamais ouverts.',
  },
};

interface QuizStepCopy {
  question: string;
  key: keyof Answers;
  options: QuizOption[];
}

/**
 * The three multiple-choice steps per language. Option `value`s must stay
 * identical across languages — only labels translate (amounts follow each
 * language's currency convention).
 */
const COPY: Record<'en' | 'fr', { home: string; steps: QuizStepCopy[] }> = {
  en: {
    home: 'Nevarro home',
    steps: [
      {
        question: 'How many paid newsletters do you subscribe to?',
        key: 'subs',
        options: SUBS_OPTIONS,
      },
      {
        question: "What's your average monthly cost per newsletter?",
        key: 'avgCost',
        options: COST_OPTIONS,
      },
      {
        question: 'What percentage do you actually read each month?',
        key: 'readPct',
        options: READ_OPTIONS,
      },
    ],
  },
  fr: {
    home: 'Accueil Nevarro',
    steps: [
      {
        question: 'À combien d’infolettres payantes êtes-vous abonné?',
        key: 'subs',
        options: SUBS_OPTIONS,
      },
      {
        question: 'Quel est votre coût mensuel moyen par infolettre?',
        key: 'avgCost',
        options: [
          { label: 'Moins de 5 $', value: 3 },
          { label: '5 $ – 9 $', value: 7.5 },
          { label: '10 $ – 19 $', value: 15 },
          { label: '20 $ et plus', value: 25 },
        ],
      },
      {
        question: 'Quel pourcentage lisez-vous vraiment chaque mois?',
        key: 'readPct',
        options: [
          { label: 'Presque tout (80 %+)', value: 0.9 },
          { label: 'Environ la moitié (40–79 %)', value: 0.6 },
          { label: 'Une partie (20–39 %)', value: 0.3 },
          { label: 'Rarement (moins de 20 %)', value: 0.1 },
        ],
      },
    ],
  },
};

interface Answers {
  subs?: number;
  avgCost?: number;
  readPct?: number;
}

/**
 * The spend quiz: three multiple-choice steps that estimate what a person
 * spends on newsletters, then reveal the personalised breakdown immediately —
 * no email gate. The signup CTA on the result carries the figures across, so
 * conversion happens there instead of a waitlist capture.
 */
export function QuizPage() {
  usePageMeta(META, '/quiz');
  const [stepIndex, setStepIndex] = useState(0);
  const [answers, setAnswers] = useState<Answers>({});
  const [estimate, setEstimate] = useState<QuizEstimate | null>(null);
  const [showZeroResult, setShowZeroResult] = useState(false);
  const t = useCopy(COPY);

  function selectOption(key: keyof Answers, value: number) {
    const next = { ...answers, [key]: value };
    setAnswers(next);
    // "0 paid newsletters" makes the cost and read-share questions moot —
    // skip straight to the tailored no-spend result.
    if (key === 'subs' && value === 0) {
      setShowZeroResult(true);
      return;
    }
    if (stepIndex === t.steps.length - 1) {
      setEstimate(calcQuizResult(next.subs ?? 0, next.avgCost ?? 0, next.readPct ?? 0));
    } else {
      setStepIndex((i) => i + 1);
    }
  }

  const optionStep = t.steps[stepIndex];

  return (
    <div className="flex min-h-screen flex-col items-center bg-[color:var(--n-50)] px-6 py-12 text-[color:var(--n-900)]">
      {/* Chip outside the link so it doesn't join the mark's accessible name. */}
      <div className="flex items-center gap-2">
        <Link to="/" aria-label={t.home} className="flex items-center">
          <Wordmark size={22} />
        </Link>
        <BetaChip />
      </div>

      <div className="flex flex-1 flex-col items-center justify-center py-10">
        {estimate ? (
          <QuizResult monthlySpend={estimate.monthlySpend} costPerRead={estimate.costPerRead} />
        ) : showZeroResult ? (
          <QuizZeroResult onBack={() => setShowZeroResult(false)} />
        ) : optionStep ? (
          <QuizStep
            stepIndex={stepIndex}
            totalSteps={t.steps.length}
            question={optionStep.question}
            options={optionStep.options}
            selected={answers[optionStep.key]}
            onSelect={(value) => selectOption(optionStep.key, value)}
            onBack={stepIndex > 0 ? () => setStepIndex((i) => i - 1) : undefined}
          />
        ) : null}
      </div>
    </div>
  );
}
