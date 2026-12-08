import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { API_BASE } from '../config';

/**
 * Lightweight i18n layer for the public surface (landing, pricing, auth,
 * legal). Deliberately not an i18n library: copy is colocated with the page it
 * belongs to as `{ en, ja, … }` dictionaries read via `useCopy`. **English is
 * required and is the fallback** for any language a given dictionary hasn't
 * translated yet, so locales can be added page-by-page without breaking the
 * untranslated ones. The authed app is English-only and never consumes this.
 *
 * Adding a language: add its code here + a native name in `LANG_NAMES`, extend
 * the country→language map in `apps/api/src/services/geo-language.ts` if needed,
 * then drop its key into whichever copy dictionaries you want translated.
 */
export const SUPPORTED_LANGS = [
  'en',
  'fr',
  'es',
  'de',
  'pt',
  'it',
  'nl',
  'pl',
  'cs',
  'el',
  'sv',
  'tr',
  'ru',
  'uk',
  'vi',
  'id',
  'th',
  'zh',
  'ja',
  'ko',
] as const;
export type Lang = (typeof SUPPORTED_LANGS)[number];

/** Native display names for the language switcher. */
export const LANG_NAMES: Record<Lang, string> = {
  en: 'English',
  fr: 'Français',
  es: 'Español',
  de: 'Deutsch',
  pt: 'Português',
  it: 'Italiano',
  nl: 'Nederlands',
  pl: 'Polski',
  cs: 'Čeština',
  el: 'Ελληνικά',
  sv: 'Svenska',
  tr: 'Türkçe',
  ru: 'Русский',
  uk: 'Українська',
  vi: 'Tiếng Việt',
  id: 'Bahasa Indonesia',
  th: 'ไทย',
  zh: '中文',
  ja: '日本語',
  ko: '한국어',
};

const STORAGE_KEY = 'nevarro:lang';

function isSupported(value: string | null | undefined): value is Lang {
  return !!value && (SUPPORTED_LANGS as readonly string[]).includes(value);
}

/** Map any BCP-47 tag ("es-MX", "pt-BR") to a supported language, or null. */
function toSupported(tag: string | null | undefined): Lang | null {
  const primary = (tag ?? '').toLowerCase().split('-')[0] ?? '';
  return isSupported(primary) ? primary : null;
}

function storedLang(): Lang | null {
  try {
    const s = localStorage.getItem(STORAGE_KEY);
    return isSupported(s) ? s : null;
  } catch {
    return null;
  }
}

/** Synchronous first paint: stored choice → browser language → English. */
function detectInitialLang(): Lang {
  const browser = typeof navigator === 'undefined' ? '' : (navigator.language ?? '');
  return storedLang() ?? toSupported(browser) ?? 'en';
}

/**
 * Ask the API which language the visitor's IP-country resolves to (Cloudflare).
 *
 * Takes a signal so the caller can abort it. The bare `catch` already covers
 * the abort: a cancelled fetch rejects with `AbortError`, which is exactly the
 * "we don't know, keep the current guess" answer this returns for every other
 * failure.
 */
async function fetchGeoLang(signal?: AbortSignal): Promise<Lang | null> {
  try {
    const res = await fetch(`${API_BASE}/geo`, {
      headers: { accept: 'application/json' },
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { language?: string | null };
    return toSupported(data.language);
  } catch {
    return null;
  }
}

interface LanguageContextValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
}

const LanguageContext = createContext<LanguageContextValue>({ lang: 'en', setLang: () => {} });

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(detectInitialLang);

  // Keep the document language honest for screen readers and hyphenation.
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  // When the visitor hasn't explicitly chosen a language, refine the initial
  // browser guess with their region (IP → country → language, via /geo).
  // Fire-and-forget and skipped entirely once they've picked one.
  //
  // The `cancelled` flag stops the setState; the controller stops the request.
  // Only the first mattered in practice — this provider wraps the app and never
  // unmounts — but leaving the fetch in flight meant cleanup that looked
  // complete and wasn't, which is the shape of bug that bites once the
  // component *does* get remounted (a test, a future route-level provider).
  useEffect(() => {
    if (storedLang()) return undefined;
    const controller = new AbortController();
    let cancelled = false;
    void fetchGeoLang(controller.signal).then((geo) => {
      if (!cancelled && geo && !storedLang()) setLangState(geo);
    });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage unavailable — the choice still applies for this visit.
    }
  }, []);

  return <LanguageContext.Provider value={{ lang, setLang }}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}

/**
 * A colocated copy dictionary: `en` is required (and the fallback); every other
 * supported language is optional, so pages translate incrementally.
 */
export type LocalizedCopy<T> = { en: T } & Partial<Record<Lang, T>>;

/** Resolve a `LocalizedCopy` dictionary for the active language (English fallback). */
export function useCopy<T>(copy: LocalizedCopy<T>): T {
  const { lang } = useLanguage();
  return copy[lang] ?? copy.en;
}
