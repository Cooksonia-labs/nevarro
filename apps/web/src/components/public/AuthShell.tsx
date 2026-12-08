import { type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Wordmark } from '@nevarro/ui';
import { BetaChip } from '../BetaChip';
import { useCopy, type LocalizedCopy } from '../../lib/i18n/language';
import { AuthFeatureDemo } from './AuthFeatureDemo';
import { LanguageToggle } from './LanguageToggle';

interface Props {
  /** Page title — rendered as h1 above the form. */
  title: string;
  /** Optional supporting line under the title. */
  subtitle?: string;
  /** Form content (controls, submit, error). */
  children: ReactNode;
  /** Optional caption under the form (e.g. "Log in" / "Sign up" link). */
  footer?: ReactNode;
}

/** Exported for `tests/auth-demo-i18n` — locale parity has to be asserted. */
export const AUTH_SHELL_COPY: LocalizedCopy<{
  about: string;
  home: string;
  tagline: string;
  /** Sets the expectation the picker would otherwise break. See below. */
  appLanguage: string;
}> = {
  en: {
    about: 'What Nevarro does',
    home: 'Nevarro home',
    tagline: '© 2026 Nevarro · Discover and read newsletters worth your time.',
    appLanguage:
      'The app itself is English-only for now — this picker translates these public pages.',
  },
  fr: {
    about: 'Ce que fait Nevarro',
    home: 'Accueil Nevarro',
    tagline: '© 2026 Nevarro · Découvrez et lisez les infolettres qui valent votre temps.',
    appLanguage:
      "L'application elle-même n'est qu'en anglais pour l'instant ; ce sélecteur traduit ces pages publiques.",
  },
  es: {
    about: 'Qué hace Nevarro',
    home: 'Inicio de Nevarro',
    tagline: '© 2026 Nevarro · Descubre y lee las newsletters que valen tu tiempo.',
    appLanguage:
      'La aplicación en sí está solo en inglés por ahora: este selector traduce estas páginas públicas.',
  },
  de: {
    about: 'Was Nevarro macht',
    home: 'Nevarro Startseite',
    tagline: '© 2026 Nevarro · Entdecke und lies Newsletter, die deine Zeit wert sind.',
    appLanguage:
      'Die App selbst ist vorerst nur auf Englisch — diese Auswahl übersetzt diese öffentlichen Seiten.',
  },
  pt: {
    about: 'O que o Nevarro faz',
    home: 'Página inicial do Nevarro',
    tagline: '© 2026 Nevarro · Descubra e leia newsletters que valem o seu tempo.',
    appLanguage:
      'A aplicação em si está apenas em inglês por agora — este seletor traduz estas páginas públicas.',
  },
  it: {
    about: 'Cosa fa Nevarro',
    home: 'Home di Nevarro',
    tagline: '© 2026 Nevarro · Scopri e leggi newsletter che valgono il tuo tempo.',
    appLanguage:
      'L’app in sé è solo in inglese per ora: questo selettore traduce queste pagine pubbliche.',
  },
  nl: {
    about: 'Wat Nevarro doet',
    home: 'Nevarro home',
    tagline: '© 2026 Nevarro · Ontdek en lees nieuwsbrieven die je tijd waard zijn.',
    appLanguage:
      'De app zelf is voorlopig alleen in het Engels — deze keuze vertaalt deze openbare pagina’s.',
  },
  pl: {
    about: 'Co robi Nevarro',
    home: 'Strona główna Nevarro',
    tagline: '© 2026 Nevarro · Odkrywaj i czytaj newslettery warte twojego czasu.',
    appLanguage:
      'Sama aplikacja jest na razie tylko po angielsku — ten wybór tłumaczy te strony publiczne.',
  },
  cs: {
    about: 'Co Nevarro umí',
    home: 'Domovská stránka Nevarro',
    tagline: '© 2026 Nevarro · Objevuj a čti newslettery, které stojí za tvůj čas.',
    appLanguage:
      'Samotná aplikace je zatím jen v angličtině — tento přepínač překládá tyto veřejné stránky.',
  },
  el: {
    about: 'Τι κάνει το Nevarro',
    home: 'Αρχική του Nevarro',
    tagline: '© 2026 Nevarro · Ανακάλυψε και διάβασε newsletters που αξίζουν τον χρόνο σου.',
    appLanguage:
      'Η εφαρμογή είναι προς το παρόν μόνο στα αγγλικά — αυτή η επιλογή μεταφράζει αυτές τις δημόσιες σελίδες.',
  },
  sv: {
    about: 'Vad Nevarro gör',
    home: 'Nevarro startsida',
    tagline: '© 2026 Nevarro · Upptäck och läs nyhetsbrev som är värda din tid.',
    appLanguage:
      'Själva appen finns bara på engelska än — det här valet översätter dessa offentliga sidor.',
  },
  tr: {
    about: 'Nevarro ne yapar',
    home: 'Nevarro ana sayfa',
    tagline: '© 2026 Nevarro · Zamanına değer bültenleri keşfet ve oku.',
    appLanguage:
      'Uygulamanın kendisi şimdilik yalnızca İngilizce — bu seçim yalnızca bu genel sayfaları çevirir.',
  },
  ru: {
    about: 'Что делает Nevarro',
    home: 'Главная Nevarro',
    tagline: '© 2026 Nevarro · Находите и читайте рассылки, которые стоят вашего времени.',
    appLanguage:
      'Само приложение пока только на английском — этот переключатель переводит эти публичные страницы.',
  },
  uk: {
    about: 'Що робить Nevarro',
    home: 'Головна Nevarro',
    tagline: '© 2026 Nevarro · Відкривайте і читайте розсилки, які варті вашого часу.',
    appLanguage:
      'Сам застосунок поки лише англійською — цей перемикач перекладає ці публічні сторінки.',
  },
  vi: {
    about: 'Nevarro làm gì',
    home: 'Trang chủ Nevarro',
    tagline: '© 2026 Nevarro · Khám phá và đọc những bản tin xứng đáng với thời gian của bạn.',
    appLanguage:
      'Bản thân ứng dụng hiện chỉ có tiếng Anh — bộ chọn này dịch các trang công khai này.',
  },
  id: {
    about: 'Apa yang dilakukan Nevarro',
    home: 'Beranda Nevarro',
    tagline: '© 2026 Nevarro · Temukan dan baca buletin yang pantas mendapat waktumu.',
    appLanguage:
      'Aplikasinya sendiri baru tersedia dalam bahasa Inggris — pilihan ini menerjemahkan halaman publik ini.',
  },
  th: {
    about: 'Nevarro ทำอะไร',
    home: 'หน้าแรก Nevarro',
    tagline: '© 2026 Nevarro · ค้นพบและอ่านจดหมายข่าวที่คุ้มค่าเวลาของคุณ',
    appLanguage: 'ตัวแอปยังมีเฉพาะภาษาอังกฤษ ตัวเลือกนี้แปลเฉพาะหน้าสาธารณะเหล่านี้',
  },
  zh: {
    about: 'Nevarro 是什么',
    home: 'Nevarro 首页',
    tagline: '© 2026 Nevarro · 发现并阅读值得你花时间的电子报。',
    appLanguage: '应用本身目前仅有英文——此选择器只翻译这些公开页面。',
  },
  ja: {
    about: 'Nevarro でできること',
    home: 'Nevarro ホーム',
    tagline: '© 2026 Nevarro · 読む価値のあるニュースレターを見つけて読む。',
    appLanguage: 'アプリ本体は現在英語のみです。この選択はこれらの公開ページを翻訳します。',
  },
  ko: {
    about: 'Nevarro가 하는 일',
    home: 'Nevarro 홈',
    tagline: '© 2026 Nevarro · 시간을 들일 만한 뉴스레터를 찾아 읽기.',
    appLanguage: '앱 자체는 현재 영어만 지원합니다. 이 선택은 공개 페이지에만 적용됩니다.',
  },
};

