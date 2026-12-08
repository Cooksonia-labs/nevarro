import { useLanguage, LANG_NAMES, SUPPORTED_LANGS, type Lang } from '../../lib/i18n/language';

/**
 * Language picker for the public chrome. A native `<select>` (styled to match
 * the pill chrome) so it scales past a couple of languages, stays keyboard- and
 * screen-reader-accessible for free, and shows each language in its own script.
 *
 * `compact` renders a globe-icon face with the full-width `<select>` overlaid
 * transparently on top — the native control (and its option list) stays intact,
 * but the header footprint shrinks to an icon so the mobile nav fits a 390px
 * viewport. The visible current language moves to a 2-letter code badge.
 */
export function LanguageToggle({ compact = false }: { compact?: boolean } = {}) {
  const { lang, setLang } = useLanguage();

  if (compact) {
    return (
      <div className="relative inline-flex h-8 w-11 items-center justify-center rounded-full border border-[color:var(--n-300)] text-[color:var(--n-700)]">
        <GlobeIcon />
        <span className="ml-0.5 text-[10px] font-semibold uppercase">{lang}</span>
        <select
          value={lang}
          onChange={(e) => setLang(e.target.value as Lang)}
          aria-label="Language"
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        >
          {SUPPORTED_LANGS.map((l) => (
            <option key={l} value={l} lang={l}>
              {LANG_NAMES[l]}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div className="relative inline-flex items-center">
      <select
        value={lang}
        onChange={(e) => setLang(e.target.value as Lang)}
        aria-label="Language"
        className="appearance-none rounded-full border border-[color:var(--n-300)] bg-transparent py-1 pl-3 pr-7 text-xs font-semibold text-[color:var(--n-700)] transition-colors hover:bg-[color:var(--n-100)]"
      >
        {SUPPORTED_LANGS.map((l) => (
          <option key={l} value={l} lang={l}>
            {LANG_NAMES[l]}
          </option>
        ))}
      </select>
      <svg
        aria-hidden
        viewBox="0 0 24 24"
        className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-[color:var(--n-500)]"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m6 9 6 6 6-6" />
      </svg>
    </div>
  );
}

function GlobeIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className="h-4 w-4 text-[color:var(--n-500)]"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <path d="M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18" />
    </svg>
  );
}
