import { useEffect, useId, useRef, useState } from 'react';
import { type ReaderSize, type ReaderTheme, type ReaderWidth } from '../../lib/reader/prefs';

export interface TypeControlsProps {
  width: ReaderWidth;
  size: ReaderSize;
  theme: ReaderTheme;
  onWidthChange: (w: ReaderWidth) => void;
  onSizeChange: (s: ReaderSize) => void;
  onThemeChange: (t: ReaderTheme) => void;
}

const WIDTH_OPTIONS: Array<{ value: ReaderWidth; label: string }> = [
  { value: 'narrow', label: 'Narrow' },
  { value: 'medium', label: 'Medium' },
  { value: 'wide', label: 'Wide' },
];

const SIZE_OPTIONS: Array<{ value: ReaderSize; label: string }> = [
  { value: 'cozy', label: 'Cozy' },
  { value: 'default', label: 'Default' },
  { value: 'large', label: 'Large' },
];

const THEME_OPTIONS: Array<{ value: ReaderTheme; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'sepia', label: 'Sepia' },
  { value: 'high-contrast', label: 'High contrast' },
  { value: 'true-black', label: 'True black' },
];

export function TypeControls({
  width,
  size,
  theme,
  onWidthChange,
  onSizeChange,
  onThemeChange,
}: TypeControlsProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    function onClick(e: MouseEvent) {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-label="Reading preferences"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-8 w-8 items-center justify-center rounded text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
      >
        <span className="font-serif text-[15px] leading-none">A</span>
        <span className="ml-0.5 font-serif text-[11px] leading-none">a</span>
      </button>

      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-label="Reading preferences"
          className="material-strong absolute right-0 top-10 z-50 w-64 rounded-xl border border-[color:var(--material-border)] p-3 shadow-lg"
        >
          <Group
            label="Width"
            value={width}
            options={WIDTH_OPTIONS}
            onChange={(v) => onWidthChange(v as ReaderWidth)}
          />
          <Group
            label="Size"
            value={size}
            options={SIZE_OPTIONS}
            onChange={(v) => onSizeChange(v as ReaderSize)}
            className="mt-3"
          />
          <Group
            label="Theme"
            value={theme}
            options={THEME_OPTIONS}
            onChange={(v) => onThemeChange(v as ReaderTheme)}
            className="mt-3"
            stacked
          />
        </div>
      ) : null}
    </div>
  );
}

interface GroupProps<T extends string> {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
  className?: string;
  stacked?: boolean;
}

function Group<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
  stacked,
}: GroupProps<T>) {
  return (
    <fieldset className={className}>
      <legend className="mb-1 text-[11px] uppercase tracking-[0.1em] text-muted">{label}</legend>
      <div className={[stacked ? 'grid grid-cols-2 gap-1' : 'flex gap-1'].join(' ')}>
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            aria-pressed={value === opt.value}
            className={[
              'rounded border px-2 py-1 text-xs',
              value === opt.value
                ? 'border-neutral-900 bg-neutral-900 text-neutral-50'
                : 'border-neutral-200 text-neutral-700 hover:bg-neutral-100',
            ].join(' ')}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
