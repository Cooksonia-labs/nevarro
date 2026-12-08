import { useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Wordmark } from '@nevarro/ui';
import { useCopy, type LocalizedCopy } from '../../lib/i18n/language';
import { PAYWALL, SOURCE_REPO_URL } from '../../lib/paywall';
import { BetaChip } from '../BetaChip';
import { LanguageToggle } from './LanguageToggle';

interface Props {
  /** Render a transparent header (lets the hero own the background). */
  transparentHeader?: boolean;
  /** Hide the marketing nav links — used on auth + share pages. */
  minimalNav?: boolean;
  children: ReactNode;
}

interface NavItem {
  to: string;
  label: string;
  /** Privacy + Terms stay reachable from the footer on phones — the header
   *  nav must fit a 390px viewport without horizontal scroll. */
  desktopOnly?: boolean;
}

type ChromeCopy = {
  home: string;
  nav: NavItem[];
  login: string;
  cta: string;
  tagline: string;
  legal: string;
  /** Accessible name for the mobile nav toggle. English fallback if untranslated. */
  menu?: string;
};

const COPY: LocalizedCopy<ChromeCopy> = {
  en: {
    home: 'Nevarro home',
    nav: [
      // The newsletter directory. `desktopOnly` keeps it out of the header on a
      // 390px viewport (see NavItem) while still rendering in the footer, which
      // is on every public page — and that footer link is the ONLY thing making
      // the directory reachable. Before it, every directory page was an
      // orphan: generated, in the sitemap, and linked from nowhere a crawler
      // starting at / could get to. `scripts/assert-link-graph.mjs` fails the
      // build if that happens again.
      { to: '/newsletters', label: 'Newsletters', desktopOnly: true },
      { to: '/pricing', label: 'Pricing' },
      { to: '/privacy', label: 'Privacy', desktopOnly: true },
      { to: '/terms', label: 'Terms', desktopOnly: true },
    ],
    login: 'Log in',
    cta: 'Get Nevarro',
    tagline: '© 2026 Nevarro · Discover and read newsletters worth your time.',
    legal: 'Legal',
    menu: 'Menu',
  },
  fr: {
    home: 'Accueil Nevarro',
    nav: [
      { to: '/pricing', label: 'Tarifs' },
      { to: '/privacy', label: 'Confidentialité', desktopOnly: true },
      { to: '/terms', label: 'Conditions', desktopOnly: true },
    ],
    login: 'Connexion',
    cta: 'Obtenir Nevarro',
    tagline: '© 2026 Nevarro · Découvrez et lisez les infolettres qui valent votre temps.',
    legal: 'Mentions légales',
  },
  es: {
    home: 'Inicio de Nevarro',
    nav: [
      { to: '/pricing', label: 'Precios' },
      { to: '/privacy', label: 'Privacidad', desktopOnly: true },
      { to: '/terms', label: 'Términos', desktopOnly: true },
    ],
    login: 'Iniciar sesión',
    cta: 'Obtener Nevarro',
    tagline: '© 2026 Nevarro · Descubre y lee las newsletters que valen tu tiempo.',
    legal: 'Legal',
  },
  ja: {
    home: 'Nevarro ホーム',
    nav: [
      { to: '/pricing', label: '料金' },
      { to: '/privacy', label: 'プライバシー', desktopOnly: true },
      { to: '/terms', label: '利用規約', desktopOnly: true },
    ],
    login: 'ログイン',
    cta: 'Nevarro を使う',
    tagline: '© 2026 Nevarro · 読む価値のあるニュースレターを見つけて読む.',
    legal: '法的情報',
  },
  ko: {
    home: 'Nevarro 홈',
    nav: [
      { to: '/pricing', label: '요금' },
      { to: '/privacy', label: '개인정보', desktopOnly: true },
      { to: '/terms', label: '약관', desktopOnly: true },
    ],
    login: '로그인',
    cta: 'Nevarro 시작',
    tagline: '© 2026 Nevarro · 시간을 들일 만한 뉴스레터를 찾아 읽기.',
    legal: '법적 고지',
  },
  de: {
    home: 'Nevarro Startseite',
    nav: [
      { to: '/pricing', label: 'Preise' },
      { to: '/privacy', label: 'Datenschutz', desktopOnly: true },
      { to: '/terms', label: 'AGB', desktopOnly: true },
    ],
    login: 'Anmelden',
    cta: 'Nevarro holen',
    tagline: '© 2026 Nevarro · Entdecke und lies Newsletter, die deine Zeit wert sind.',
    legal: 'Rechtliches',
  },
  pt: {
    home: 'Início do Nevarro',
    nav: [
      { to: '/pricing', label: 'Preços' },
      { to: '/privacy', label: 'Privacidade', desktopOnly: true },
      { to: '/terms', label: 'Termos', desktopOnly: true },
    ],
    login: 'Entrar',
    cta: 'Obter o Nevarro',
    tagline: '© 2026 Nevarro · Descubra e leia newsletters que valem o seu tempo.',
    legal: 'Jurídico',
  },
  it: {
    home: 'Home di Nevarro',
    nav: [
      { to: '/pricing', label: 'Prezzi' },
      { to: '/privacy', label: 'Privacy', desktopOnly: true },
      { to: '/terms', label: 'Termini', desktopOnly: true },
    ],
    login: 'Accedi',
    cta: 'Ottieni Nevarro',
    tagline: '© 2026 Nevarro · Scopri e leggi newsletter che valgono il tuo tempo.',
    legal: 'Note legali',
  },
  ru: {
    home: 'Главная Nevarro',
    nav: [
      { to: '/pricing', label: 'Цены' },
      { to: '/privacy', label: 'Конфиденциальность', desktopOnly: true },
      { to: '/terms', label: 'Условия', desktopOnly: true },
    ],
    login: 'Войти',
    cta: 'Получить Nevarro',
    tagline: '© 2026 Nevarro · Находите и читайте рассылки, которые стоят вашего времени.',
    legal: 'Правовая информация',
  },
  zh: {
    home: 'Nevarro 首页',
    nav: [
      { to: '/pricing', label: '价格' },
      { to: '/privacy', label: '隐私', desktopOnly: true },
      { to: '/terms', label: '条款', desktopOnly: true },
    ],
    login: '登录',
    cta: '获取 Nevarro',
    tagline: '© 2026 Nevarro · 发现并阅读值得你花时间的电子报.',
    legal: '法律信息',
  },
  nl: {
    home: 'Nevarro startpagina',
    nav: [
      { to: '/pricing', label: 'Prijzen' },
      { to: '/privacy', label: 'Privacy', desktopOnly: true },
      { to: '/terms', label: 'Voorwaarden', desktopOnly: true },
    ],
    login: 'Inloggen',
    cta: 'Nevarro halen',
    tagline: '© 2026 Nevarro · Ontdek en lees nieuwsbrieven die je tijd waard zijn.',
    legal: 'Juridisch',
  },
  pl: {
    home: 'Strona główna Nevarro',
    nav: [
      { to: '/pricing', label: 'Cennik' },
      { to: '/privacy', label: 'Prywatność', desktopOnly: true },
      { to: '/terms', label: 'Regulamin', desktopOnly: true },
    ],
    login: 'Zaloguj się',
    cta: 'Pobierz Nevarro',
    tagline: '© 2026 Nevarro · Odkrywaj i czytaj newslettery warte twojego czasu.',
    legal: 'Informacje prawne',
  },
  tr: {
    home: 'Nevarro ana sayfa',
    nav: [
      { to: '/pricing', label: 'Fiyatlar' },
      { to: '/privacy', label: 'Gizlilik', desktopOnly: true },
      { to: '/terms', label: 'Koşullar', desktopOnly: true },
    ],
    login: 'Giriş yap',
    cta: 'Nevarro’yu edin',
    tagline: '© 2026 Nevarro · Zamanına değer bültenleri keşfet ve oku.',
    legal: 'Yasal',
  },
  vi: {
    home: 'Trang chủ Nevarro',
    nav: [
      { to: '/pricing', label: 'Bảng giá' },
      { to: '/privacy', label: 'Quyền riêng tư', desktopOnly: true },
      { to: '/terms', label: 'Điều khoản', desktopOnly: true },
    ],
    login: 'Đăng nhập',
    cta: 'Nhận Nevarro',
    tagline: '© 2026 Nevarro · Khám phá và đọc những bản tin xứng đáng với thời gian của bạn.',
    legal: 'Pháp lý',
  },
  id: {
    home: 'Beranda Nevarro',
    nav: [
      { to: '/pricing', label: 'Harga' },
      { to: '/privacy', label: 'Privasi', desktopOnly: true },
      { to: '/terms', label: 'Ketentuan', desktopOnly: true },
    ],
    login: 'Masuk',
    cta: 'Dapatkan Nevarro',
    tagline: '© 2026 Nevarro · Temukan dan baca buletin yang pantas mendapat waktumu.',
    legal: 'Hukum',
  },
  cs: {
    home: 'Domů Nevarro',
    nav: [
      { to: '/pricing', label: 'Ceník' },
      { to: '/privacy', label: 'Soukromí', desktopOnly: true },
      { to: '/terms', label: 'Podmínky', desktopOnly: true },
    ],
    login: 'Přihlásit se',
    cta: 'Získat Nevarro',
    tagline: '© 2026 Nevarro · Objevuj a čti newslettery, které stojí za tvůj čas.',
    legal: 'Právní informace',
  },
  el: {
    home: 'Αρχική Nevarro',
    nav: [
      { to: '/pricing', label: 'Τιμές' },
      { to: '/privacy', label: 'Απόρρητο', desktopOnly: true },
      { to: '/terms', label: 'Όροι', desktopOnly: true },
    ],
    login: 'Σύνδεση',
    cta: 'Αποκτήστε το Nevarro',
    tagline: '© 2026 Nevarro · Ανακάλυψε και διάβασε newsletters που αξίζουν τον χρόνο σου.',
    legal: 'Νομικά',
  },
  sv: {
    home: 'Nevarro startsida',
    nav: [
      { to: '/pricing', label: 'Priser' },
      { to: '/privacy', label: 'Integritet', desktopOnly: true },
      { to: '/terms', label: 'Villkor', desktopOnly: true },
    ],
    login: 'Logga in',
    cta: 'Skaffa Nevarro',
    tagline: '© 2026 Nevarro · Upptäck och läs nyhetsbrev som är värda din tid.',
    legal: 'Juridik',
  },
  uk: {
    home: 'Головна Nevarro',
    nav: [
      { to: '/pricing', label: 'Ціни' },
      { to: '/privacy', label: 'Конфіденційність', desktopOnly: true },
      { to: '/terms', label: 'Умови', desktopOnly: true },
    ],
    login: 'Увійти',
    cta: 'Отримати Nevarro',
    tagline: '© 2026 Nevarro · Відкривайте і читайте розсилки, які варті вашого часу.',
    legal: 'Правова інформація',
  },
  th: {
    home: 'หน้าแรก Nevarro',
    nav: [
      { to: '/pricing', label: 'ราคา' },
      { to: '/privacy', label: 'ความเป็นส่วนตัว', desktopOnly: true },
      { to: '/terms', label: 'ข้อกำหนด', desktopOnly: true },
    ],
    login: 'เข้าสู่ระบบ',
    cta: 'รับ Nevarro',
    tagline: '© 2026 Nevarro · ค้นพบและอ่านจดหมายข่าวที่คุ้มค่าเวลาของคุณ.',
    legal: 'กฎหมาย',
  },
};

