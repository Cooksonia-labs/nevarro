/**
 * iOS-style pill switch — a 51×31 track (green via the brand `--success` when
 * on, neutral when off) with a sliding white knob. Use for binary on/off
 * settings; keep real multi-select choices as checkboxes.
 */
export interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel: string;
  disabled?: boolean;
}

export function Switch({ checked, onChange, ariaLabel, disabled }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={
        'relative inline-flex h-[31px] w-[51px] shrink-0 items-center rounded-full transition-colors duration-200 ease-ios disabled:opacity-50 ' +
        (checked ? 'bg-[color:var(--success)]' : 'bg-[color:var(--n-300)]')
      }
    >
      <span
        aria-hidden
        className={
          'inline-block h-[27px] w-[27px] rounded-full bg-white shadow-sm transition-transform duration-200 ease-ios ' +
          (checked ? 'translate-x-[22px]' : 'translate-x-[2px]')
        }
      />
    </button>
  );
}
