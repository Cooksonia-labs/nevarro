import type { LocalizedCopy } from '../i18n/language';

/**
 * One-tap example searches shown under the discover search box and the landing
 * "Try the search" demo. A deliberate mix of topics, regions, and
 * natural-language intent so people learn the box takes all three — the search
 * service understands region words in free text ("canadian" applies the Canada
 * facet; see services/search/app/search.py).
 */
export const SUGGESTED_SEARCHES = [
  'AI',
  'finance',
  'popular canadian newsletters',
  'indian startups',
  'morning news briefing',
  'climate',
  'crypto',
  'design',
];

export interface SuggestedSearch {
  /** Chip text shown to the visitor (and placed in the input on tap). */
  label: string;
  /** Query actually sent to the search service. */
  query: string;
}

/**
 * Localized chips for the public landing demo. The catalog is English-language,
 * so FR labels map to the equivalent English query — sending the FR text raw
 * returns fuzzy off-topic matches ("infolettres québécoises populaires"
 * surfaces AWS newsletters).
 */
export const LOCALIZED_SUGGESTED_SEARCHES: LocalizedCopy<SuggestedSearch[]> = {
  en: SUGGESTED_SEARCHES.map((s) => ({ label: s, query: s })),
  fr: [
    { label: 'IA', query: 'AI' },
    { label: 'finance', query: 'finance' },
    { label: 'infolettres québécoises populaires', query: 'popular canadian newsletters' },
    { label: 'startups indiennes', query: 'indian startups' },
    { label: 'actualités du matin', query: 'morning news briefing' },
    { label: 'climat', query: 'climate' },
    { label: 'crypto', query: 'crypto' },
    { label: 'design', query: 'design' },
  ],
  es: [
    { label: 'IA', query: 'AI' },
    { label: 'finanzas', query: 'finance' },
    { label: 'boletines populares', query: 'popular newsletters' },
    { label: 'startups', query: 'indian startups' },
    { label: 'resumen de noticias', query: 'morning news briefing' },
    { label: 'clima', query: 'climate' },
    { label: 'cripto', query: 'crypto' },
    { label: 'diseño', query: 'design' },
  ],
  ja: [
    { label: 'AI', query: 'AI' },
    { label: '金融', query: 'finance' },
    { label: '人気のニュースレター', query: 'popular newsletters' },
    { label: 'スタートアップ', query: 'startups' },
    { label: '朝のニュース', query: 'morning news briefing' },
    { label: '気候', query: 'climate' },
    { label: '暗号資産', query: 'crypto' },
    { label: 'デザイン', query: 'design' },
  ],
  ko: [
    { label: 'AI', query: 'AI' },
    { label: '금융', query: 'finance' },
    { label: '인기 뉴스레터', query: 'popular newsletters' },
    { label: '스타트업', query: 'startups' },
    { label: '아침 뉴스', query: 'morning news briefing' },
    { label: '기후', query: 'climate' },
    { label: '크립토', query: 'crypto' },
    { label: '디자인', query: 'design' },
  ],
  de: [
    { label: 'KI', query: 'AI' },
    { label: 'Finanzen', query: 'finance' },
    { label: 'beliebte Newsletter', query: 'popular newsletters' },
    { label: 'Startups', query: 'startups' },
    { label: 'Nachrichten am Morgen', query: 'morning news briefing' },
    { label: 'Klima', query: 'climate' },
    { label: 'Krypto', query: 'crypto' },
    { label: 'Design', query: 'design' },
  ],
  pt: [
    { label: 'IA', query: 'AI' },
    { label: 'finanças', query: 'finance' },
    { label: 'newsletters populares', query: 'popular newsletters' },
    { label: 'startups', query: 'startups' },
    { label: 'resumo de notícias', query: 'morning news briefing' },
    { label: 'clima', query: 'climate' },
    { label: 'cripto', query: 'crypto' },
    { label: 'design', query: 'design' },
  ],
  it: [
    { label: 'IA', query: 'AI' },
    { label: 'finanza', query: 'finance' },
    { label: 'newsletter popolari', query: 'popular newsletters' },
    { label: 'startup', query: 'startups' },
    { label: 'notizie del mattino', query: 'morning news briefing' },
    { label: 'clima', query: 'climate' },
    { label: 'cripto', query: 'crypto' },
    { label: 'design', query: 'design' },
  ],
  ru: [
    { label: 'ИИ', query: 'AI' },
    { label: 'финансы', query: 'finance' },
    { label: 'популярные рассылки', query: 'popular newsletters' },
    { label: 'стартапы', query: 'startups' },
    { label: 'утренние новости', query: 'morning news briefing' },
    { label: 'климат', query: 'climate' },
    { label: 'крипто', query: 'crypto' },
    { label: 'дизайн', query: 'design' },
  ],
  zh: [
    { label: 'AI', query: 'AI' },
    { label: '金融', query: 'finance' },
    { label: '热门新闻通讯', query: 'popular newsletters' },
    { label: '初创公司', query: 'startups' },
    { label: '早间新闻', query: 'morning news briefing' },
    { label: '气候', query: 'climate' },
    { label: '加密', query: 'crypto' },
    { label: '设计', query: 'design' },
  ],
  nl: [
    { label: 'AI', query: 'AI' },
    { label: 'financiën', query: 'finance' },
    { label: 'populaire nieuwsbrieven', query: 'popular newsletters' },
    { label: 'startups', query: 'startups' },
    { label: 'ochtendnieuws', query: 'morning news briefing' },
    { label: 'klimaat', query: 'climate' },
    { label: 'crypto', query: 'crypto' },
    { label: 'design', query: 'design' },
  ],
  pl: [
    { label: 'AI', query: 'AI' },
    { label: 'finanse', query: 'finance' },
    { label: 'popularne newslettery', query: 'popular newsletters' },
    { label: 'startupy', query: 'startups' },
    { label: 'poranne wiadomości', query: 'morning news briefing' },
    { label: 'klimat', query: 'climate' },
    { label: 'krypto', query: 'crypto' },
    { label: 'design', query: 'design' },
  ],
  tr: [
    { label: 'yapay zeka', query: 'AI' },
    { label: 'finans', query: 'finance' },
    { label: 'popüler bültenler', query: 'popular newsletters' },
    { label: 'girişimler', query: 'startups' },
    { label: 'sabah haberleri', query: 'morning news briefing' },
    { label: 'iklim', query: 'climate' },
    { label: 'kripto', query: 'crypto' },
    { label: 'tasarım', query: 'design' },
  ],
  vi: [
    { label: 'AI', query: 'AI' },
    { label: 'tài chính', query: 'finance' },
    { label: 'bản tin phổ biến', query: 'popular newsletters' },
    { label: 'khởi nghiệp', query: 'startups' },
    { label: 'tin buổi sáng', query: 'morning news briefing' },
    { label: 'khí hậu', query: 'climate' },
    { label: 'tiền mã hóa', query: 'crypto' },
    { label: 'thiết kế', query: 'design' },
  ],
  id: [
    { label: 'AI', query: 'AI' },
    { label: 'keuangan', query: 'finance' },
    { label: 'newsletter populer', query: 'popular newsletters' },
    { label: 'startup', query: 'startups' },
    { label: 'berita pagi', query: 'morning news briefing' },
    { label: 'iklim', query: 'climate' },
    { label: 'kripto', query: 'crypto' },
    { label: 'desain', query: 'design' },
  ],
  cs: [
    { label: 'AI', query: 'AI' },
    { label: 'finance', query: 'finance' },
    { label: 'oblíbené newslettery', query: 'popular newsletters' },
    { label: 'startupy', query: 'startups' },
    { label: 'ranní zprávy', query: 'morning news briefing' },
    { label: 'klima', query: 'climate' },
    { label: 'krypto', query: 'crypto' },
    { label: 'design', query: 'design' },
  ],
  el: [
    { label: 'AI', query: 'AI' },
    { label: 'οικονομικά', query: 'finance' },
    { label: 'δημοφιλή newsletter', query: 'popular newsletters' },
    { label: 'startups', query: 'startups' },
    { label: 'πρωινές ειδήσεις', query: 'morning news briefing' },
    { label: 'κλίμα', query: 'climate' },
    { label: 'κρύπτο', query: 'crypto' },
    { label: 'σχεδιασμός', query: 'design' },
  ],
  sv: [
    { label: 'AI', query: 'AI' },
    { label: 'ekonomi', query: 'finance' },
    { label: 'populära nyhetsbrev', query: 'popular newsletters' },
    { label: 'startups', query: 'startups' },
    { label: 'morgonnyheter', query: 'morning news briefing' },
    { label: 'klimat', query: 'climate' },
    { label: 'krypto', query: 'crypto' },
    { label: 'design', query: 'design' },
  ],
  uk: [
    { label: 'ШІ', query: 'AI' },
    { label: 'фінанси', query: 'finance' },
    { label: 'популярні розсилки', query: 'popular newsletters' },
    { label: 'стартапи', query: 'startups' },
    { label: 'ранкові новини', query: 'morning news briefing' },
    { label: 'клімат', query: 'climate' },
    { label: 'крипто', query: 'crypto' },
    { label: 'дизайн', query: 'design' },
  ],
  th: [
    { label: 'AI', query: 'AI' },
    { label: 'การเงิน', query: 'finance' },
    { label: 'จดหมายข่าวยอดนิยม', query: 'popular newsletters' },
    { label: 'สตาร์ทอัพ', query: 'startups' },
    { label: 'ข่าวเช้า', query: 'morning news briefing' },
    { label: 'สภาพภูมิอากาศ', query: 'climate' },
    { label: 'คริปโต', query: 'crypto' },
    { label: 'ดีไซน์', query: 'design' },
  ],
};

const LABEL_TO_QUERY = new Map(
  Object.values(LOCALIZED_SUGGESTED_SEARCHES)
    .flat()
    .map(({ label, query }) => [label, query]),
);

/**
 * Resolve the input box's value to the query the engine should see: an exact
 * chip label (any language) translates to its English catalog query; free text
 * passes through untouched.
 */
export function resolveSuggestedQuery(input: string): string {
  return LABEL_TO_QUERY.get(input.trim()) ?? input;
}
