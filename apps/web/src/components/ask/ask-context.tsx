import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { AskModeName } from '@nevarro/api-client';

interface AskContextValue {
  open: boolean;
  mode: AskModeName;
  /** The issue a `this_issue` chat is pinned to (set by the reader). */
  issueId: string | null;
  /**
   * A question the opener wants the composer to start from — used by surfaces
   * that offer example prompts. Seeded, not sent: the user still decides.
   */
  draft: string;
  /** Open the panel, optionally switching mode / binding an issue / seeding a question. */
  openAsk: (opts?: { mode?: AskModeName; issueId?: string | null; question?: string }) => void;
  close: () => void;
  setMode: (mode: AskModeName) => void;
}

const AskContext = createContext<AskContextValue | null>(null);

/**
 * Holds the Ask panel's open state and current context (mode + bound issue).
 * Kept out of the panel component so any surface — the global dock, or the
 * reader's "Ask about this issue" button — can open it in the right mode.
 */
export function AskProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<AskModeName>('library');
  const [issueId, setIssueId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const openAsk = useCallback(
    (opts?: { mode?: AskModeName; issueId?: string | null; question?: string }) => {
      if (opts?.mode) setMode(opts.mode);
      if (opts && 'issueId' in opts) setIssueId(opts.issueId ?? null);
      // Always assign, so opening without a question clears a stale one.
      setDraft(opts?.question ?? '');
      setOpen(true);
    },
    [],
  );

  const close = useCallback(() => setOpen(false), []);

  const value = useMemo<AskContextValue>(
    () => ({ open, mode, issueId, draft, openAsk, close, setMode }),
    [open, mode, issueId, draft, openAsk, close],
  );

  return <AskContext.Provider value={value}>{children}</AskContext.Provider>;
}

export function useAsk(): AskContextValue {
  const ctx = useContext(AskContext);
  if (!ctx) throw new Error('useAsk must be used inside <AskProvider>');
  return ctx;
}
