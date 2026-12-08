import { useEffect, useRef, useState } from 'react';

interface BaseProps {
  /** Current persisted value. */
  value: string;
  /** Called when the user commits a change (blur / Enter / Save). */
  onSave: (next: string) => void;
  /** Optional display formatter for the read state. Defaults to `value`. */
  formatDisplay?: (value: string) => string;
  /** Optional aria-label for the read-mode trigger. */
  ariaLabel?: string;
  /** Disable interaction (e.g. mutation in flight). */
  disabled?: boolean;
  className?: string;
}

interface TextProps extends BaseProps {
  kind?: 'text' | 'email';
  /** HTML maxLength — applied to the input. */
  maxLength?: number;
  placeholder?: string;
}

interface SelectProps extends BaseProps {
  kind: 'select';
  options: ReadonlyArray<{ value: string; label: string }>;
}

type Props = TextProps | SelectProps;

/**
 * Inline edit for **single-field** changes — text, email, or a small
 * select. The trigger renders the value as a quiet pill; pressing it
 * (or focusing in via Tab) swaps to an input. `Enter` saves, `Escape`
 * reverts, blur saves. **Don't reach for a modal** for one-field
 * changes — that's what this is for.
 *
 * For multi-field or destructive interactions, use a modal — that
 * trade-off is intentional, not a TODO.
 */
export function InlineEdit(props: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(props.value);
  const inputRef = useRef<HTMLInputElement | HTMLSelectElement | null>(null);

  // Re-sync draft whenever the canonical value changes from outside.
  useEffect(() => {
    if (!editing) setDraft(props.value);
  }, [editing, props.value]);

  // Auto-focus the input on enter.
  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const commit = () => {
    setEditing(false);
    if (draft !== props.value) props.onSave(draft);
  };

  const cancel = () => {
    setEditing(false);
    setDraft(props.value);
  };

  if (!editing) {
    const display = props.formatDisplay ? props.formatDisplay(props.value) : props.value;
    return (
      <button
        type="button"
        disabled={props.disabled}
        onClick={() => setEditing(true)}
        aria-label={props.ariaLabel ?? `Edit ${display}`}
        data-testid="inline-edit-trigger"
        className={[
          'rounded-md border border-transparent bg-[color:var(--n-100)] px-2.5 py-1 text-sm text-[color:var(--n-900)] hover:border-[color:var(--n-300)] disabled:cursor-not-allowed disabled:opacity-50',
          props.className ?? '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {display || <span className="text-[color:var(--text-muted)]">—</span>}
      </button>
    );
  }

  if (props.kind === 'select') {
    return (
      <select
        ref={(el) => {
          inputRef.current = el;
        }}
        value={draft}
        disabled={props.disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') cancel();
        }}
        data-testid="inline-edit-input"
        className="rounded-md border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-2.5 py-1 text-sm text-[color:var(--n-900)] focus:outline-none focus:ring-2 focus:ring-[color:var(--accent)]"
      >
        {props.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }

  return (
    <input
      ref={(el) => {
        inputRef.current = el;
      }}
      type={props.kind === 'email' ? 'email' : 'text'}
      value={draft}
      disabled={props.disabled}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
        if (e.key === 'Escape') cancel();
      }}
      {...(props.maxLength !== undefined ? { maxLength: props.maxLength } : {})}
      {...(props.placeholder !== undefined ? { placeholder: props.placeholder } : {})}
      data-testid="inline-edit-input"
      className="w-full max-w-xs rounded-md border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-2.5 py-1 text-sm text-[color:var(--n-900)] focus:outline-none focus:ring-2 focus:ring-[color:var(--accent)]"
    />
  );
}
