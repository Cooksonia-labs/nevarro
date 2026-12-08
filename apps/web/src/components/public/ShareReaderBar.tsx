import { Link } from 'react-router-dom';
import { Wordmark } from '@nevarro/ui';
import { BetaChip } from '../BetaChip';
import { useCopy } from '../../lib/i18n/language';

const COPY = {
  en: {
    aria: 'Try Nevarro',
    home: 'Nevarro home',
    pitch: 'Find newsletters worth reading — and somewhere calm to read them.',
    what: 'What is Nevarro?',
    try: 'Try Nevarro',
  },
  fr: {
    aria: 'Essayer Nevarro',
    home: 'Accueil Nevarro',
    pitch: 'Trouvez des infolettres qui valent la lecture — et un endroit calme pour les lire.',
    what: 'C’est quoi, Nevarro?',
    try: 'Essayer Nevarro',
  },
};

/**
 * Slim bottom-anchored conversion bar on the public share view.
 * Sits below the article in the normal flow — **not** sticky —
 * so it never covers the read. The pitch is the differentiator
 * ("Read it your way"), not a hard sales line.
 */
export function ShareReaderBar() {
  const t = useCopy(COPY);
  return (
    <aside
      data-testid="share-reader-bar"
      aria-label={t.aria}
      className="border-t border-[color:var(--n-200)] bg-[color:var(--n-50)] print:hidden"
    >
      <div className="mx-auto flex max-w-3xl flex-col items-center justify-between gap-3 px-6 py-4 text-sm sm:flex-row sm:gap-6">
        <div className="flex items-center gap-3">
          <Link to="/" aria-label={t.home} className="flex items-center">
            <Wordmark size={18} />
          </Link>
          {/* Outside the link so it doesn't join the mark's accessible name. */}
          <BetaChip />
          <span className="text-[color:var(--text-muted)]">{t.pitch}</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link
            to="/landing"
            className="rounded border border-[color:var(--n-300)] px-3 py-1.5 text-xs text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
          >
            {t.what}
          </Link>
          <Link
            to="/signup"
            className="rounded bg-[color:var(--accent)] px-3 py-1.5 text-xs font-medium text-[color:var(--n-50)] hover:opacity-95"
          >
            {t.try}
          </Link>
        </div>
      </div>
    </aside>
  );
}