/**
 * Two-column layout for /login and /signup. Quiet panel on the left,
 * form on the right. Deliberately unlike the authed app shell — no theme
 * toggle, no in-app nav, a single Wordmark link back home.
 *
 * The panel used to rotate three brand stat tiles. It now runs
 * `AuthFeatureDemo` — a scripted miniature of Stacks and Discover actually
 * working — because a reader one field away from the product is better served
 * seeing it than reading a claim about it. The demo owns its own motion gating
 * and act indicators.
 *
 * The panel collapses on mobile so the form is the first thing the user sees.
 */
export function AuthShell({ title, subtitle, children, footer }: Props) {
  const t = useCopy(AUTH_SHELL_COPY);

  return (
    <div className="grid min-h-screen grid-cols-1 bg-[color:var(--n-50)] text-[color:var(--n-900)] md:grid-cols-2">
      <aside
        aria-label={t.about}
        data-testid="auth-brand-panel"
        className="relative hidden overflow-hidden border-r border-[color:var(--n-200)] bg-[color:var(--n-100)] md:flex md:flex-col md:justify-between md:p-10"
      >
        {/* Chip outside the link, so it doesn't join the mark's accessible
            name ("Nevarro home Beta"). Same shape as PublicChrome. */}
        <div className="relative z-10 flex items-center gap-2">
          <Link to="/" aria-label={t.home} className="flex items-center">
            <Wordmark size={24} />
          </Link>
          <BetaChip />
        </div>

        <AuthFeatureDemo />

        <div data-testid="auth-panel-tagline" className="text-xs text-[color:var(--text-muted)]">
          {t.tagline}
        </div>
      </aside>

      <section
        aria-labelledby="auth-heading"
        className="relative flex flex-col justify-center px-6 py-10 md:px-12"
      >
        {/*
          The language note belongs here and nowhere else.

          The picker offers twenty languages and the public pages genuinely
          speak all twenty — but the authed app is English-only by design
          (`lib/i18n/language.tsx` says so, and never renders this control
          inside the app). So the picker describes its own surface accurately,
          and the expectation only breaks one step later: pick Thai on the
          landing page, sign up, and land in an English product.

          This is that step. An external audit read the twenty-language menu as
          over-promising; the fix is to say where the translation stops at the
          moment someone is about to cross that line, rather than to delete
          nineteen languages of real translated copy. Translated itself, because
          an English-only notice is no use to the reader who needs it.
        */}
        <div className="absolute right-6 top-6 flex max-w-[min(18rem,60vw)] flex-col items-end gap-1.5">
          <LanguageToggle />
          <p className="text-right text-[11px] leading-snug text-[color:var(--text-muted)]">
            {t.appLanguage}
          </p>
        </div>
        <div className="md:hidden">
          {/* The brand panel is hidden below md, so this is the only mark a
              phone user sees — it needs the chip too. */}
          <div className="mb-8 flex items-center gap-2">
            <Link to="/" aria-label={t.home} className="inline-flex items-center">
              <Wordmark size={20} />
            </Link>
            <BetaChip />
          </div>
        </div>
        <div className="max-w-sm">
          <h1
            id="auth-heading"
            className="text-2xl font-semibold tracking-tight text-[color:var(--n-900)]"
          >
            {title}
          </h1>
          {subtitle ? (
            <p className="mt-1 text-sm text-[color:var(--text-muted)]">{subtitle}</p>
          ) : null}
          <div className="mt-6">{children}</div>
          {footer ? (
            <div className="mt-5 text-sm text-[color:var(--text-muted)]">{footer}</div>
          ) : null}
        </div>
      </section>
    </div>
  );
}