/**
 * Public-side chrome. Shared by every page a non-user lands on —
 * marketing, auth, and the public share view. Distinct from the
 * authed app shell on purpose: no theme toggle, no sign-out button,
 * no in-app navigation. Keeps the focus on the message.
 *
 * The header is sticky so the brand mark is always one click from
 * the landing page, but the surrounding pages stay decorative-free.
 */
export function PublicChrome({ transparentHeader, minimalNav, children }: Props) {
  const t = useCopy(COPY);
  // Nevarro is free and open source, so a "Pricing" entry in the nav would
  // advertise a price nobody is asked to pay. The `/pricing` route itself stays
  // reachable (it explains that everything is free and how to self-host) rather
  // than being torn out: the plan cards behind it are kept dormant for
  // `PAYWALL`, along with 20 locales of pricing copy and their parity test.
  const nav = PAYWALL ? t.nav : t.nav.filter((item) => item.to !== '/pricing');
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();

  // Close the mobile menu on navigation and on Escape.
  useEffect(() => setMenuOpen(false), [pathname]);
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <div className="flex min-h-screen flex-col bg-[color:var(--n-50)] text-[color:var(--n-900)]">
      <header
        className={
          'material sticky top-0 z-30 border-b ' +
          (transparentHeader && !menuOpen
            ? 'border-transparent'
            : 'border-[color:var(--material-border)]')
        }
      >
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-6 py-3">
          {/* The chip sits outside the link so it doesn't join the mark's
              accessible name ("Nevarro home Beta"). */}
          <div className="flex items-center gap-2">
            <Link to="/" aria-label={t.home} className="flex items-center">
              <Wordmark size={20} />
            </Link>
            <BetaChip />
          </div>

          {/* Desktop: full inline nav. */}
          <nav aria-label="Public" className="hidden items-center gap-1 text-sm sm:flex">
            {!minimalNav
              ? nav.map((item) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      'whitespace-nowrap rounded px-3 py-1.5 text-[color:var(--n-700)] hover:bg-[color:var(--n-100)] ' +
                      (item.desktopOnly ? 'hidden sm:block ' : '') +
                      (isActive ? 'font-medium text-[color:var(--n-900)]' : '')
                    }
                  >
                    {item.label}
                  </NavLink>
                ))
              : null}
            <Link
              to="/login"
              className="whitespace-nowrap rounded px-3 py-1.5 text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
            >
              {t.login}
            </Link>
            <Link
              to="/signup"
              className="whitespace-nowrap rounded bg-[color:var(--accent)] px-3 py-1.5 font-medium text-[color:var(--n-50)] hover:opacity-95"
            >
              {t.cta}
            </Link>
            <LanguageToggle />
          </nav>

          {/* Mobile: primary CTA + compact language + menu toggle (or login when
              the nav is minimal, e.g. the share view — nothing to collapse). */}
          <div className="flex items-center gap-2 sm:hidden">
            <Link
              to="/signup"
              className="whitespace-nowrap rounded-full bg-[color:var(--accent)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-50)] hover:opacity-95"
            >
              {t.cta}
            </Link>
            <LanguageToggle compact />
            {minimalNav ? (
              <Link
                to="/login"
                className="whitespace-nowrap rounded px-2 py-1.5 text-sm text-[color:var(--n-700)]"
              >
                {t.login}
              </Link>
            ) : (
              <button
                type="button"
                aria-label={t.menu ?? 'Menu'}
                aria-expanded={menuOpen}
                aria-controls="public-mobile-menu"
                onClick={() => setMenuOpen((o) => !o)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[color:var(--n-300)] text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
              >
                {menuOpen ? <CloseIcon /> : <MenuIcon />}
              </button>
            )}
          </div>
        </div>

        {/* Mobile menu panel — the collapsed nav links. */}
        {menuOpen && !minimalNav ? (
          <nav
            id="public-mobile-menu"
            aria-label="Public"
            className="mx-auto flex max-w-5xl flex-col gap-0.5 border-t border-[color:var(--n-200)] px-4 py-2 text-sm sm:hidden"
          >
            {nav.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  'rounded px-3 py-2 text-[color:var(--n-700)] hover:bg-[color:var(--n-100)] ' +
                  (isActive ? 'font-medium text-[color:var(--n-900)]' : '')
                }
              >
                {item.label}
              </NavLink>
            ))}
            <Link
              to="/login"
              className="rounded px-3 py-2 text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
            >
              {t.login}
            </Link>
          </nav>
        ) : null}
      </header>

      <main id="content" className="flex-1">
        {children}
      </main>

      <footer className="border-t border-[color:var(--n-200)] bg-[color:var(--n-50)]">
        <div className="mx-auto flex max-w-5xl flex-col items-center justify-between gap-3 px-6 py-6 text-xs text-[color:var(--text-muted)] sm:flex-row">
          <span>{t.tagline}</span>
          <nav aria-label={t.legal} className="flex items-center gap-4">
            {nav.map((item) => (
              <Link key={item.to} to={item.to} className="hover:text-[color:var(--n-900)]">
                {item.label}
              </Link>
            ))}
            {/* AGPL-3.0 §13: offer the source to everyone who uses the service.
                "GitHub" is a proper noun, so it needs no translation. */}
            <a
              href={SOURCE_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="footer-source-code"
              className="hover:text-[color:var(--n-900)]"
            >
              GitHub
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}

/** Inline hamburger / close glyphs (kept out of the curated 10-icon set). */
function MenuIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className="h-4 w-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}
