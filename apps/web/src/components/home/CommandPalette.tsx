import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { createPortal } from 'react-dom';
import { HomeIcons } from '@nevarro/ui';

type Glyph = ComponentType<{ size?: number | string; strokeWidth?: number; className?: string }>;

export interface Command {
  id: string;
  label: string;
  /** Right-aligned tag, e.g. "Space" or "Action". */
  hint?: string;
  Icon: Glyph;
  run: () => void;
  /** Extra text folded into the search match. */
  keywords?: string;
}

/**
 * ⌘K command palette — a fast way to jump to any space or run a quick action
 * without leaving the keyboard. Portalled above everything (including the reader
 * overlay); typing filters, ↑/↓ move, Enter runs, Esc closes. HomeShell owns the
 * open state + the global shortcut and supplies the command list.
 */
export function CommandPalette({
  open,
  commands,
  onClose,
}: {
  open: boolean;
  commands: Command[];
  onClose: () => void;
}) {
  if (!open) return null;
  return createPortal(<PaletteInner commands={commands} onClose={onClose} />, document.body);
}

function PaletteInner({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter((c) => `${c.label} ${c.keywords ?? ''}`.toLowerCase().includes(q));
  }, [query, commands]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    setActive(0);
  }, [query]);
  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (c: Command | undefined) => {
    if (!c) return;
    c.run();
    onClose();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(filtered[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center bg-black/40 px-4 pt-[12vh]"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onClick={(e) => e.stopPropagation()}
        className="material-strong w-full max-w-[560px] overflow-hidden rounded-2xl border border-[color:var(--material-border)] shadow-lg"
      >
        <div className="flex items-center gap-2.5 border-b border-[color:var(--material-border)] px-4 py-3">
          <HomeIcons.Search
            size={18}
            strokeWidth={1.8}
            className="text-[color:var(--text-muted)]"
          />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Jump to a space or run a command…"
            aria-label="Command palette"
            className="min-w-0 flex-1 bg-transparent text-sm text-[color:var(--n-900)] outline-none placeholder:text-[color:var(--text-muted)]"
          />
          <kbd className="rounded border border-[color:var(--n-300)] bg-[color:var(--n-200)] px-1.5 py-0.5 font-mono text-[11px] text-[color:var(--text-muted)]">
            Esc
          </kbd>
        </div>

        {filtered.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-[color:var(--text-muted)]">
            No commands match “{query}”.
          </div>
        ) : (
          <ul ref={listRef} className="max-h-[52vh] overflow-y-auto p-2">
            {filtered.map((c, i) => (
              <li key={c.id}>
                <button
                  type="button"
                  data-active={i === active}
                  onMouseMove={() => setActive(i)}
                  onClick={() => run(c)}
                  className={[
                    'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
                    i === active ? 'bg-[color:var(--accent)]/[0.12]' : '',
                  ].join(' ')}
                >
                  <span
                    className={
                      i === active ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-muted)]'
                    }
                  >
                    <c.Icon size={17} strokeWidth={1.8} />
                  </span>
                  <span className="flex-1 truncate text-sm font-medium text-[color:var(--n-900)]">
                    {c.label}
                  </span>
                  {c.hint ? (
                    <span className="flex-none text-[11px] uppercase tracking-wide text-[color:var(--text-muted)]">
                      {c.hint}
                    </span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
