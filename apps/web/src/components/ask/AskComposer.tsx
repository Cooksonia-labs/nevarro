import { useEffect, useRef, useState } from 'react';

/**
 * The question input. Enter sends; Shift+Enter inserts a newline. The field
 * auto-grows up to a few lines and clears on send.
 *
 * `seed` lets a surface open the panel with a question already typed — the
 * Assistant space's example prompts do this. It is only ever *placed in the
 * field*, never sent: the user still presses Ask.
 */
export function AskComposer({
  onSend,
  disabled,
  placeholder,
  seed = '',
}: {
  onSend: (question: string) => void;
  disabled: boolean;
  placeholder: string;
  seed?: string;
}) {
  const [value, setValue] = useState(seed);
  const ref = useRef<HTMLTextAreaElement>(null);

  // Adopt a new seed when one arrives. Guarded on a non-empty seed so reopening
  // the panel with no prompt doesn't wipe a question the user is mid-way through.
  useEffect(() => {
    if (seed) setValue(seed);
  }, [seed]);

  function submit() {
    const trimmed = value.trim();
    if (!trimmed || disabled) return;
    onSend(trimmed);
    setValue('');
    if (ref.current) ref.current.style.height = 'auto';
  }

  return (
    <form
      className="flex items-end gap-2 border-t border-[color:var(--material-border)] p-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <textarea
        ref={ref}
        value={value}
        rows={1}
        placeholder={placeholder}
        aria-label="Ask a question"
        onChange={(e) => {
          setValue(e.target.value);
          e.target.style.height = 'auto';
          e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            submit();
          }
        }}
        className="max-h-[120px] flex-1 resize-none rounded-xl border border-[color:var(--material-border)] bg-[color:var(--n-50)] px-3 py-2 text-sm text-[color:var(--n-900)] placeholder:text-[color:var(--text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]"
      />
      <button
        type="submit"
        disabled={disabled || value.trim() === ''}
        className="shrink-0 rounded-xl bg-[color:var(--accent)] px-4 py-2 text-sm font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)] disabled:opacity-40"
      >
        Ask
      </button>
    </form>
  );
}
