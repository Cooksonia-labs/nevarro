import { Search } from '@nevarro/ui';
import { useAuth } from '@nevarro/hooks';
import { useAsk } from './ask-context.js';
import { AskPanel } from './AskPanel.js';

/**
 * The persistent Ask launcher — a floating pill, bottom-right, on every authed
 * surface. Mounts the panel (which renders only while open). Hidden for signed-
 * out visitors and while the panel is open.
 */
export function AskDock() {
  const { isAuthenticated, user } = useAuth();
  const { open, openAsk } = useAsk();

  if (!isAuthenticated) return null;

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => openAsk({ mode: 'library' })}
          aria-label="Ask your newsletters"
          className="material-strong fixed bottom-5 right-5 z-[60] flex items-center gap-2 rounded-full border border-[color:var(--material-border)] px-4 py-2.5 text-sm font-semibold text-[color:var(--n-900)] shadow-lg transition-transform hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)] print:hidden"
        >
          <Search size={16} className="text-[color:var(--accent)]" />
          Ask
        </button>
      )}
      {/* The panel keys its saved-chat pointer by account, so a second user on
          this browser never inherits the first one's open conversation. */}
      <AskPanel userId={user?.id ?? ''} />
    </>
  );
}
