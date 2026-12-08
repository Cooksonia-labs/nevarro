import { useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { Numeric } from '@nevarro/ui';
import { PublicChrome } from '../../components/public/PublicChrome';
import { resolveTheme, subscribeTheme, type ResolvedTheme } from '../../lib/theme';
import { CadenceToggle, PlanCards, type Cadence } from './PlanCards';
import { PRICING_COPY } from './pricing.copy';
import { BETA_COPY } from './beta.copy';
import { BETA } from '../../lib/beta';
import { PAYWALL, SOURCE_REPO_URL } from '../../lib/paywall';
import { OPEN_SOURCE_COPY } from './open-source.copy';
import {
  DiscoverSection,
  Faq,
  FinalCta,
  HowItWorks,
  ProblemSection,
  SocialProofBar,
  Sources,
} from './sections';
import { FeatureShowcase } from './feature-showcase';
import { StacksSection } from './stacks-section';
import { ComparisonSection, WhoItsFor, TrustPrivacy } from './value';
import { TrySearch } from './try-search';
import { NewsletterLogo } from '../../components/inbox/NewsletterLogo';
import { useCopy, type LocalizedCopy } from '../../lib/i18n/language';
import { usePageMeta, type PageMeta } from '../../lib/page-meta';

/**
 * The demo inbox newsletters are INVENTED, and there is deliberately no domain
 * map here any more.
 *
 * This mock used to list Stratechery, Platformer, Money Stuff and The
 * Information against subject lines none of them ever published, and fetched
 * each publication's real logo through the `/logo` proxy to sit beside it. Two
 * problems in one row: a headline falsely attributed to a real masthead, and
 * four real brand marks on a marketing page, which reads as an endorsement
 * nobody gave us.
 *
 * Invented names fix both at once, and cost nothing in translation — the
 * `name` fields were identical across all 20 locales (only `subject` is
 * translated), so these swap in one place per locale with every subject left
 * as it was. `NewsletterLogo` falls back to a deterministic initials chip when
 * it has no host, so the row still paints a mark; it just isn't someone
 * else's. Keep them fictional: a real name here is the bug, not a feature.
 */

/** The homepage leads with the brand (brand-first beats "Home — Nevarro" in
 *  search results); every other public page uses "Page Name — Nevarro". */
export const META: LocalizedCopy<PageMeta> = {
  en: {
    title: 'Nevarro — Discover and read newsletters worth your time',
    description:
      'Find newsletters worth reading, subscribe in a click, and read them in one calm space outside your main inbox — ordered by what you actually open. Free to start.',
  },
  fr: {
    title: 'Nevarro — Découvrez et lisez les infolettres qui valent votre temps',
    description:
      'Trouvez des infolettres qui valent la lecture, abonnez-vous en un clic et lisez-les dans un espace calme, hors de votre boîte principale — classées selon ce que vous ouvrez vraiment. Gratuit pour commencer.',
  },
  es: {
    title: 'Nevarro — Descubre y lee las newsletters que valen tu tiempo',
    description:
      'Encuentra newsletters que valgan la lectura, suscríbete en un clic y léelas en un espacio tranquilo fuera de tu bandeja principal — ordenadas por lo que realmente abres. Gratis para empezar.',
  },
  ja: {
    title: 'Nevarro — 読む価値のあるニュースレターを見つけて読む',
    description:
      '読む価値のあるニュースレターを見つけ、ワンクリックで購読し、メインの受信箱から離れた静かな場所で読めます。実際に開くものを優先して並びます。無料で始められます。',
  },
  ko: {
    title: 'Nevarro — 시간을 들일 만한 뉴스레터를 찾아 읽기',
    description:
      '읽을 만한 뉴스레터를 찾아 한 번의 클릭으로 구독하고, 기본 받은편지함과 떨어진 차분한 공간에서 읽으세요. 실제로 여는 순서로 정렬됩니다. 무료로 시작.',
  },
  de: {
    title: 'Nevarro — Entdecke und lies Newsletter, die deine Zeit wert sind',
    description:
      'Finde Newsletter, die sich lohnen, abonniere mit einem Klick und lies sie an einem ruhigen Ort außerhalb deines Haupt-Postfachs — sortiert nach dem, was du wirklich öffnest. Kostenlos starten.',
  },
  pt: {
    title: 'Nevarro — Descubra e leia newsletters que valem o seu tempo',
    description:
      'Encontre newsletters que valem a leitura, assine com um clique e leia num espaço calmo fora da sua caixa principal — ordenadas pelo que você realmente abre. Grátis para começar.',
  },
  it: {
    title: 'Nevarro — Scopri e leggi newsletter che valgono il tuo tempo',
    description:
      'Trova newsletter che vale la pena leggere, iscriviti con un clic e leggile in uno spazio tranquillo fuori dalla tua casella principale — ordinate per quello che apri davvero. Gratis per iniziare.',
  },
  ru: {
    title: 'Nevarro — Находите и читайте рассылки, которые стоят вашего времени',
    description:
      'Находите рассылки, которые стоит читать, подписывайтесь в один клик и читайте их в спокойном месте отдельно от основной почты — в порядке того, что вы действительно открываете. Начните бесплатно.',
  },
  zh: {
    title: 'Nevarro — 发现并阅读值得你花时间的电子报',
    description:
      '找到值得读的电子报，一键订阅，在主收件箱之外的安静空间里阅读——按你真正会打开的顺序排列。免费开始。',
  },
  nl: {
    title: 'Nevarro — Ontdek en lees nieuwsbrieven die je tijd waard zijn',
    description:
      'Vind nieuwsbrieven die het lezen waard zijn, abonneer je met één klik en lees ze op een rustige plek buiten je hoofdinbox — gesorteerd op wat je echt opent. Gratis om te beginnen.',
  },
  pl: {
    title: 'Nevarro — Odkrywaj i czytaj newslettery warte twojego czasu',
    description:
      'Znajdź newslettery warte czytania, zapisz się jednym kliknięciem i czytaj je w spokojnym miejscu poza główną skrzynką — uporządkowane według tego, co naprawdę otwierasz. Za darmo na start.',
  },
  tr: {
    title: 'Nevarro — Zamanına değer bültenleri keşfet ve oku',
    description:
      'Okumaya değer bültenleri bulun, tek tıkla abone olun ve ana gelen kutunuzun dışında sakin bir alanda okuyun — gerçekten açtıklarınıza göre sıralanmış. Başlaması ücretsiz.',
  },
  vi: {
    title: 'Nevarro — Khám phá và đọc những bản tin xứng đáng với thời gian của bạn',
    description:
      'Tìm những bản tin đáng đọc, đăng ký bằng một cú nhấp và đọc chúng trong một không gian yên tĩnh ngoài hộp thư chính — sắp xếp theo thứ bạn thực sự mở. Miễn phí để bắt đầu.',
  },
  id: {
    title: 'Nevarro — Temukan dan baca buletin yang pantas mendapat waktumu',
    description:
      'Temukan buletin yang layak dibaca, berlangganan dengan sekali klik, dan baca di ruang tenang di luar kotak masuk utama Anda — diurutkan berdasarkan yang benar-benar Anda buka. Gratis untuk memulai.',
  },
  cs: {
    title: 'Nevarro — Objevuj a čti newslettery, které stojí za tvůj čas',
    description:
      'Najdi newslettery, které stojí za čtení, přihlas se jedním kliknutím a čti je v klidném prostoru mimo svou hlavní schránku — seřazené podle toho, co skutečně otevíráš. Zdarma na začátek.',
  },
  el: {
    title: 'Nevarro — Ανακάλυψε και διάβασε newsletters που αξίζουν τον χρόνο σου',
    description:
      'Βρείτε newsletter που αξίζει να διαβάσετε, κάντε συνδρομή με ένα κλικ και διαβάστε τα σε έναν ήρεμο χώρο έξω από τα κύρια εισερχόμενά σας — ταξινομημένα με βάση αυτά που πραγματικά ανοίγετε. Δωρεάν για αρχή.',
  },
  sv: {
    title: 'Nevarro — Upptäck och läs nyhetsbrev som är värda din tid',
    description:
      'Hitta nyhetsbrev som är värda att läsa, prenumerera med ett klick och läs dem på en lugn plats utanför din huvudinkorg — sorterade efter vad du faktiskt öppnar. Gratis att börja.',
  },
  uk: {
    title: 'Nevarro — Відкривайте і читайте розсилки, які варті вашого часу',
    description:
      'Знаходьте розсилки, які варто читати, підписуйтеся одним кліком і читайте їх у спокійному місці окремо від основної пошти — впорядковані за тим, що ви справді відкриваєте. Безкоштовно на старті.',
  },
  th: {
    title: 'Nevarro — ค้นพบและอ่านจดหมายข่าวที่คุ้มค่าเวลาของคุณ',
    description:
      'ค้นหาจดหมายข่าวที่ควรอ่าน สมัครด้วยคลิกเดียว และอ่านในพื้นที่สงบแยกจากกล่องจดหมายหลัก — จัดเรียงตามสิ่งที่คุณเปิดอ่านจริง เริ่มต้นฟรี',
  },
};

interface InboxRow {
  name: string;
  subject: string;
  time: string;
}

/**
 * Typed so a key removed from one language but left in the other nineteen is a
 * compile error rather than dead copy nobody notices. `useCopy` falls back to
 * English silently, so untyped dictionaries hide their own drift.
 *
 * Plan copy is deliberately absent — it lives in `pricing.copy.ts`, shared with
 * `/pricing`, so the two surfaces cannot quote different prices.
 */
interface LandingCopy {
  hero: { h1: string; sub: string; ctaFree: string; ctaPricing: string };
  inbox: {
    aria: string;
    heading: string;
    meta: string;
    today: string;
    yesterday: string;
    rows: InboxRow[];
    earlier: InboxRow[];
  };
}

/**
 * Exported only so `tests/landing-i18n` can assert the demo inbox invents its
 * publications. The guard has to read this table rather than the rendered page:
 * the landing legitimately shows real publication names elsewhere (the discover
 * mock and the stacks shelf), so a DOM-wide scan would fail on honest copy.
 */
export const COPY: LocalizedCopy<LandingCopy> = {
  en: {
    hero: {
      h1: 'Discover and read newsletters worth your time.',
      sub: "Nevarro helps you find newsletters you'll actually read, keeps them out of your main inbox, and gives you somewhere calm to read them.",
      ctaFree: 'Get Nevarro free',
      ctaPricing: 'See pricing',
    },
    inbox: {
      aria: 'Nevarro reading inbox preview',
      heading: 'Reading',
      meta: '4 editions · 32 min',
      today: 'Today',
      yesterday: 'Yesterday',
      rows: [
        { name: 'Second Order', subject: 'The end of the aggregator era', time: '7 min' },
        { name: 'Switchboard', subject: 'What Meta’s pivot actually means', time: '8 min' },
        { name: 'Hard Currency', subject: 'Everyone is a bank now', time: '12 min' },
      ],
      earlier: [{ name: 'Margin Notes', subject: 'Inside the AI talent war', time: '5 min' }],
    },
  },
  fr: {
    hero: {
      h1: 'Découvrez et lisez les infolettres qui valent votre temps.',
      sub: 'Nevarro vous aide à trouver les infolettres que vous lirez vraiment, les garde hors de votre boîte principale et vous donne un endroit calme pour les lire.',
      ctaFree: 'Obtenir Nevarro gratuitement',
      ctaPricing: 'Voir les tarifs',
    },
    inbox: {
      aria: 'Aperçu de la boîte de lecture Nevarro',
      heading: 'Lecture',
      meta: '4 éditions · 32 min',
      today: 'Aujourd’hui',
      yesterday: 'Hier',
      rows: [
        { name: 'Second Order', subject: 'La fin de l’ère des agrégateurs', time: '7 min' },
        {
          name: 'Switchboard',
          subject: 'Ce que le virage de Meta signifie vraiment',
          time: '8 min',
        },
        { name: 'Hard Currency', subject: 'Tout le monde est une banque', time: '12 min' },
      ],
      earlier: [
        {
          name: 'Margin Notes',
          subject: 'Au cœur de la guerre des talents en IA',
          time: '5 min',
        },
      ],
    },
  },
  es: {
    hero: {
      h1: 'Descubre y lee las newsletters que valen tu tiempo.',
      sub: 'Nevarro te ayuda a encontrar newsletters que de verdad leerás, las mantiene fuera de tu bandeja principal y te da un lugar tranquilo para leerlas.',
      ctaFree: 'Prueba Nevarro gratis',
      ctaPricing: 'Ver precios',
    },
    inbox: {
      aria: 'Vista previa de la bandeja de lectura de Nevarro',
      heading: 'Lectura',
      meta: '4 ediciones · 32 min',
      today: 'Hoy',
      yesterday: 'Ayer',
      rows: [
        { name: 'Second Order', subject: 'El fin de la era de los agregadores', time: '7 min' },
        { name: 'Switchboard', subject: 'Qué significa realmente el giro de Meta', time: '8 min' },
        { name: 'Hard Currency', subject: 'Ahora todos son un banco', time: '12 min' },
      ],
      earlier: [
        {
          name: 'Margin Notes',
          subject: 'Dentro de la guerra por el talento en IA',
          time: '5 min',
        },
      ],
    },
  },
  ja: {
    hero: {
      h1: '時間をかける価値のあるニュースレターを、見つけて読む。',
      sub: 'Nevarro は本当に読みたいニュースレターを見つける手助けをし、メインの受信箱から切り離して、落ち着いて読める場所を用意します。',
      ctaFree: 'Nevarro を無料で使う',
      ctaPricing: '料金を見る',
    },
    inbox: {
      aria: 'Nevarro の読書用受信箱のプレビュー',
      heading: '読む',
      meta: '4 本 · 32 分',
      today: '今日',
      yesterday: '昨日',
      rows: [
        { name: 'Second Order', subject: 'アグリゲーター時代の終わり', time: '7 分' },
        { name: 'Switchboard', subject: 'Meta の方針転換が本当に意味するもの', time: '8 分' },
        { name: 'Hard Currency', subject: '誰もが銀行になる時代', time: '12 分' },
      ],
      earlier: [{ name: 'Margin Notes', subject: 'AI 人材争奪戦の内側', time: '5 分' }],
    },
  },
  ko: {
    hero: {
      h1: '시간을 들일 만한 뉴스레터를 찾아 읽으세요.',
      sub: 'Nevarro는 정말 읽을 만한 뉴스레터를 찾도록 돕고, 기본 받은편지함과 분리하며, 차분하게 읽을 수 있는 공간을 제공합니다.',
      ctaFree: 'Nevarro 무료로 시작',
      ctaPricing: '요금 보기',
    },
    inbox: {
      aria: 'Nevarro 읽기 받은편지함 미리보기',
      heading: '읽기',
      meta: '4개 · 32분',
      today: '오늘',
      yesterday: '어제',
      rows: [
        { name: 'Second Order', subject: '애그리게이터 시대의 끝', time: '7분' },
        { name: 'Switchboard', subject: 'Meta의 전환이 실제로 의미하는 것', time: '8분' },
        { name: 'Hard Currency', subject: '이제 모두가 은행이다', time: '12분' },
      ],
      earlier: [{ name: 'Margin Notes', subject: 'AI 인재 전쟁의 내막', time: '5분' }],
    },
  },
  de: {
    hero: {
      h1: 'Entdecke und lies Newsletter, die deine Zeit wert sind.',
      sub: 'Nevarro hilft dir, Newsletter zu finden, die du wirklich liest, hält sie aus deinem Haupt-Postfach heraus und gibt dir einen ruhigen Ort zum Lesen.',
      ctaFree: 'Nevarro kostenlos holen',
      ctaPricing: 'Preise ansehen',
    },
    inbox: {
      aria: 'Vorschau des Nevarro-Lesepostfachs',
      heading: 'Lesen',
      meta: '4 Ausgaben · 32 Min.',
      today: 'Heute',
      yesterday: 'Gestern',
      rows: [
        { name: 'Second Order', subject: 'Das Ende der Aggregator-Ära', time: '7 Min.' },
        { name: 'Switchboard', subject: 'Was Metas Kurswechsel wirklich bedeutet', time: '8 Min.' },
        { name: 'Hard Currency', subject: 'Jeder ist jetzt eine Bank', time: '12 Min.' },
      ],
      earlier: [{ name: 'Margin Notes', subject: 'Im Innern des KI-Talentkriegs', time: '5 Min.' }],
    },
  },
  pt: {
    hero: {
      h1: 'Descubra e leia newsletters que valem o seu tempo.',
      sub: 'O Nevarro ajuda você a encontrar newsletters que vai realmente ler, mantém elas fora da sua caixa principal e dá um lugar calmo para ler.',
      ctaFree: 'Obter o Nevarro grátis',
      ctaPricing: 'Ver preços',
    },
    inbox: {
      aria: 'Prévia da caixa de leitura do Nevarro',
      heading: 'Leitura',
      meta: '4 edições · 32 min',
      today: 'Hoje',
      yesterday: 'Ontem',
      rows: [
        { name: 'Second Order', subject: 'O fim da era dos agregadores', time: '7 min' },
        {
          name: 'Switchboard',
          subject: 'O que a virada da Meta realmente significa',
          time: '8 min',
        },
        { name: 'Hard Currency', subject: 'Agora todo mundo é um banco', time: '12 min' },
      ],
      earlier: [
        {
          name: 'Margin Notes',
          subject: 'Por dentro da guerra por talentos em IA',
          time: '5 min',
        },
      ],
    },
  },
  it: {
    hero: {
      h1: 'Scopri e leggi newsletter che valgono il tuo tempo.',
      sub: 'Nevarro ti aiuta a trovare newsletter che leggerai davvero, le tiene fuori dalla tua casella principale e ti dà un posto tranquillo per leggerle.',
      ctaFree: 'Ottieni Nevarro gratis',
      ctaPricing: 'Vedi i prezzi',
    },
    inbox: {
      aria: 'Anteprima della casella di lettura di Nevarro',
      heading: 'Lettura',
      meta: '4 edizioni · 32 min',
      today: 'Oggi',
      yesterday: 'Ieri',
      rows: [
        { name: 'Second Order', subject: 'La fine dell’era degli aggregatori', time: '7 min' },
        { name: 'Switchboard', subject: 'Cosa significa davvero la svolta di Meta', time: '8 min' },
        { name: 'Hard Currency', subject: 'Ora sono tutti una banca', time: '12 min' },
      ],
      earlier: [
        { name: 'Margin Notes', subject: 'Dentro la guerra dei talenti nell’IA', time: '5 min' },
      ],
    },
  },
  ru: {
    hero: {
      h1: 'Находите и читайте рассылки, которые стоят вашего времени.',
      sub: 'Nevarro помогает найти рассылки, которые вы действительно будете читать, держит их отдельно от основной почты и даёт спокойное место для чтения.',
      ctaFree: 'Получить Nevarro бесплатно',
      ctaPricing: 'Смотреть цены',
    },
    inbox: {
      aria: 'Предпросмотр читательского ящика Nevarro',
      heading: 'Чтение',
      meta: '4 выпуска · 32 мин',
      today: 'Сегодня',
      yesterday: 'Вчера',
      rows: [
        { name: 'Second Order', subject: 'Конец эпохи агрегаторов', time: '7 мин' },
        { name: 'Switchboard', subject: 'Что на самом деле значит разворот Meta', time: '8 мин' },
        { name: 'Hard Currency', subject: 'Теперь все — банк', time: '12 мин' },
      ],
      earlier: [{ name: 'Margin Notes', subject: 'Внутри войны за таланты в ИИ', time: '5 мин' }],
    },
  },
  zh: {
    hero: {
      h1: '发现并阅读值得你花时间的电子报。',
      sub: 'Nevarro 帮你找到真正会读的电子报，把它们放在主收件箱之外，并给你一个安静的阅读空间。',
      ctaFree: '免费获取 Nevarro',
      ctaPricing: '查看价格',
    },
    inbox: {
      aria: 'Nevarro 阅读收件箱预览',
      heading: '阅读',
      meta: '4 期 · 32 分钟',
      today: '今天',
      yesterday: '昨天',
      rows: [
        { name: 'Second Order', subject: '聚合器时代的终结', time: '7 分钟' },
        { name: 'Switchboard', subject: 'Meta 转向真正意味着什么', time: '8 分钟' },
        { name: 'Hard Currency', subject: '现在人人都是银行', time: '12 分钟' },
      ],
      earlier: [{ name: 'Margin Notes', subject: '深入 AI 人才争夺战', time: '5 分钟' }],
    },
  },
  nl: {
    hero: {
      h1: 'Ontdek en lees nieuwsbrieven die je tijd waard zijn.',
      sub: 'Nevarro helpt je nieuwsbrieven te vinden die je echt leest, houdt ze buiten je hoofdinbox en geeft je een rustige plek om ze te lezen.',
      ctaFree: 'Nevarro gratis halen',
      ctaPricing: 'Prijzen bekijken',
    },
    inbox: {
      aria: 'Voorbeeld van de Nevarro-leesinbox',
      heading: 'Lezen',
      meta: '4 edities · 32 min',
      today: 'Vandaag',
      yesterday: 'Gisteren',
      rows: [
        { name: 'Second Order', subject: 'Het einde van het aggregatortijdperk', time: '7 min' },
        { name: 'Switchboard', subject: 'Wat Meta’s koerswijziging echt betekent', time: '8 min' },
        { name: 'Hard Currency', subject: 'Iedereen is nu een bank', time: '12 min' },
      ],
      earlier: [{ name: 'Margin Notes', subject: 'In de AI-talentenoorlog', time: '5 min' }],
    },
  },
  pl: {
    hero: {
      h1: 'Odkrywaj i czytaj newslettery warte twojego czasu.',
      sub: 'Nevarro pomaga znaleźć newslettery, które naprawdę przeczytasz, trzyma je poza główną skrzynką i daje ci spokojne miejsce do czytania.',
      ctaFree: 'Pobierz Nevarro za darmo',
      ctaPricing: 'Zobacz cennik',
    },
    inbox: {
      aria: 'Podgląd skrzynki czytelniczej Nevarro',
      heading: 'Czytanie',
      meta: '4 wydania · 32 min',
      today: 'Dziś',
      yesterday: 'Wczoraj',
      rows: [
        { name: 'Second Order', subject: 'Koniec ery agregatorów', time: '7 min' },
        { name: 'Switchboard', subject: 'Co naprawdę oznacza zwrot Meta', time: '8 min' },
        { name: 'Hard Currency', subject: 'Teraz każdy jest bankiem', time: '12 min' },
      ],
      earlier: [{ name: 'Margin Notes', subject: 'Wewnątrz wojny o talenty w AI', time: '5 min' }],
    },
  },
  tr: {
    hero: {
      h1: 'Zamanına değer bültenleri keşfet ve oku.',
      sub: 'Nevarro gerçekten okuyacağın bültenleri bulmana yardım eder, onları ana gelen kutunun dışında tutar ve okumak için sakin bir yer verir.',
      ctaFree: 'Nevarro’yu ücretsiz edinin',
      ctaPricing: 'Fiyatları görün',
    },
    inbox: {
      aria: 'Nevarro okuma gelen kutusu önizlemesi',
      heading: 'Okuma',
      meta: '4 sayı · 32 dk',
      today: 'Bugün',
      yesterday: 'Dün',
      rows: [
        { name: 'Second Order', subject: 'Toplayıcı çağının sonu', time: '7 dk' },
        {
          name: 'Switchboard',
          subject: 'Meta’nın dönüşü gerçekte ne anlama geliyor',
          time: '8 dk',
        },
        { name: 'Hard Currency', subject: 'Artık herkes bir banka', time: '12 dk' },
      ],
      earlier: [
        { name: 'Margin Notes', subject: 'Yapay zekâ yetenek savaşının içinde', time: '5 dk' },
      ],
    },
  },
  vi: {
    hero: {
      h1: 'Khám phá và đọc những bản tin xứng đáng với thời gian của bạn.',
      sub: 'Nevarro giúp bạn tìm những bản tin bạn thực sự sẽ đọc, giữ chúng ngoài hộp thư chính và cho bạn một nơi yên tĩnh để đọc.',
      ctaFree: 'Nhận Nevarro miễn phí',
      ctaPricing: 'Xem bảng giá',
    },
    inbox: {
      aria: 'Xem trước hộp thư đọc của Nevarro',
      heading: 'Đọc',
      meta: '4 số · 32 phút',
      today: 'Hôm nay',
      yesterday: 'Hôm qua',
      rows: [
        { name: 'Second Order', subject: 'Hồi kết của kỷ nguyên tổng hợp', time: '7 phút' },
        { name: 'Switchboard', subject: 'Bước ngoặt của Meta thực sự có nghĩa gì', time: '8 phút' },
        { name: 'Hard Currency', subject: 'Giờ ai cũng là ngân hàng', time: '12 phút' },
      ],
      earlier: [
        { name: 'Margin Notes', subject: 'Bên trong cuộc chiến nhân tài AI', time: '5 phút' },
      ],
    },
  },
  id: {
    hero: {
      h1: 'Temukan dan baca buletin yang pantas mendapat waktumu.',
      sub: 'Nevarro membantu kamu menemukan buletin yang benar-benar akan kamu baca, menjaganya di luar kotak masuk utama, dan memberi tempat tenang untuk membacanya.',
      ctaFree: 'Dapatkan Nevarro gratis',
      ctaPricing: 'Lihat harga',
    },
    inbox: {
      aria: 'Pratinjau kotak masuk baca Nevarro',
      heading: 'Bacaan',
      meta: '4 edisi · 32 mnt',
      today: 'Hari ini',
      yesterday: 'Kemarin',
      rows: [
        { name: 'Second Order', subject: 'Akhir era agregator', time: '7 mnt' },
        { name: 'Switchboard', subject: 'Apa arti sebenarnya perubahan arah Meta', time: '8 mnt' },
        { name: 'Hard Currency', subject: 'Kini semua orang adalah bank', time: '12 mnt' },
      ],
      earlier: [{ name: 'Margin Notes', subject: 'Di dalam perang talenta AI', time: '5 mnt' }],
    },
  },
  cs: {
    hero: {
      h1: 'Objevuj a čti newslettery, které stojí za tvůj čas.',
      sub: 'Nevarro ti pomůže najít newslettery, které si opravdu přečteš, drží je mimo tvou hlavní schránku a dává ti klidné místo na čtení.',
      ctaFree: 'Získat Nevarro zdarma',
      ctaPricing: 'Zobrazit ceny',
    },
    inbox: {
      aria: 'Náhled čtecí schránky Nevarro',
      heading: 'Čtení',
      meta: '4 vydání · 32 min',
      today: 'Dnes',
      yesterday: 'Včera',
      rows: [
        { name: 'Second Order', subject: 'Konec éry agregátorů', time: '7 min' },
        { name: 'Switchboard', subject: 'Co doopravdy znamená obrat Meta', time: '8 min' },
        { name: 'Hard Currency', subject: 'Teď je bankou každý', time: '12 min' },
      ],
      earlier: [{ name: 'Margin Notes', subject: 'Uvnitř války o talenty v AI', time: '5 min' }],
    },
  },
  el: {
    hero: {
      h1: 'Ανακάλυψε και διάβασε newsletters που αξίζουν τον χρόνο σου.',
      sub: 'Το Nevarro σε βοηθά να βρεις newsletters που θα διαβάσεις πραγματικά, τα κρατά έξω από τα κύρια εισερχόμενά σου και σου δίνει ένα ήρεμο μέρος για να τα διαβάσεις.',
      ctaFree: 'Αποκτήστε το Nevarro δωρεάν',
      ctaPricing: 'Δείτε τις τιμές',
    },
    inbox: {
      aria: 'Προεπισκόπηση του εισερχομένου ανάγνωσης Nevarro',
      heading: 'Ανάγνωση',
      meta: '4 τεύχη · 32 λεπτά',
      today: 'Σήμερα',
      yesterday: 'Χθες',
      rows: [
        { name: 'Second Order', subject: 'Το τέλος της εποχής των aggregators', time: '7 λεπτά' },
        {
          name: 'Switchboard',
          subject: 'Τι σημαίνει πραγματικά η στροφή της Meta',
          time: '8 λεπτά',
        },
        { name: 'Hard Currency', subject: 'Τώρα όλοι είναι τράπεζα', time: '12 λεπτά' },
      ],
      earlier: [
        { name: 'Margin Notes', subject: 'Μέσα στον πόλεμο ταλέντων της AI', time: '5 λεπτά' },
      ],
    },
  },
  sv: {
    hero: {
      h1: 'Upptäck och läs nyhetsbrev som är värda din tid.',
      sub: 'Nevarro hjälper dig hitta nyhetsbrev du faktiskt läser, håller dem utanför din huvudinkorg och ger dig en lugn plats att läsa dem på.',
      ctaFree: 'Skaffa Nevarro gratis',
      ctaPricing: 'Se priser',
    },
    inbox: {
      aria: 'Förhandsvisning av Nevarros läsinkorg',
      heading: 'Läsning',
      meta: '4 utgåvor · 32 min',
      today: 'I dag',
      yesterday: 'I går',
      rows: [
        { name: 'Second Order', subject: 'Slutet på aggregatorernas era', time: '7 min' },
        { name: 'Switchboard', subject: 'Vad Metas kursändring egentligen betyder', time: '8 min' },
        { name: 'Hard Currency', subject: 'Alla är en bank nu', time: '12 min' },
      ],
      earlier: [
        { name: 'Margin Notes', subject: 'Inifrån kriget om AI-talangerna', time: '5 min' },
      ],
    },
  },
  uk: {
    hero: {
      h1: 'Відкривайте і читайте розсилки, які варті вашого часу.',
      sub: 'Nevarro допомагає знайти розсилки, які ви справді читатимете, тримає їх окремо від основної пошти й дає спокійне місце для читання.',
      ctaFree: 'Отримати Nevarro безкоштовно',
      ctaPricing: 'Переглянути ціни',
    },
    inbox: {
      aria: 'Попередній перегляд читацької скриньки Nevarro',
      heading: 'Читання',
      meta: '4 випуски · 32 хв',
      today: 'Сьогодні',
      yesterday: 'Учора',
      rows: [
        { name: 'Second Order', subject: 'Кінець епохи агрегаторів', time: '7 хв' },
        { name: 'Switchboard', subject: 'Що насправді означає розворот Meta', time: '8 хв' },
        { name: 'Hard Currency', subject: 'Тепер кожен — банк', time: '12 хв' },
      ],
      earlier: [{ name: 'Margin Notes', subject: 'Усередині війни за таланти в ШІ', time: '5 хв' }],
    },
  },
  th: {
    hero: {
      h1: 'ค้นพบและอ่านจดหมายข่าวที่คุ้มค่าเวลาของคุณ',
      sub: 'Nevarro ช่วยคุณค้นหาจดหมายข่าวที่คุณจะได้อ่านจริง แยกออกจากกล่องจดหมายหลัก และให้พื้นที่สงบสำหรับการอ่าน',
      ctaFree: 'รับ Nevarro ฟรี',
      ctaPricing: 'ดูราคา',
    },
    inbox: {
      aria: 'ตัวอย่างกล่องอ่านของ Nevarro',
      heading: 'การอ่าน',
      meta: '4 ฉบับ · 32 นาที',
      today: 'วันนี้',
      yesterday: 'เมื่อวาน',
      rows: [
        { name: 'Second Order', subject: 'จุดจบของยุคผู้รวบรวมเนื้อหา', time: '7 นาที' },
        {
          name: 'Switchboard',
          subject: 'การเปลี่ยนทิศของ Meta หมายความว่าอย่างไรจริง ๆ',
          time: '8 นาที',
        },
        { name: 'Hard Currency', subject: 'ตอนนี้ทุกคนคือธนาคาร', time: '12 นาที' },
      ],
      earlier: [
        { name: 'Margin Notes', subject: 'เจาะลึกสงครามแย่งชิงบุคลากร AI', time: '5 นาที' },
      ],
    },
  },
};

/**
 * Long-form sales landing: hero → live search demo → the problem in real
 * (cited) numbers → how it works → features → stacks → discovery as the reason
 * to stay → Nevarro vs. the status quo → who it's for → trust & privacy →
 * pricing → FAQ → closing CTA → sources.
 *
 * The page leads with discovery and reading — finding newsletters worth your
 * time, then somewhere calm to read them. Spend is a real product pillar (see
 * CLAUDE.md) but it is no longer the pitch, so it sits below the feature
 * showcase as a reason to stay rather than a reason to sign up. **CLAUDE.md and
 * this page now differ deliberately**: the app still does cost intelligence,
 * the marketing no longer sells it.
 *
 * That demotion leaves `HowItWorks` → `FeatureShowcase` → `StacksSection` as a
 * three-section run of `n-100`, so the white/tinted alternation is no longer
 * strict — worth fixing if another tinted section lands near the top.
 *
 * Stats are real and cited; the value-add sections (see `value.tsx`) are
 * grounded in the real product — no invented testimonials or user counts
 * (pre-launch).
 */
export function LandingPage() {
  usePageMeta(META, '/');
  return (
    <PublicChrome transparentHeader>
      <Hero />
      <SocialProofBar />
      <TrySearch />
      <ProblemSection />
      <HowItWorks />
      <FeatureShowcase />
      <StacksSection />
      <DiscoverSection />
      <ComparisonSection />
      <WhoItsFor />
      <TrustPrivacy />
      <PricingTeaser />
      <Faq />
      <FinalCta />
      <Sources />
    </PublicChrome>
  );
}

function Hero() {
  const t = useCopy(COPY).hero;
  const beta = useCopy(BETA_COPY);
  const openSource = useCopy(OPEN_SOURCE_COPY);
  return (
    <section aria-labelledby="hero-heading" className="relative isolate overflow-hidden">
      {/* Ambient brand vibrancy — soft accent + success glows, CSS-only (no
          image fetch, so Lighthouse never stalls). Sits behind everything and
          is far too faint to affect text contrast. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <div
          className="absolute left-1/2 top-[-12%] h-[460px] w-[820px] -translate-x-1/2 rounded-full opacity-[0.16] blur-3xl"
          style={{
            background: 'radial-gradient(50% 50% at 50% 50%, var(--accent), transparent 70%)',
          }}
        />
        <div
          className="absolute left-[62%] top-[4%] h-[340px] w-[520px] -translate-x-1/2 rounded-full opacity-[0.12] blur-3xl"
          style={{
            background: 'radial-gradient(50% 50% at 50% 50%, var(--success), transparent 70%)',
          }}
        />
      </div>

      <div className="mx-auto flex max-w-5xl flex-col items-center gap-12 px-6 pb-20 pt-20 sm:pt-28">
        <div className="max-w-3xl text-center">
          {/* Same eyebrow recipe the search demo already uses, so the beta
              label reads as part of the page rather than a bolted-on notice. */}
          {BETA ? (
            <p className="mb-4 text-xs font-semibold uppercase tracking-widest text-[color:var(--accent)]">
              {beta.eyebrow}
            </p>
          ) : null}
          <h1
            id="hero-heading"
            className="text-balance text-5xl font-semibold leading-[1.05] tracking-tight text-[color:var(--n-900)] sm:text-6xl lg:text-7xl"
          >
            {t.h1}
          </h1>
          <p className="mx-auto mt-6 max-w-xl text-balance text-lg text-[color:var(--text-muted)] sm:text-xl">
            {t.sub}
          </p>
          {PAYWALL ? null : (
            <p className="mt-3 text-sm font-medium text-[color:var(--n-700)]">
              {openSource.heroNote}
            </p>
          )}
          <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/signup"
              className="rounded-full bg-[color:var(--accent)] px-7 py-3 text-base font-medium text-[color:var(--n-50)] shadow-sm transition-opacity hover:opacity-95"
            >
              {t.ctaFree}
            </Link>
            {PAYWALL ? (
              <Link
                to="/pricing"
                className="rounded-full border border-[color:var(--n-300)] px-7 py-3 text-base font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
              >
                {t.ctaPricing}
              </Link>
            ) : null}
          </div>

          <FazierBadge />
        </div>

        <InboxScreenshot />
      </div>
    </section>
  );
}

/**
 * Fazier launch badge — the reciprocal backlink for the directory listing.
 *
 * Fazier serves two variants of the same 103×44 SVG: `theme=light` is blue art
 * for a light page, `theme=dark` is white art for a dark one. Dark mode here is
 * a `.dark` class the reader can pin independently of their OS (see
 * `lib/theme.ts`), so a CSS `prefers-color-scheme` swap would show the wrong
 * variant to anyone who overrode it — resolve the theme in JS instead.
 * `width`/`height` are both set (120 × 51 keeps the 103:44 ratio) so the badge
 * reserves its box before the cross-origin fetch lands and the hero never shifts.
 */
function FazierBadge() {
  const theme = useSyncExternalStore<ResolvedTheme>(
    subscribeTheme,
    () => resolveTheme(),
    () => 'light',
  );
  return (
    <a
      href="https://fazier.com"
      target="_blank"
      rel="noopener noreferrer"
      className="mt-8 inline-block"
    >
      <img
        src={`https://fazier.com/api/v1//public/badges/launch_badges.svg?badge_type=launched&theme=${theme}`}
        width={120}
        height={51}
        decoding="async"
        alt="Launched on Fazier"
      />
    </a>
  );
}

/**
 * Mock of the reading inbox. We lead with the inbox — the thing Nevarro
 * actually is — rather than the spend dashboard. Keeping the graphic as real
 * markup (vs. a screenshot file) means Lighthouse never stalls on a hero image
 * fetch and the brand palette adapts to dark mode automatically.
 *
 * Unread rows carry the same 3px accent left-edge bar the real inbox uses, so
 * the mock reads as the product rather than as marketing art.
 */
function InboxScreenshot() {
  const t = useCopy(COPY).inbox;
  return (
    <div
      role="img"
      aria-label={t.aria}
      className="w-full max-w-3xl rounded-3xl border border-[color:var(--material-border)] bg-[color:var(--n-50)] p-6 shadow-xl sm:p-7"
    >
      <div className="flex items-baseline justify-between gap-6">
        <div className="text-lg font-semibold tracking-tight text-[color:var(--n-900)]">
          {t.heading}
        </div>
        <Numeric variant="tnum" className="text-xs text-[color:var(--text-muted)]">
          {t.meta}
        </Numeric>
      </div>

      <InboxGroup label={t.today} rows={t.rows} unread={[0, 2]} />
      <InboxGroup label={t.yesterday} rows={t.earlier} unread={[]} />
    </div>
  );
}

/** One time-grouped run of inbox rows inside the hero mock. */
function InboxGroup({
  label,
  rows,
  unread,
}: {
  label: string;
  rows: ReadonlyArray<{ name: string; subject: string; time: string }>;
  unread: readonly number[];
}) {
  return (
    <div className="mt-6">
      <div className="text-[10px] font-medium uppercase tracking-wide text-[color:var(--text-muted)]">
        {label}
      </div>
      <ul className="mt-2 flex flex-col gap-1.5">
        {rows.map((row, i) => (
          <li
            key={row.name}
            className="flex items-center gap-3 rounded-lg bg-[color:var(--n-100)] py-2.5 pl-2 pr-3"
          >
            <span
              aria-hidden
              className={`h-9 w-[3px] shrink-0 rounded-full ${
                unread.includes(i) ? 'bg-[color:var(--accent)]' : 'bg-transparent'
              }`}
            />
            <NewsletterLogo domain="" name={row.name} size={28} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-[color:var(--n-900)]">
                {row.name}
              </div>
              <div className="truncate text-sm text-[color:var(--text-muted)]">{row.subject}</div>
            </div>
            <Numeric variant="tnum" className="shrink-0 text-xs text-[color:var(--text-muted)]">
              {row.time}
            </Numeric>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The plan blocks.
 *
 * This used to be two sentences and two links — no cards, no prices — so the
 * landing page sold the product without ever showing what it costs. It now
 * renders the same `PlanCards` as `/pricing`, which is also what stops the two
 * surfaces drifting apart on price or plan name.
 *
 * Deliberately *not* on a tinted band. `Faq` immediately below is already
 * `n-100`, so tinting here would create a second consecutive tinted run and
 * make the alternation problem noted above worse. What carries the emphasis is
 * the price at `text-4xl`, the accent border and drop shadow on the Pro card,
 * and the section's own vertical rhythm — elevation on white reads louder than
 * a fifth grey band on a page that already has four.
 */
function PricingTeaser() {
  const t = useCopy(PRICING_COPY);
  const openSource = useCopy(OPEN_SOURCE_COPY);
  // Reuses the hero's CTA label rather than inventing a second one — one fewer
  // string to translate 20 times, and the two buttons should read the same.
  const heroCta = useCopy(COPY).hero.ctaFree;
  const [cadence, setCadence] = useState<Cadence>('annual');

  // Without a paywall the money question is answered with "it's free, and it's
  // open source", so the plan cards and the cadence toggle come out and a band
  // takes their place. It stays a `<section>` with an `h2` in the same slot,
  // which keeps both the heading order and the features-before-cost ordering
  // the landing test pins.
  if (!PAYWALL) {
    return (
      <section
        aria-labelledby="pricing-teaser-heading"
        className="mx-auto max-w-5xl px-6 py-20 sm:py-24"
      >
        <div className="mx-auto max-w-2xl text-center">
          <h2
            id="pricing-teaser-heading"
            className="text-balance text-3xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-4xl"
          >
            {openSource.bandH2}
          </h2>
          <p className="mt-4 text-balance text-base text-[color:var(--text-muted)] sm:text-lg">
            {openSource.bandBody}
          </p>
          <p className="mt-8 flex flex-wrap items-center justify-center gap-3">
            <Link
              to="/signup"
              className="inline-block rounded-full bg-[color:var(--accent)] px-7 py-3 text-base font-medium text-[color:var(--n-50)] shadow-sm transition-opacity hover:opacity-95"
            >
              {heroCta}
            </Link>
            <a
              href={SOURCE_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="landing-source-link"
              className="inline-block rounded-full border border-[color:var(--n-300)] px-7 py-3 text-base font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
            >
              {openSource.sourceCta}
            </a>
          </p>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="pricing-teaser-heading"
      className="mx-auto max-w-5xl px-6 py-20 sm:py-24"
    >
      <div className="mx-auto max-w-2xl text-center">
        <h2
          id="pricing-teaser-heading"
          className="text-balance text-3xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-4xl"
        >
          {t.teaserH2}
        </h2>
        <p className="mt-4 text-balance text-base text-[color:var(--text-muted)] sm:text-lg">
          {t.teaserSub}
        </p>
        <div className="mt-6">
          <CadenceToggle cadence={cadence} onChange={setCadence} t={t} />
        </div>
      </div>
      {/* h3: these sit under this section's h2, so h2 here would break heading order. */}
      <div className="mt-10">
        <PlanCards cadence={cadence} t={t} headingLevel={3} />
      </div>
      <p className="mt-8 text-center text-sm">
        <Link to="/pricing" className="font-medium text-[color:var(--accent)] hover:underline">
          {t.compareLink} →
        </Link>
      </p>
    </section>
  );
}
