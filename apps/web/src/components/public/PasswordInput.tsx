import { forwardRef, useState } from 'react';
import { useCopy } from '../../lib/i18n/language';

const COPY = {
  en: { show: 'Show password', hide: 'Hide password' },
  fr: { show: 'Afficher le mot de passe', hide: 'Masquer le mot de passe' },
};

const inputClass =
  'w-full rounded-md border border-[color:var(--n-300)] bg-[color:var(--n-50)] py-2 pl-3 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-[color:var(--accent)]';

type PasswordInputProps = Omit<React.ComponentPropsWithoutRef<'input'>, 'type'>;

/**
 * Password field with a show/hide toggle. The eye button flips the input
 * between `password` and `text` without touching the surrounding form
 * wiring — react-hook-form's `register()` spread (including its `ref`)
 * passes straight through via `forwardRef`.
 *
 * The eye glyphs are inline on purpose: the curated 10-icon set in
 * `@nevarro/ui` has no eye, and adding one there would mean deleting one of
 * the ten. Shared by Login and Signup.
 */
export const PasswordInput = forwardRef<HTMLInputElement, PasswordInputProps>(
  function PasswordInput({ className, ...props }, ref) {
    const [visible, setVisible] = useState(false);
    const t = useCopy(COPY);
    return (
      <div className="relative">
        <input
          ref={ref}
          {...props}
          type={visible ? 'text' : 'password'}
          className={className ? `${inputClass} ${className}` : inputClass}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? t.hide : t.show}
          aria-pressed={visible}
          className="absolute inset-y-0 right-0 flex items-center rounded-md px-3 text-[color:var(--n-500)] transition-colors hover:text-[color:var(--n-700)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]"
        >
          {visible ? <EyeOffGlyph /> : <EyeGlyph />}
        </button>
      </div>
    );
  },
);

const glyphProps = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  className: 'h-[18px] w-[18px]',
} as const;

function EyeGlyph() {
  return (
    <svg {...glyphProps}>
      <path d="M1.5 12S5 5 12 5s10.5 7 10.5 7-3.5 7-10.5 7S1.5 12 1.5 12Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffGlyph() {
  return (
    <svg {...glyphProps}>
      <path d="M1.5 12S5 5 12 5s10.5 7 10.5 7-3.5 7-10.5 7S1.5 12 1.5 12Z" />
      <circle cx="12" cy="12" r="3" />
      <line x1="4" y1="4" x2="20" y2="20" />
    </svg>
  );
}
