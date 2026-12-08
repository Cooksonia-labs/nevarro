/**
 * Copy for the landing sections (`sections.tsx`), in every supported language.
 * Statistics stay identical across languages — only the prose translates, and
 * only French uses the spaced-percent convention (« 90 % »). Source labels keep
 * their English titles everywhere (they cite English-language publications).
 * French follows Canadian conventions (infolettre, courriel).
 *
 * The sections argue for the focused inbox, not for saving money: `problem`
 * is about newsletters drowning in a work inbox, and `cost` is a supporting
 * perk further down the page. Every figure here is cited in `SOURCES`
 * (`sections.tsx`) — don't add a statistic without one.
 *
 * **Platform names are the vendors' current ones.** ConvertKit renamed itself
 * to Kit in 2024, so that is what the "works with" strip and the "Which
 * newsletters work?" answer say. Don't change it back.
 *
 * This is display copy only, and the rename stops here on purpose. The string
 * `convertkit` is still correct — and load-bearing — everywhere it is an
 * identifier rather than a label: the `SourcePlatform` enum in
 * `apps/api/src/schemas/sources.ts` (it matches rows already in the database),
 * the ESP domain lists in `services/email/newsletter-detector.js` and
 * `content-sanitizer.js`, the crawl matchers in
 * `services/search/app/crawl/providers.py`, and the seed/backfill JSON.
 * `convertkit.com` still resolves, so those are untouched by the rebrand;
 * renaming them would break newsletter classification, not update a label.
 */

import type { LocalizedCopy } from '../../lib/i18n/language';

interface SectionsCopy {
  social: { works: string; platforms: string[] };
  problem: {
    h2: string;
    lead: {
      a: string;
      amount: string;
      b: string;
      guess: string;
      guessAmount: string;
      tail: string;
    };
    stats: Array<{ value: string; label: string }>;
    substack: { pre: string; subs: string; mid: string; earn: string; post: string; tail: string };
  };
  how: { h2: string; steps: Array<{ title: string; body: string }> };
  discover: { h2: string; sub: string; points: Array<{ title: string; body: string }> };
  faq: { h2: string; items: Array<{ q: string; a: string }> };
  cta: { h2: string; sub: string; button: string; quizPre: string; quizLink: string };
  sources: { view: string };
}

export const SECTIONS_COPY: LocalizedCopy<SectionsCopy> = {
  en: {
    social: {
      works: 'Works with',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'your favorite newsletters'],
    },
    problem: {
      h2: 'Your newsletters are buried in an inbox built for work.',
      lead: {
        a: 'The average business professional sends and receives ',
        amount: '126 emails a day',
        b: '',
        guess:
          '. Newsletters land in that same pile, and almost everyone has some — at least one subscription for ',
        guessAmount: '90% of Americans',
        tail: ' So the writing you actually chose to read ends up competing with invoices, threads and calendar spam, and usually loses.',
      },
      stats: [
        {
          value: '126',
          label:
            'emails the average business professional sends and receives every day — the pile your newsletters land in',
        },
        { value: '90%', label: 'of Americans are subscribed to at least one newsletter' },
        {
          value: '74%',
          label:
            'of readers with a dedicated newsletter inbox call newsletters a good way to hear from a publisher — against 46% of those reading in their main inbox',
        },
      ],
      substack: {
        pre: 'And the category keeps growing. Substack alone hit ',
        subs: '8.4 million paid subscriptions',
        mid: ' in Q1 2026 — up 68% in a single year — with writers earning ',
        earn: '$510 million',
        post: ' annually.',
        tail: ' That much good writing is more than anyone stumbles across by accident, or digs out of page four of a work inbox.',
      },
    },
    how: {
      h2: 'How Nevarro works',
      steps: [
        {
          title: 'Subscribe in-app',
          body: 'Add a newsletter in seconds by searching and subscribing right inside Nevarro. Every issue lands in your reading inbox automatically — no rules, no filters.',
        },
        {
          title: 'Read without the noise',
          body: 'A focused inbox, a clean reader, and a daily digest. Newsletters live separately from your work email — sorted by what you actually open, not arrival time.',
        },
        {
          title: 'Keep it that way',
          body: 'A daily digest, one-tap unsubscribe, and a running view of what your subscriptions cost — so the inbox stays yours instead of quietly filling back up.',
        },
      ],
    },
    discover: {
      h2: "And you'll keep finding writing you'd never have found alone.",
      sub: 'Nevarro searches a curated catalog of newsletters instead of the open web, ranks them by what readers actually open, and keeps pointing you at the ones you are missing.',
      points: [
        {
          title: 'A catalog, not a search engine',
          body: 'Hundreds of curated newsletters with real readership behind them, so the first result is something worth your time rather than whatever ranked best for the query.',
        },
        {
          title: 'Ranked by what people actually read',
          body: 'Relevance and readership, not SEO. Subscribe from the result and the next edition lands in your reading inbox on its own.',
        },
        {
          title: 'Pointed past what you already know',
          body: 'Add a newsletter and Nevarro suggests more on the same subject you do not follow yet, so your reading widens instead of circling the three names you started with.',
        },
      ],
    },
    faq: {
      h2: 'Questions, answered',
      items: [
        {
          q: 'Does Nevarro read my email?',
          a: 'No. Nevarro only ever sees the newsletters you subscribe to through us — never your personal or work inbox. Your main inbox stays completely private.',
        },
        {
          q: 'Is this just a folder or a filter?',
          a: 'No. A filter still leaves newsletters in your mail app, competing with work. Nevarro is a separate reading app: you subscribe in-app, issues are delivered to Nevarro rather than sorted after the fact, and the inbox is ordered by what you actually open — with a reader, a digest and per-newsletter stats a folder can’t give you.',
        },
        {
          q: 'Will I miss issues?',
          a: 'No. Everything still arrives — it just lands in a focused reading space instead of competing with your work email. You can also get a daily digest so nothing slips through.',
        },
        {
          q: 'Which newsletters work?',
          a: 'Every newsletter that delivers by email — Substack, beehiiv, Ghost, Kit, and ordinary email lists. Search and subscribe in-app and issues arrive on their own. If it delivers by email, Nevarro can track it.',
        },
        {
          q: 'What does it cost?',
          a: 'Free to start — one inbox, the focused reading view and a spend overview, with no time limit. Pro is $19/month (or $16/month billed yearly) for the full toolkit: cost-per-read graphs, the cancel-candidate engine, the reading heatmap and CSV export. 14-day free trial, no credit card required.',
        },
        {
          q: 'Can I cancel anytime?',
          a: 'Yes. No contracts, no lock-in. Cancel from settings in seconds and export your data whenever you like.',
        },
      ],
    },
    cta: {
      h2: 'Give your newsletters a home of their own.',
      sub: 'One calm inbox, a reader built for long-form, and everything you subscribe to in one place. Free to start, set up in under a minute.',
      button: 'Get Nevarro free',
      quizPre: 'Not sure yet? ',
      quizLink: 'Take the 60-second quiz →',
    },
    sources: { view: 'View source' },
  },
  fr: {
    social: {
      works: 'Compatible avec',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'vos infolettres préférées'],
    },
    problem: {
      h2: 'Vos infolettres sont enterrées dans une boîte conçue pour le travail.',
      lead: {
        a: 'Un professionnel moyen envoie et reçoit ',
        amount: '126 courriels par jour',
        b: '',
        guess:
          '. Les infolettres atterrissent dans la même pile, et presque tout le monde en reçoit — au moins un abonnement pour ',
        guessAmount: '90 % des Américains',
        tail: ' Le texte que vous avez choisi de lire se retrouve donc en concurrence avec les factures, les fils de discussion et les invitations de calendrier — et il perd presque toujours.',
      },
      stats: [
        {
          value: '126',
          label:
            'courriels qu’un professionnel moyen envoie et reçoit chaque jour — la pile dans laquelle vos infolettres atterrissent',
        },
        { value: '90 %', label: 'des Américains sont abonnés à au moins une infolettre' },
        {
          value: '74 %',
          label:
            'des lecteurs ayant une boîte dédiée aux infolettres les jugent un bon moyen d’entendre un éditeur — contre 46 % de ceux qui les lisent dans leur boîte principale',
        },
      ],
      substack: {
        pre: 'Et la catégorie ne cesse de croître. Substack à lui seul a atteint ',
        subs: '8,4 millions d’abonnements payants',
        mid: ' au T1 2026 — une hausse de 68 % en un an — et ses auteurs touchent ',
        earn: '510 millions $',
        post: ' par année.',
        tail: ' Autant de bons textes, c’est plus que ce qu’on croise par hasard ou qu’on déterre à la page quatre d’une boîte professionnelle.',
      },
    },
    how: {
      h2: 'Comment Nevarro fonctionne',
      steps: [
        {
          title: 'Abonnez-vous dans l’appli',
          body: 'Ajoutez une infolettre en quelques secondes en cherchant et en vous abonnant directement dans Nevarro. Chaque numéro arrive automatiquement dans votre boîte de lecture — sans règles, sans filtres.',
        },
        {
          title: 'Lisez sans le bruit',
          body: 'Une boîte de réception dédiée, un lecteur épuré et un résumé quotidien. Vos infolettres vivent à part de votre courriel de travail — triées selon ce que vous ouvrez vraiment, pas selon l’heure d’arrivée.',
        },
        {
          title: 'Et ça reste ainsi',
          body: 'Un résumé quotidien, un désabonnement en un geste et une vue continue de ce que coûtent vos abonnements — pour que la boîte reste la vôtre au lieu de se remplir à nouveau.',
        },
      ],
    },
    discover: {
      h2: 'Et vous continuerez à trouver des textes que vous n’auriez jamais croisés seul.',
      sub: 'Nevarro cherche dans un catalogue d’infolettres sélectionnées plutôt que sur le web ouvert, les classe selon ce que les lecteurs ouvrent vraiment et continue de vous signaler celles qui vous manquent.',
      points: [
        {
          title: 'Un catalogue, pas un moteur de recherche',
          body: 'Des centaines d’infolettres sélectionnées avec un vrai lectorat derrière elles : le premier résultat vaut votre temps, au lieu d’être simplement le mieux classé pour la requête.',
        },
        {
          title: 'Classées selon ce que les gens lisent vraiment',
          body: 'La pertinence et le lectorat, pas le référencement. Abonnez-vous en un clic et le prochain numéro arrive tout seul dans votre boîte de lecture.',
        },
        {
          title: 'Au-delà de ce que vous connaissez déjà',
          body: 'Ajoutez une infolettre et Nevarro vous en propose d’autres sur le même sujet que vous ne suivez pas encore : votre lecture s’élargit au lieu de tourner autour des trois mêmes noms.',
        },
      ],
    },
    faq: {
      h2: 'Vos questions, nos réponses',
      items: [
        {
          q: 'Nevarro lit-il mes courriels?',
          a: 'Non. Nevarro ne voit que les infolettres auxquelles vous vous abonnez via Nevarro — jamais votre boîte personnelle ou professionnelle. Votre courriel principal reste entièrement privé.',
        },
        {
          q: 'Est-ce simplement un dossier ou un filtre ?',
          a: 'Non. Un filtre laisse les infolettres dans votre application de courriel, en concurrence avec le travail. Nevarro est une application de lecture distincte : vous vous abonnez dans l’app, les numéros sont livrés à Nevarro plutôt que triés après coup, et la boîte est classée selon ce que vous ouvrez vraiment — avec un lecteur, un résumé et des statistiques par infolettre qu’un dossier ne peut pas offrir.',
        },
        {
          q: 'Vais-je manquer des numéros?',
          a: 'Non. Tout continue d’arriver — simplement dans un espace de lecture dédié plutôt qu’en concurrence avec votre courriel de travail. Vous pouvez aussi recevoir un résumé quotidien pour que rien ne vous échappe.',
        },
        {
          q: 'Quelles infolettres fonctionnent?',
          a: 'Toutes celles qui sont livrées par courriel — Substack, beehiiv, Ghost, Kit et les listes de diffusion ordinaires. Cherchez et abonnez-vous dans l’appli : les numéros arrivent d’eux-mêmes. Si ça arrive par courriel, Nevarro peut le suivre.',
        },
        {
          q: 'Combien ça coûte?',
          a: 'Gratuit pour commencer — une boîte, la vue de lecture concentrée et un aperçu des dépenses, sans limite de temps. Pro est à 19 $/mois (ou 16 $/mois facturé annuellement) pour tous les outils : graphiques de coût par lecture, moteur de candidates à l’annulation, carte de chaleur de lecture et exportation CSV. Essai gratuit de 14 jours, sans carte de crédit.',
        },
        {
          q: 'Puis-je annuler en tout temps?',
          a: 'Oui. Pas de contrat, pas d’engagement. Annulez depuis les réglages en quelques secondes et exportez vos données quand vous voulez.',
        },
      ],
    },
    cta: {
      h2: 'Donnez à vos infolettres un espace bien à elles.',
      sub: 'Une boîte calme, un lecteur conçu pour les longs formats et tous vos abonnements au même endroit. Gratuit pour commencer, configuré en moins d’une minute.',
      button: 'Obtenir Nevarro gratuitement',
      quizPre: 'Pas encore convaincu? ',
      quizLink: 'Répondez au quiz de 60 secondes →',
    },
    sources: { view: 'Voir la source' },
  },
  es: {
    social: {
      works: 'Compatible con',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'tus newsletters favoritas'],
    },
    problem: {
      h2: 'Tus newsletters están enterradas en una bandeja hecha para el trabajo.',
      lead: {
        a: 'Un profesional medio envía y recibe ',
        amount: '126 correos al día',
        b: '',
        guess:
          '. Las newsletters caen en ese mismo montón, y casi todo el mundo recibe alguna — al menos una suscripción para el ',
        guessAmount: '90% de los estadounidenses',
        tail: ' Así que el texto que sí elegiste leer acaba compitiendo con facturas, hilos y avisos de calendario, y casi siempre pierde.',
      },
      stats: [
        {
          value: '126',
          label:
            'correos que un profesional medio envía y recibe cada día — el montón donde caen tus newsletters',
        },
        { value: '90%', label: 'de los estadounidenses está suscrito al menos a una newsletter' },
        {
          value: '74%',
          label:
            'de los lectores con una bandeja dedicada considera las newsletters una buena forma de saber de un editor — frente al 46 % de quienes las leen en su bandeja principal',
        },
      ],
      substack: {
        pre: 'Y la categoría no deja de crecer. Solo Substack alcanzó ',
        subs: '8,4 millones de suscripciones de pago',
        mid: ' en el primer trimestre de 2026 — un 68% más en un solo año — con autores que ganan ',
        earn: '$510 millones',
        post: ' al año.',
        tail: ' Tanta escritura buena es más de lo que alguien encuentra por casualidad o desentierra de la página cuatro de un correo de trabajo.',
      },
    },
    how: {
      h2: 'Cómo funciona Nevarro',
      steps: [
        {
          title: 'Suscríbete en la app',
          body: 'Añade una newsletter en segundos buscándote y suscribiéndote dentro de Nevarro. Cada número llega a tu bandeja de lectura automáticamente — sin reglas ni filtros.',
        },
        {
          title: 'Lee sin ruido',
          body: 'Una bandeja enfocada, un lector limpio y un resumen diario. Las newsletters viven aparte de tu correo de trabajo — ordenadas por lo que realmente abres, no por la hora de llegada.',
        },
        {
          title: 'Y que siga así',
          body: 'Un resumen diario, cancelar la suscripción en un toque y una vista continua de lo que cuestan tus suscripciones — para que la bandeja siga siendo tuya en lugar de volver a llenarse.',
        },
      ],
    },
    discover: {
      h2: 'Y seguirás encontrando textos que nunca habrías encontrado solo.',
      sub: 'Nevarro busca en un catálogo curado de newsletters en lugar de la web abierta, las ordena por lo que los lectores realmente abren y sigue señalándote las que te faltan.',
      points: [
        {
          title: 'Un catálogo, no un buscador',
          body: 'Cientos de newsletters curadas con lectores reales detrás, así el primer resultado vale tu tiempo en vez de ser solo lo mejor posicionado para la búsqueda.',
        },
        {
          title: 'Ordenadas por lo que la gente de verdad lee',
          body: 'Relevancia y lectores, no SEO. Suscríbete en un clic y el siguiente número llega solo a tu bandeja de lectura.',
        },
        {
          title: 'Más allá de lo que ya conoces',
          body: 'Añade una newsletter y Nevarro te sugiere más del mismo tema que aún no sigues, para que tu lectura se amplíe en vez de girar sobre los tres nombres de siempre.',
        },
      ],
    },
    faq: {
      h2: 'Preguntas, respondidas',
      items: [
        {
          q: '¿Nevarro lee mi correo?',
          a: 'No. Nevarro solo ve las newsletters a las que te suscribes a través de nosotros — nunca tu correo personal o de trabajo. Tu bandeja principal permanece totalmente privada.',
        },
        {
          q: '¿Esto es solo una carpeta o un filtro?',
          a: 'No. Un filtro deja las newsletters dentro de tu aplicación de correo, compitiendo con el trabajo. Nevarro es una app de lectura aparte: te suscribes dentro de la app, las ediciones se entregan a Nevarro en lugar de ordenarse después, y la bandeja se ordena por lo que realmente abres — con un lector, un resumen y estadísticas por newsletter que una carpeta no puede darte.',
        },
        {
          q: '¿Me perderé números?',
          a: 'No. Todo sigue llegando — solo que a un espacio de lectura enfocado en vez de competir con tu correo de trabajo. También puedes recibir un resumen diario para que nada se te escape.',
        },
        {
          q: '¿Qué newsletters funcionan?',
          a: 'Todas las que llegan por correo — Substack, beehiiv, Ghost, Kit y listas de correo comunes. Busca y suscríbete en la app y los números llegan solos. Si se entrega por correo, Nevarro puede seguirlo.',
        },
        {
          q: '¿Cuánto cuesta?',
          a: 'Gratis para empezar — una bandeja, la vista de lectura enfocada y un resumen de gastos, sin límite de tiempo. Pro cuesta $19/mes (o $16/mes con facturación anual) e incluye todas las herramientas: gráficas de costo por lectura, el motor de candidatas a cancelar, el mapa de calor de lectura y la exportación a CSV. Prueba gratuita de 14 días, sin tarjeta de crédito.',
        },
        {
          q: '¿Puedo cancelar cuando quiera?',
          a: 'Sí. Sin contratos ni permanencia. Cancela desde los ajustes en segundos y exporta tus datos cuando quieras.',
        },
      ],
    },
    cta: {
      h2: 'Dale a tus newsletters un lugar propio.',
      sub: 'Una bandeja tranquila, un lector pensado para textos largos y todo lo que sigues en un mismo sitio. Gratis para empezar, listo en menos de un minuto.',
      button: 'Prueba Nevarro gratis',
      quizPre: '¿Aún no lo tienes claro? ',
      quizLink: 'Haz el test de 60 segundos →',
    },
    sources: { view: 'Ver fuente' },
  },
  ja: {
    social: {
      works: '対応サービス',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'お気に入りのニュースレター'],
    },
    problem: {
      h2: 'ニュースレターは、仕事用の受信箱に埋もれています。',
      lead: {
        a: 'ビジネスパーソンは平均して1日に ',
        amount: '126 通のメール',
        b: 'を送受信しています',
        guess:
          '。ニュースレターも同じ山に届きます。しかも、ほとんどの人が購読しています — 少なくとも1誌を購読しているのは ',
        guessAmount: 'アメリカ人の 90%',
        tail: ' 自分で選んで読むはずの文章が、請求書やスレッドや予定の通知と競い合い、たいてい負けてしまうのです。',
      },
      stats: [
        {
          value: '126',
          label:
            'ビジネスパーソンが平均して毎日送受信するメールの数 — ニュースレターが届くのも、この山の中です',
        },
        { value: '90%', label: 'のアメリカ人が少なくとも1誌のニュースレターを購読しています' },
        {
          value: '74%',
          label:
            'の読者が、専用の受信箱があればニュースレターは発行者からの良い連絡手段だと答えました — メインの受信箱で読む人では 46% にとどまります',
        },
      ],
      substack: {
        pre: 'しかもこの分野は伸び続けています。Substack だけでも ',
        subs: '840万件の有料購読',
        mid: ' に達しました（2026年第1四半期、1年で68%増）。書き手の収益は年間 ',
        earn: '5億1,000万ドル',
        post: ' にのぼります。',
        tail: 'これだけの良質な書き手は、偶然に出会える数でも、仕事のメールの4ページ目から掘り出せる数でもありません。',
      },
    },
    how: {
      h2: 'Nevarro の仕組み',
      steps: [
        {
          title: 'アプリ内で購読',
          body: 'Nevarro 内で検索して購読するだけで、数秒でニュースレターを追加。すべての号が自動であなたの読書用受信箱に届きます — ルールもフィルターも不要。',
        },
        {
          title: 'ノイズなしで読む',
          body: '集中できる受信箱、すっきりしたリーダー、毎日のダイジェスト。ニュースレターは仕事用メールとは別に、届いた順ではなく実際に開くものの順で並びます。',
        },
        {
          title: 'その状態を保つ',
          body: '毎日のダイジェスト、ワンタップの購読解除、そして購読料の推移。受信箱がまた静かに埋まっていくことなく、自分のものであり続けます。',
        },
      ],
    },
    discover: {
      h2: 'ひとりでは出会えなかった書き手に、これからも出会えます。',
      sub: 'Nevarro は開かれたウェブではなく厳選されたニュースレターのカタログを検索し、読者が実際に開いているかどうかで並べ、まだ読んでいないものを知らせ続けます。',
      points: [
        {
          title: '検索エンジンではなく、カタログ',
          body: '実際の読者数に裏打ちされた数百の厳選ニュースレター。検索語に最適化されたものではなく、時間をかける価値のあるものが最初に出てきます。',
        },
        {
          title: '実際に読まれている順に',
          body: 'SEO ではなく関連性と読者数で並びます。ワンクリックで購読すれば、次の号は自動で読書用受信箱に届きます。',
        },
        {
          title: 'すでに知っているものの先へ',
          body: 'ニュースレターを追加すると、まだ購読していない同じテーマのものを提案します。いつもの3誌を回り続けるのではなく、読書の幅が広がります。',
        },
      ],
    },
    faq: {
      h2: 'よくある質問',
      items: [
        {
          q: 'Nevarro は私のメールを読みますか？',
          a: 'いいえ。Nevarro が見るのは、あなたが Nevarro を通じて購読したニュースレターだけで、個人用や仕事用の受信箱は決して見ません。メインの受信箱は完全に非公開のままです。',
        },
        {
          q: 'これは単なるフォルダやフィルタですか？',
          a: 'いいえ。フィルタではニュースレターはメールアプリに残ったままで、仕事と競合し続けます。Nevarro は独立した読書アプリです。アプリ内で購読すると、各号は後から振り分けられるのではなく Nevarro に直接届きます。受信箱は実際に開くものの順に並び、リーダー、ダイジェスト、ニュースレターごとの統計など、フォルダにはできないことができます。',
        },
        {
          q: '号を見逃しませんか？',
          a: 'いいえ。すべて届きます — 仕事用メールと競合する代わりに、集中できる読書スペースに届くだけです。毎日のダイジェストで取りこぼしを防ぐこともできます。',
        },
        {
          q: 'どのニュースレターに対応していますか？',
          a: 'メールで届くすべてのニュースレター — Substack、beehiiv、Ghost、Kit、通常のメールリストにも対応。アプリ内で検索・購読すれば号は自動で届きます。メールで届くなら、Nevarro で管理できます。',
        },
        {
          q: '料金はいくらですか？',
          a: '無料で始められます — 受信箱1つ、集中できる読書ビュー、支出の概要を期限なしで。Pro は月額 $19（年払いなら月額 $16）で、すべての機能が使えます。1回あたりの費用のグラフ、解約候補エンジン、読書ヒートマップ、CSV エクスポート。14日間の無料トライアル付き、クレジットカード不要。',
        },
        {
          q: 'いつでも解約できますか？',
          a: 'はい。契約も縛りもありません。設定から数秒で解約でき、データはいつでもエクスポートできます。',
        },
      ],
    },
    cta: {
      h2: 'ニュースレターに、専用の居場所を。',
      sub: '静かな受信箱、長文のために作られたリーダー、そして購読するすべてが1か所に。無料で始められ、設定は1分もかかりません。',
      button: 'Nevarro を無料で使う',
      quizPre: 'まだ迷っていますか？ ',
      quizLink: '60秒の診断を試す →',
    },
    sources: { view: '出典を見る' },
  },
  ko: {
    social: {
      works: '지원 서비스',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', '좋아하는 뉴스레터'],
    },
    problem: {
      h2: '뉴스레터가 업무용 받은편지함에 파묻혀 있습니다.',
      lead: {
        a: '직장인은 평균적으로 하루에 ',
        amount: '126통의 이메일',
        b: '을 주고받습니다',
        guess:
          '. 뉴스레터도 같은 더미에 쌓입니다. 게다가 거의 모두가 구독하고 있습니다 — 최소 한 개를 구독하는 비율이 ',
        guessAmount: '미국인의 90%',
        tail: ' 그래서 직접 골라 읽으려던 글이 청구서, 스레드, 일정 알림과 경쟁하다 대개 밀려납니다.',
      },
      stats: [
        {
          value: '126',
          label: '직장인이 하루 평균 주고받는 이메일 수 — 뉴스레터도 이 더미에 도착합니다',
        },
        { value: '90%', label: '의 미국인이 최소 한 개의 뉴스레터를 구독합니다' },
        {
          value: '74%',
          label:
            '의 독자가 전용 받은편지함이 있으면 뉴스레터를 발행자와 소통하는 좋은 방법이라고 답했습니다 — 메인 받은편지함에서 읽는 사람은 46%에 그쳤습니다',
        },
      ],
      substack: {
        pre: '게다가 이 분야는 계속 커지고 있습니다. Substack 한 곳만 해도 ',
        subs: '유료 구독 840만 건',
        mid: '에 이르렀습니다(2026년 1분기, 1년 만에 68% 증가). 작가들의 수익은 연간 ',
        earn: '5억 1천만 달러',
        post: '에 달합니다.',
        tail: '이만큼의 좋은 글은 우연히 마주치거나 업무 메일 네 번째 페이지에서 파낼 수 있는 양이 아닙니다.',
      },
    },
    how: {
      h2: 'Nevarro 사용 방법',
      steps: [
        {
          title: '앱에서 구독',
          body: 'Nevarro 안에서 검색하고 구독하면 몇 초 만에 뉴스레터를 추가할 수 있습니다. 모든 호가 자동으로 읽기 받은편지함에 도착합니다 — 규칙도 필터도 없이.',
        },
        {
          title: '소음 없이 읽기',
          body: '집중되는 받은편지함, 깔끔한 리더, 매일의 요약. 뉴스레터는 업무 메일과 분리되어, 도착 시간이 아니라 실제로 여는 순서로 정리됩니다.',
        },
        {
          title: '그 상태를 유지하기',
          body: '매일 다이제스트, 한 번에 구독 해지, 그리고 구독료 흐름까지. 받은편지함이 조용히 다시 차오르지 않고 계속 당신의 것으로 남습니다.',
        },
      ],
    },
    discover: {
      h2: '혼자서는 만나지 못했을 글을 계속 만나게 됩니다.',
      sub: 'Nevarro는 열린 웹이 아니라 선별된 뉴스레터 카탈로그를 검색하고, 독자가 실제로 여는지를 기준으로 정렬하며, 아직 놓친 것들을 계속 알려줍니다.',
      points: [
        {
          title: '검색엔진이 아니라 카탈로그',
          body: '실제 독자층이 뒷받침하는 수백 개의 선별된 뉴스레터. 검색어에 가장 잘 맞춘 것이 아니라, 시간을 들일 만한 것이 먼저 나옵니다.',
        },
        {
          title: '사람들이 실제로 읽는 순서로',
          body: 'SEO가 아니라 관련성과 독자층으로 정렬합니다. 한 번의 클릭으로 구독하면 다음 호가 알아서 읽기 받은편지함에 도착합니다.',
        },
        {
          title: '이미 아는 것을 넘어서',
          body: '뉴스레터를 추가하면 아직 구독하지 않은 같은 주제의 뉴스레터를 추천합니다. 익숙한 세 곳을 맴도는 대신 읽는 폭이 넓어집니다.',
        },
      ],
    },
    faq: {
      h2: '자주 묻는 질문',
      items: [
        {
          q: 'Nevarro가 제 이메일을 읽나요?',
          a: '아니요. Nevarro는 여러분이 저희를 통해 구독한 뉴스레터만 볼 뿐, 개인 또는 업무 받은편지함은 절대 보지 않습니다. 기본 받은편지함은 완전히 비공개로 유지됩니다.',
        },
        {
          q: '그냥 폴더나 필터 아닌가요?',
          a: '아닙니다. 필터를 써도 뉴스레터는 메일 앱에 남아 업무와 계속 경쟁합니다. Nevarro는 별도의 읽기 앱입니다. 앱 안에서 구독하면 각 호가 나중에 분류되는 것이 아니라 Nevarro로 바로 배달되고, 받은편지함은 실제로 여는 순서로 정렬됩니다. 리더, 다이제스트, 뉴스레터별 통계처럼 폴더로는 할 수 없는 것들이 함께 옵니다.',
        },
        {
          q: '호를 놓치게 되나요?',
          a: '아니요. 모두 그대로 도착합니다 — 업무 메일과 경쟁하는 대신 집중 읽기 공간에 도착할 뿐입니다. 매일 요약을 받아 아무것도 놓치지 않을 수도 있습니다.',
        },
        {
          q: '어떤 뉴스레터가 되나요?',
          a: '이메일로 오는 모든 뉴스레터 — Substack, beehiiv, Ghost, Kit, 일반 메일링 리스트까지. 앱에서 검색·구독하면 호가 알아서 도착합니다. 이메일로 온다면 Nevarro가 추적할 수 있습니다.',
        },
        {
          q: '비용은 얼마인가요?',
          a: '무료로 시작할 수 있습니다 — 받은편지함 하나, 집중 읽기 화면, 지출 개요를 기간 제한 없이. Pro는 월 $19(연간 결제 시 월 $16)로 모든 기능을 제공합니다. 읽기당 비용 그래프, 해지 후보 엔진, 읽기 히트맵, CSV 내보내기. 14일 무료 체험, 신용카드 불필요.',
        },
        {
          q: '언제든 해지할 수 있나요?',
          a: '네. 약정도, 잠금도 없습니다. 설정에서 몇 초 만에 해지하고 원할 때 데이터를 내보낼 수 있습니다.',
        },
      ],
    },
    cta: {
      h2: '뉴스레터에 고유한 자리를 주세요.',
      sub: '차분한 받은편지함, 긴 글을 위한 리더, 그리고 구독하는 모든 것이 한곳에. 무료로 시작하고 1분 안에 설정하세요.',
      button: 'Nevarro 무료로 시작',
      quizPre: '아직 확신이 안 서나요? ',
      quizLink: '60초 퀴즈를 해보세요 →',
    },
    sources: { view: '출처 보기' },
  },
  de: {
    social: {
      works: 'Kompatibel mit',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'deine Lieblings-Newsletter'],
    },
    problem: {
      h2: 'Deine Newsletter gehen in einem Postfach unter, das für Arbeit gebaut ist.',
      lead: {
        a: 'Berufstätige senden und empfangen im Schnitt ',
        amount: '126 E-Mails am Tag',
        b: '',
        guess:
          '. Newsletter landen auf genau diesem Stapel, und fast alle haben welche — mindestens ein Abo haben ',
        guessAmount: '90% der Amerikaner',
        tail: ' Der Text, den du dir bewusst ausgesucht hast, konkurriert damit mit Rechnungen, Threads und Kalendereinladungen — und verliert meistens.',
      },
      stats: [
        {
          value: '126',
          label:
            'E-Mails, die Berufstätige im Schnitt täglich senden und empfangen — der Stapel, auf dem deine Newsletter landen',
        },
        { value: '90%', label: 'der Amerikaner haben mindestens ein Newsletter-Abo' },
        {
          value: '74%',
          label:
            'der Leser mit einem eigenen Newsletter-Postfach halten Newsletter für einen guten Draht zu einem Verlag — gegenüber 46 % derer, die sie im Hauptpostfach lesen',
        },
      ],
      substack: {
        pre: 'Und die Kategorie wächst weiter. Allein Substack erreichte ',
        subs: '8,4 Millionen bezahlte Abos',
        mid: ' im 1. Quartal 2026 — 68% mehr in einem einzigen Jahr — mit Autoren, die ',
        earn: '$510 Millionen',
        post: ' pro Jahr verdienen.',
        tail: ' So viele gute Texte findet niemand zufällig — und schon gar nicht auf Seite vier eines Arbeitspostfachs.',
      },
    },
    how: {
      h2: 'So funktioniert Nevarro',
      steps: [
        {
          title: 'In der App abonnieren',
          body: 'Füge einen Newsletter in Sekunden hinzu, indem du direkt in Nevarro suchst und abonnierst. Jede Ausgabe landet automatisch in deinem Lese-Posteingang — keine Regeln, keine Filter.',
        },
        {
          title: 'Lesen ohne Lärm',
          body: 'Ein fokussierter Posteingang, ein klarer Reader und eine tägliche Zusammenfassung. Newsletter liegen getrennt von deiner Arbeits-E-Mail — sortiert nach dem, was du wirklich öffnest, nicht nach Ankunftszeit.',
        },
        {
          title: 'Und es bleibt so',
          body: 'Ein täglicher Überblick, Abmelden mit einem Tipp und eine laufende Ansicht dessen, was deine Abos kosten — damit das Postfach deins bleibt, statt sich still wieder zu füllen.',
        },
      ],
    },
    discover: {
      h2: 'Und du findest weiter Texte, auf die du allein nie gestoßen wärst.',
      sub: 'Nevarro durchsucht einen kuratierten Katalog von Newslettern statt das offene Web, sortiert sie nach dem, was Leser wirklich öffnen, und weist dich weiter auf die hin, die dir fehlen.',
      points: [
        {
          title: 'Ein Katalog, keine Suchmaschine',
          body: 'Hunderte kuratierte Newsletter mit echter Leserschaft dahinter — das erste Ergebnis ist deine Zeit wert und nicht einfach das, was für die Suchanfrage am besten rankt.',
        },
        {
          title: 'Sortiert nach dem, was wirklich gelesen wird',
          body: 'Relevanz und Leserschaft, kein SEO. Mit einem Klick abonnieren, und die nächste Ausgabe landet von selbst in deinem Lesepostfach.',
        },
        {
          title: 'Über das hinaus, was du schon kennst',
          body: 'Füge einen Newsletter hinzu und Nevarro schlägt weitere zum selben Thema vor, die du noch nicht liest — dein Lesen wird breiter, statt um die immer gleichen drei Namen zu kreisen.',
        },
      ],
    },
    faq: {
      h2: 'Fragen, beantwortet',
      items: [
        {
          q: 'Liest Nevarro meine E-Mails?',
          a: 'Nein. Nevarro sieht nur die Newsletter, die du über uns abonnierst — niemals deinen privaten oder beruflichen Posteingang. Dein Haupt-Posteingang bleibt vollständig privat.',
        },
        {
          q: 'Ist das nur ein Ordner oder ein Filter?',
          a: 'Nein. Ein Filter lässt Newsletter in deiner Mail-App, wo sie weiter mit der Arbeit konkurrieren. Nevarro ist eine eigene Lese-App: Du abonnierst in der App, Ausgaben werden an Nevarro zugestellt statt nachträglich einsortiert, und das Postfach ist nach dem sortiert, was du wirklich öffnest — mit Reader, Überblick und Statistiken pro Newsletter, die ein Ordner nicht bieten kann.',
        },
        {
          q: 'Verpasse ich Ausgaben?',
          a: 'Nein. Alles kommt weiterhin an — es landet nur in einem fokussierten Lesebereich, statt mit deiner Arbeits-E-Mail zu konkurrieren. Du kannst auch eine tägliche Zusammenfassung erhalten, damit nichts durchrutscht.',
        },
        {
          q: 'Welche Newsletter funktionieren?',
          a: 'Jeder Newsletter, der per E-Mail kommt — Substack, beehiiv, Ghost, Kit und ganz normale E-Mail-Listen. Such und abonniere in der App, und die Ausgaben kommen von selbst. Wenn er per E-Mail kommt, kann Nevarro ihn erfassen.',
        },
        {
          q: 'Was kostet es?',
          a: 'Kostenlos zum Start — ein Postfach, die fokussierte Leseansicht und eine Ausgabenübersicht, ohne Zeitlimit. Pro kostet 19 $/Monat (oder 16 $/Monat bei jährlicher Abrechnung) für alle Werkzeuge: Kosten-pro-Lesevorgang-Grafiken, die Kündigungskandidaten-Engine, die Lese-Heatmap und CSV-Export. 14 Tage kostenlos testen, ohne Kreditkarte.',
        },
        {
          q: 'Kann ich jederzeit kündigen?',
          a: 'Ja. Keine Verträge, keine Bindung. Kündige in Sekunden in den Einstellungen und exportiere deine Daten, wann immer du willst.',
        },
      ],
    },
    cta: {
      h2: 'Gib deinen Newslettern einen eigenen Ort.',
      sub: 'Ein ruhiger Posteingang, ein Reader für lange Texte und alles, was du abonnierst, an einem Ort. Kostenlos starten, in unter einer Minute eingerichtet.',
      button: 'Nevarro kostenlos holen',
      quizPre: 'Noch unsicher? ',
      quizLink: 'Mach den 60-Sekunden-Test →',
    },
    sources: { view: 'Quelle ansehen' },
  },
  pt: {
    social: {
      works: 'Compatível com',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'suas newsletters favoritas'],
    },
    problem: {
      h2: 'Suas newsletters estão enterradas numa caixa feita para o trabalho.',
      lead: {
        a: 'Um profissional médio envia e recebe ',
        amount: '126 e-mails por dia',
        b: '',
        guess:
          '. As newsletters caem nessa mesma pilha, e quase todo mundo recebe alguma — pelo menos uma assinatura para ',
        guessAmount: '90% dos americanos',
        tail: ' Assim, o texto que você escolheu ler acaba competindo com faturas, threads e convites de calendário — e quase sempre perde.',
      },
      stats: [
        {
          value: '126',
          label:
            'e-mails que um profissional médio envia e recebe por dia — a pilha onde suas newsletters caem',
        },
        { value: '90%', label: 'dos americanos assinam pelo menos uma newsletter' },
        {
          value: '74%',
          label:
            'dos leitores com uma caixa dedicada consideram as newsletters um bom jeito de ouvir um editor — contra 46% dos que leem na caixa principal',
        },
      ],
      substack: {
        pre: 'E a categoria só cresce. Só o Substack chegou a ',
        subs: '8,4 milhões de assinaturas pagas',
        mid: ' no 1º trimestre de 2026 — alta de 68% em um único ano — com autores ganhando ',
        earn: '$510 milhões',
        post: ' por ano.',
        tail: ' Tanta escrita boa é mais do que alguém encontra por acaso ou desenterra da página quatro de um e-mail de trabalho.',
      },
    },
    how: {
      h2: 'Como o Nevarro funciona',
      steps: [
        {
          title: 'Assine no app',
          body: 'Adicione uma newsletter em segundos pesquisando e assinando dentro do Nevarro. Cada edição chega automaticamente à sua caixa de leitura — sem regras, sem filtros.',
        },
        {
          title: 'Leia sem ruído',
          body: 'Uma caixa focada, um leitor limpo e um resumo diário. As newsletters ficam separadas do seu e-mail de trabalho — ordenadas pelo que você realmente abre, não pela hora de chegada.',
        },
        {
          title: 'E continua assim',
          body: 'Um resumo diário, cancelamento em um toque e uma visão contínua do que suas assinaturas custam — para a caixa seguir sendo sua em vez de encher de novo.',
        },
      ],
    },
    discover: {
      h2: 'E você vai continuar encontrando textos que nunca acharia sozinho.',
      sub: 'O Nevarro busca num catálogo curado de newsletters em vez da web aberta, ordena pelo que os leitores realmente abrem e continua apontando as que estão faltando.',
      points: [
        {
          title: 'Um catálogo, não um buscador',
          body: 'Centenas de newsletters curadas com leitores reais por trás, então o primeiro resultado vale o seu tempo em vez de ser só o melhor posicionado para a busca.',
        },
        {
          title: 'Ordenadas pelo que as pessoas realmente leem',
          body: 'Relevância e leitores, não SEO. Assine com um clique e a próxima edição chega sozinha na sua caixa de leitura.',
        },
        {
          title: 'Além do que você já conhece',
          body: 'Adicione uma newsletter e o Nevarro sugere outras do mesmo assunto que você ainda não acompanha, para sua leitura se ampliar em vez de girar nos três nomes de sempre.',
        },
      ],
    },
    faq: {
      h2: 'Perguntas, respondidas',
      items: [
        {
          q: 'O Nevarro lê meu e-mail?',
          a: 'Não. O Nevarro só vê as newsletters que você assina através de nós — nunca sua caixa pessoal ou de trabalho. Sua caixa principal permanece totalmente privada.',
        },
        {
          q: 'Isso é só uma pasta ou um filtro?',
          a: 'Não. Um filtro deixa as newsletters no seu app de e-mail, ainda competindo com o trabalho. O Nevarro é um app de leitura separado: você assina dentro do app, as edições são entregues ao Nevarro em vez de organizadas depois, e a caixa é ordenada pelo que você realmente abre — com leitor, resumo e estatísticas por newsletter que uma pasta não oferece.',
        },
        {
          q: 'Vou perder edições?',
          a: 'Não. Tudo continua chegando — só vai para um espaço de leitura focado em vez de competir com seu e-mail de trabalho. Você também pode receber um resumo diário para nada escapar.',
        },
        {
          q: 'Quais newsletters funcionam?',
          a: 'Toda newsletter entregue por e-mail — Substack, beehiiv, Ghost, Kit e listas de e-mail comuns. Pesquise e assine no app e as edições chegam sozinhas. Se é entregue por e-mail, o Nevarro consegue acompanhar.',
        },
        {
          q: 'Quanto custa?',
          a: 'Grátis para começar — uma caixa, a visão de leitura focada e um panorama de gastos, sem limite de tempo. O Pro é $19/mês (ou $16/mês na cobrança anual) com todas as ferramentas: gráficos de custo por leitura, o motor de candidatas a cancelar, o mapa de calor de leitura e exportação CSV. Teste grátis de 14 dias, sem cartão de crédito.',
        },
        {
          q: 'Posso cancelar quando quiser?',
          a: 'Sim. Sem contratos, sem fidelidade. Cancele nas configurações em segundos e exporte seus dados quando quiser.',
        },
      ],
    },
    cta: {
      h2: 'Dê às suas newsletters um lugar só delas.',
      sub: 'Uma caixa tranquila, um leitor feito para textos longos e tudo que você assina num só lugar. Grátis para começar, pronto em menos de um minuto.',
      button: 'Obter o Nevarro grátis',
      quizPre: 'Ainda em dúvida? ',
      quizLink: 'Faça o teste de 60 segundos →',
    },
    sources: { view: 'Ver fonte' },
  },
  it: {
    social: {
      works: 'Compatibile con',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'le tue newsletter preferite'],
    },
    problem: {
      h2: 'Le tue newsletter sono sepolte in una casella pensata per il lavoro.',
      lead: {
        a: 'Un professionista medio invia e riceve ',
        amount: '126 email al giorno',
        b: '',
        guess:
          '. Le newsletter finiscono nella stessa pila, e quasi tutti ne ricevono — almeno un abbonamento per il ',
        guessAmount: '90% degli americani',
        tail: ' Così il testo che hai scelto di leggere finisce a competere con fatture, thread e inviti del calendario, e quasi sempre perde.',
      },
      stats: [
        {
          value: '126',
          label:
            'email che un professionista medio invia e riceve ogni giorno — la pila in cui finiscono le tue newsletter',
        },
        { value: '90%', label: 'degli americani è abbonato ad almeno una newsletter' },
        {
          value: '74%',
          label:
            'dei lettori con una casella dedicata considera le newsletter un buon modo per sentire un editore — contro il 46% di chi le legge nella casella principale',
        },
      ],
      substack: {
        pre: 'E la categoria continua a crescere. Solo Substack ha raggiunto ',
        subs: '8,4 milioni di abbonamenti a pagamento',
        mid: ' nel primo trimestre 2026 — +68% in un solo anno — con autori che guadagnano ',
        earn: '$510 milioni',
        post: ' all’anno.',
        tail: ' Tutta questa buona scrittura è più di quanto si incontri per caso o si riesca a dissotterrare da pagina quattro di una casella di lavoro.',
      },
    },
    how: {
      h2: 'Come funziona Nevarro',
      steps: [
        {
          title: 'Iscriviti nell’app',
          body: 'Aggiungi una newsletter in pochi secondi cercando e iscrivendoti direttamente in Nevarro. Ogni numero arriva automaticamente nella tua casella di lettura — senza regole, senza filtri.',
        },
        {
          title: 'Leggi senza rumore',
          body: 'Una casella focalizzata, un lettore pulito e un riepilogo giornaliero. Le newsletter vivono separate dalla tua email di lavoro — ordinate in base a ciò che apri davvero, non all’orario di arrivo.',
        },
        {
          title: 'E resta così',
          body: 'Un riepilogo quotidiano, disiscrizione con un tocco e una vista continua di quanto costano i tuoi abbonamenti — così la casella resta tua invece di riempirsi di nuovo.',
        },
      ],
    },
    discover: {
      h2: 'E continuerai a trovare testi che da solo non avresti mai incontrato.',
      sub: 'Nevarro cerca in un catalogo curato di newsletter invece che nel web aperto, le ordina per quello che i lettori aprono davvero e continua a segnalarti quelle che ti mancano.',
      points: [
        {
          title: 'Un catalogo, non un motore di ricerca',
          body: 'Centinaia di newsletter curate con lettori reali alle spalle: il primo risultato vale il tuo tempo, invece di essere solo quello posizionato meglio per la query.',
        },
        {
          title: 'Ordinate per quello che la gente legge davvero',
          body: 'Rilevanza e lettori, non SEO. Iscriviti con un clic e il numero successivo arriva da solo nella tua casella di lettura.',
        },
        {
          title: 'Oltre quello che già conosci',
          body: 'Aggiungi una newsletter e Nevarro te ne propone altre sullo stesso tema che non segui ancora, così la tua lettura si allarga invece di girare sui soliti tre nomi.',
        },
      ],
    },
    faq: {
      h2: 'Domande, con risposta',
      items: [
        {
          q: 'Nevarro legge la mia email?',
          a: 'No. Nevarro vede solo le newsletter che sottoscrivi tramite noi — mai la tua casella personale o di lavoro. La tua casella principale resta completamente privata.',
        },
        {
          q: 'È solo una cartella o un filtro?',
          a: 'No. Un filtro lascia le newsletter nella tua app di posta, ancora in competizione con il lavoro. Nevarro è un’app di lettura separata: ti abboni nell’app, i numeri vengono consegnati a Nevarro invece di essere smistati dopo, e la casella è ordinata per quello che apri davvero — con un lettore, un riepilogo e statistiche per newsletter che una cartella non può darti.',
        },
        {
          q: 'Perderò dei numeri?',
          a: 'No. Arriva sempre tutto — semplicemente in uno spazio di lettura focalizzato invece di competere con la tua email di lavoro. Puoi anche ricevere un riepilogo giornaliero così non ti sfugge nulla.',
        },
        {
          q: 'Quali newsletter funzionano?',
          a: 'Ogni newsletter che arriva via email — Substack, beehiiv, Ghost, Kit e normali liste email. Cerca e iscriviti nell’app e i numeri arrivano da soli. Se arriva via email, Nevarro può seguirla.',
        },
        {
          q: 'Quanto costa?',
          a: 'Gratis per iniziare — una casella, la vista di lettura focalizzata e una panoramica delle spese, senza limiti di tempo. Pro costa $19/mese (o $16/mese con fatturazione annuale) e include tutti gli strumenti: grafici del costo per lettura, il motore dei candidati alla disdetta, la heatmap di lettura e l’esportazione CSV. Prova gratuita di 14 giorni, senza carta di credito.',
        },
        {
          q: 'Posso disdire quando voglio?',
          a: 'Sì. Nessun contratto, nessun vincolo. Disdici dalle impostazioni in pochi secondi ed esporta i tuoi dati quando vuoi.',
        },
      ],
    },
    cta: {
      h2: 'Dai alle tue newsletter uno spazio tutto loro.',
      sub: 'Una casella tranquilla, un lettore pensato per i testi lunghi e tutto ciò che segui in un posto solo. Gratis per iniziare, pronto in meno di un minuto.',
      button: 'Ottieni Nevarro gratis',
      quizPre: 'Ancora indeciso? ',
      quizLink: 'Fai il test di 60 secondi →',
    },
    sources: { view: 'Vedi la fonte' },
  },
  ru: {
    social: {
      works: 'Работает с',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'вашими любимыми рассылками'],
    },
    problem: {
      h2: 'Ваши рассылки погребены в ящике, созданном для работы.',
      lead: {
        a: 'Средний специалист отправляет и получает ',
        amount: '126 писем в день',
        b: '',
        guess:
          '. Рассылки попадают в ту же кучу, и они есть почти у всех — хотя бы одна подписка у ',
        guessAmount: '90% американцев',
        tail: ' В итоге текст, который вы сами выбрали, конкурирует со счетами, перепиской и приглашениями в календарь — и обычно проигрывает.',
      },
      stats: [
        {
          value: '126',
          label:
            'писем средний специалист отправляет и получает каждый день — именно в эту кучу попадают ваши рассылки',
        },
        { value: '90%', label: 'американцев подписаны хотя бы на одну рассылку' },
        {
          value: '74%',
          label:
            'читателей с отдельным ящиком для рассылок считают их хорошим способом слышать издателя — против 46 % тех, кто читает их в основном ящике',
        },
      ],
      substack: {
        pre: 'И категория продолжает расти. Только Substack достиг ',
        subs: '8,4 миллиона платных подписок',
        mid: ' в 1-м квартале 2026 года — рост на 68% за один год — а авторы зарабатывают ',
        earn: '$510 миллионов',
        post: ' в год.',
        tail: ' Столько хороших текстов не найти случайно — и уж точно не выкопать с четвёртой страницы рабочей почты.',
      },
    },
    how: {
      h2: 'Как работает Nevarro',
      steps: [
        {
          title: 'Подписка в приложении',
          body: 'Добавьте рассылку за секунды, найдя и подписавшись прямо в Nevarro. Каждый выпуск автоматически попадает в ваш ящик для чтения — без правил и фильтров.',
        },
        {
          title: 'Читайте без шума',
          body: 'Сфокусированный ящик, чистая читалка и ежедневная сводка. Рассылки живут отдельно от рабочей почты — отсортированы по тому, что вы действительно открываете, а не по времени прихода.',
        },
        {
          title: 'И так и остаётся',
          body: 'Ежедневный дайджест, отписка в одно касание и постоянный обзор стоимости подписок — чтобы ящик оставался вашим, а не наполнялся снова.',
        },
      ],
    },
    discover: {
      h2: 'И вы будете и дальше находить тексты, на которые сами бы не наткнулись.',
      sub: 'Nevarro ищет в отобранном каталоге рассылок, а не в открытом интернете, сортирует их по тому, что читатели действительно открывают, и продолжает показывать то, что вы пропускаете.',
      points: [
        {
          title: 'Каталог, а не поисковик',
          body: 'Сотни отобранных рассылок с реальной читательской базой: первый результат стоит вашего времени, а не просто лучше всех оптимизирован под запрос.',
        },
        {
          title: 'В порядке того, что действительно читают',
          body: 'Релевантность и читатели, а не SEO. Подпишитесь в один клик — следующий выпуск сам придёт в ваш читательский ящик.',
        },
        {
          title: 'Дальше того, что вы уже знаете',
          body: 'Добавьте рассылку, и Nevarro предложит другие по той же теме, которые вы ещё не читаете: круг чтения расширяется, а не ходит вокруг трёх знакомых имён.',
        },
      ],
    },
    faq: {
      h2: 'Вопросы и ответы',
      items: [
        {
          q: 'Nevarro читает мою почту?',
          a: 'Нет. Nevarro видит только те рассылки, на которые вы подписались через нас — никогда вашу личную или рабочую почту. Ваш основной ящик остаётся полностью приватным.',
        },
        {
          q: 'Это просто папка или фильтр?',
          a: 'Нет. Фильтр оставляет рассылки в почтовом приложении, где они по-прежнему конкурируют с работой. Nevarro — отдельное приложение для чтения: вы подписываетесь внутри него, выпуски доставляются в Nevarro, а не сортируются задним числом, и ящик упорядочен по тому, что вы действительно открываете — с читалкой, дайджестом и статистикой по каждой рассылке, чего папка дать не может.',
        },
        {
          q: 'Я буду пропускать выпуски?',
          a: 'Нет. Всё по-прежнему приходит — просто в сфокусированное пространство для чтения, а не в конкуренции с рабочей почтой. Можно также получать ежедневную сводку, чтобы ничего не упустить.',
        },
        {
          q: 'Какие рассылки поддерживаются?',
          a: 'Любая рассылка, приходящая по почте — Substack, beehiiv, Ghost, Kit и обычные списки рассылки. Найдите и подпишитесь в приложении, и выпуски будут приходить сами. Если приходит по почте — Nevarro сможет её отслеживать.',
        },
        {
          q: 'Сколько это стоит?',
          a: 'Бесплатно для старта — один ящик, сфокусированный режим чтения и обзор расходов без ограничения по времени. Pro — $19/месяц (или $16/месяц при годовой оплате) со всеми инструментами: графики стоимости прочтения, движок кандидатов на отмену, тепловая карта чтения и экспорт в CSV. 14 дней бесплатно, без карты.',
        },
        {
          q: 'Можно отменить в любой момент?',
          a: 'Да. Без договоров и привязок. Отмените в настройках за секунды и экспортируйте свои данные когда захотите.',
        },
      ],
    },
    cta: {
      h2: 'Дайте рассылкам собственное место.',
      sub: 'Спокойный ящик, читалка для длинных текстов и все ваши подписки в одном месте. Начните бесплатно, настройка меньше минуты.',
      button: 'Получить Nevarro бесплатно',
      quizPre: 'Ещё не уверены? ',
      quizLink: 'Пройдите тест за 60 секунд →',
    },
    sources: { view: 'Смотреть источник' },
  },
  zh: {
    social: {
      works: '兼容',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', '你喜爱的新闻通讯'],
    },
    problem: {
      h2: '你的电子报，被埋在一个为工作而生的收件箱里。',
      lead: {
        a: '普通职场人每天要收发 ',
        amount: '126 封邮件',
        b: '',
        guess: '。电子报也落进同一堆里，而且几乎人人都订了——至少订阅一份的比例达到 ',
        guessAmount: '90% 的美国人',
        tail: ' 于是你主动挑选来读的文字，只能和账单、邮件串、日历提醒争夺注意力，而且通常会输。',
      },
      stats: [
        { value: '126', label: '普通职场人每天收发的邮件数量——你的电子报也落在这堆里' },
        { value: '90%', label: '的美国人至少订阅了一份电子报' },
        {
          value: '74%',
          label:
            '拥有专属电子报收件箱的读者认为电子报是了解发行方的好方式——在主收件箱里阅读的人中这一比例仅为 46%',
        },
      ],
      substack: {
        pre: '而且这个品类还在增长。仅 Substack 就达到了 ',
        subs: '840 万份付费订阅',
        mid: '（2026 年第一季度，一年增长 68%），作者年收入达 ',
        earn: '5.1 亿美元',
        post: '。',
        tail: '这么多好文章，不是谁能偶然碰上的，也不是能从工作邮箱第四页里翻出来的。',
      },
    },
    how: {
      h2: 'Nevarro 如何运作',
      steps: [
        {
          title: '在应用内订阅',
          body: '在 Nevarro 里搜索并订阅，几秒即可添加一份新闻通讯。每一期都会自动进入你的阅读收件箱 — 无需规则，无需过滤。',
        },
        {
          title: '无噪声阅读',
          body: '专注的收件箱、干净的阅读器和每日摘要。新闻通讯与工作邮件分开存放 — 按你真正打开的内容排序，而非到达时间。',
        },
        {
          title: '并且一直保持',
          body: '每日摘要、一键退订，以及订阅花费的持续视图——让收件箱始终属于你，而不是悄悄又被填满。',
        },
      ],
    },
    discover: {
      h2: '而且你会不断遇到自己原本找不到的好文章。',
      sub: 'Nevarro 搜索的是精选的电子报目录，而不是开放网络；按读者是否真的会打开来排序，并持续告诉你还漏了哪些。',
      points: [
        {
          title: '是目录，不是搜索引擎',
          body: '数百份精选电子报，背后是真实的读者群。第一条结果是值得你花时间的内容，而不是最擅长优化关键词的那个。',
        },
        {
          title: '按人们真正会读的顺序排列',
          body: '靠相关性和读者量，而不是 SEO。一键订阅，下一期就会自己送进你的阅读收件箱。',
        },
        {
          title: '越过你已经知道的',
          body: '加入一份电子报，Nevarro 会推荐同一主题里你还没关注的。你的阅读面会变宽，而不是一直绕着最初那三个名字转。',
        },
      ],
    },
    faq: {
      h2: '常见问题',
      items: [
        {
          q: 'Nevarro 会读取我的邮件吗？',
          a: '不会。Nevarro 只会看到你通过我们订阅的新闻通讯 — 绝不会看你的个人或工作收件箱。你的主收件箱完全保持私密。',
        },
        {
          q: '这只是一个文件夹或过滤器吗？',
          a: '不是。过滤器仍把电子报留在你的邮件应用里，继续与工作争夺注意力。Nevarro 是独立的阅读应用：你在应用内订阅，每期直接送达 Nevarro，而不是事后再分类；收件箱按你真正会打开的顺序排列，并配有阅读器、摘要和每份电子报的统计——这些都是文件夹给不了的。',
        },
        {
          q: '我会错过某些期吗？',
          a: '不会。一切照常送达 — 只是进入专注的阅读空间，而不是与工作邮件争抢。你还可以获取每日摘要，确保不遗漏任何内容。',
        },
        {
          q: '哪些新闻通讯支持？',
          a: '所有通过邮件送达的新闻通讯 — Substack、beehiiv、Ghost、Kit 以及普通邮件列表。在应用内搜索并订阅，内容便会自动到达。只要通过邮件送达，Nevarro 就能追踪。',
        },
        {
          q: '费用是多少？',
          a: '免费开始——一个收件箱、专注的阅读视图和支出概览，没有时间限制。Pro 每月 $19（按年付费为每月 $16），包含全部工具：每次阅读成本图表、退订候选引擎、阅读热力图和 CSV 导出。14 天免费试用，无需信用卡。',
        },
        {
          q: '我可以随时取消吗？',
          a: '可以。没有合同，没有绑定。在设置里几秒即可取消，并随时导出你的数据。',
        },
      ],
    },
    cta: {
      h2: '给你的电子报一个自己的家。',
      sub: '一个安静的收件箱、一个为长文打造的阅读器，以及你订阅的一切，都在同一个地方。免费开始，一分钟内完成设置。',
      button: '免费获取 Nevarro',
      quizPre: '还不确定？ ',
      quizLink: '做个 60 秒小测 →',
    },
    sources: { view: '查看来源' },
  },
  nl: {
    social: {
      works: 'Werkt met',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'je favoriete nieuwsbrieven'],
    },
    problem: {
      h2: 'Je nieuwsbrieven liggen begraven in een inbox die voor werk is gemaakt.',
      lead: {
        a: 'De gemiddelde professional verstuurt en ontvangt ',
        amount: '126 e-mails per dag',
        b: '',
        guess:
          '. Nieuwsbrieven belanden op diezelfde stapel, en bijna iedereen heeft er wel een — minstens één abonnement bij ',
        guessAmount: '90% van de Amerikanen',
        tail: ' Zo concurreert de tekst die je zelf uitkoos met facturen, threads en agenda-uitnodigingen — en meestal verliest hij.',
      },
      stats: [
        {
          value: '126',
          label:
            'e-mails die de gemiddelde professional dagelijks verstuurt en ontvangt — de stapel waarop je nieuwsbrieven belanden',
        },
        { value: '90%', label: 'van de Amerikanen is op minstens één nieuwsbrief geabonneerd' },
        {
          value: '74%',
          label:
            'van de lezers met een aparte nieuwsbriefinbox noemt nieuwsbrieven een goede manier om van een uitgever te horen — tegenover 46% van wie ze in de hoofdinbox leest',
        },
      ],
      substack: {
        pre: 'En de categorie blijft groeien. Substack alleen al bereikte ',
        subs: '8,4 miljoen betaalde abonnementen',
        mid: ' in Q1 2026 — 68% meer in één jaar — met schrijvers die ',
        earn: '$510 miljoen',
        post: ' per jaar verdienen.',
        tail: ' Zoveel goed schrijfwerk kom je niet per ongeluk tegen, en graaf je zeker niet op van pagina vier van een werkmail.',
      },
    },
    how: {
      h2: 'Hoe Nevarro werkt',
      steps: [
        {
          title: 'Abonneer in de app',
          body: 'Voeg in seconden een nieuwsbrief toe door direct in Nevarro te zoeken en te abonneren. Elke editie belandt automatisch in je leesinbox — geen regels, geen filters.',
        },
        {
          title: 'Lezen zonder ruis',
          body: 'Een gefocuste inbox, een schone lezer en een dagelijkse samenvatting. Nieuwsbrieven staan los van je werkmail — gesorteerd op wat je echt opent, niet op aankomsttijd.',
        },
        {
          title: 'En zo blijft het',
          body: 'Een dagelijkse samenvatting, uitschrijven met één tik en een doorlopend beeld van wat je abonnementen kosten — zodat de inbox van jou blijft in plaats van stilletjes weer vol te lopen.',
        },
      ],
    },
    discover: {
      h2: 'En je blijft stukken vinden die je alleen nooit was tegengekomen.',
      sub: 'Nevarro zoekt in een samengestelde catalogus van nieuwsbrieven in plaats van het open web, sorteert op wat lezers echt openen en blijft je wijzen op wat je mist.',
      points: [
        {
          title: 'Een catalogus, geen zoekmachine',
          body: 'Honderden samengestelde nieuwsbrieven met echte lezers erachter, dus het eerste resultaat is je tijd waard en niet simpelweg wat het best scoorde op de zoekterm.',
        },
        {
          title: 'Gesorteerd op wat mensen echt lezen',
          body: 'Relevantie en lezers, geen SEO. Abonneer je met één klik en het volgende nummer komt vanzelf in je leesinbox.',
        },
        {
          title: 'Voorbij wat je al kent',
          body: 'Voeg een nieuwsbrief toe en Nevarro stelt er meer voor over hetzelfde onderwerp die je nog niet volgt, zodat je lezen breder wordt in plaats van rond dezelfde drie namen te blijven hangen.',
        },
      ],
    },
    faq: {
      h2: 'Vragen, beantwoord',
      items: [
        {
          q: 'Leest Nevarro mijn e-mail?',
          a: 'Nee. Nevarro ziet alleen de nieuwsbrieven waarop je via ons abonneert — nooit je persoonlijke of werkinbox. Je hoofdinbox blijft volledig privé.',
        },
        {
          q: 'Is dit gewoon een map of een filter?',
          a: 'Nee. Een filter laat nieuwsbrieven in je mailapp staan, waar ze met werk blijven concurreren. Nevarro is een aparte leesapp: je abonneert je in de app, edities worden aan Nevarro bezorgd in plaats van achteraf gesorteerd, en de inbox is geordend op wat je echt opent — met een lezer, een samenvatting en statistieken per nieuwsbrief die een map niet kan geven.',
        },
        {
          q: 'Mis ik edities?',
          a: 'Nee. Alles komt nog steeds binnen — het belandt alleen in een gefocuste leesruimte in plaats van te concurreren met je werkmail. Je kunt ook een dagelijkse samenvatting krijgen zodat er niets doorheen glipt.',
        },
        {
          q: 'Welke nieuwsbrieven werken?',
          a: 'Elke nieuwsbrief die via e-mail wordt bezorgd — Substack, beehiiv, Ghost, Kit en gewone e-maillijsten. Zoek en abonneer in de app en de edities komen vanzelf. Als het via e-mail komt, kan Nevarro het volgen.',
        },
        {
          q: 'Wat kost het?',
          a: 'Gratis om te beginnen — één inbox, de gefocuste leesweergave en een uitgavenoverzicht, zonder tijdslimiet. Pro is $19/maand (of $16/maand bij jaarlijkse facturering) voor de volledige gereedschapskist: grafieken van kosten per gelezen editie, de opzegkandidaat-engine, de leesheatmap en CSV-export. 14 dagen gratis proberen, geen creditcard nodig.',
        },
        {
          q: 'Kan ik op elk moment opzeggen?',
          a: 'Ja. Geen contracten, geen binding. Zeg op in de instellingen in seconden en exporteer je gegevens wanneer je maar wilt.',
        },
      ],
    },
    cta: {
      h2: 'Geef je nieuwsbrieven een eigen plek.',
      sub: 'Eén rustige inbox, een lezer gemaakt voor lange stukken en alles waarop je geabonneerd bent op één plek. Gratis om te beginnen, binnen een minuut ingesteld.',
      button: 'Nevarro gratis halen',
      quizPre: 'Nog niet zeker? ',
      quizLink: 'Doe de quiz van 60 seconden →',
    },
    sources: { view: 'Bron bekijken' },
  },
  pl: {
    social: {
      works: 'Działa z',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'Twoimi ulubionymi newsletterami'],
    },
    problem: {
      h2: 'Twoje newslettery giną w skrzynce stworzonej do pracy.',
      lead: {
        a: 'Przeciętny profesjonalista wysyła i odbiera ',
        amount: '126 e-maili dziennie',
        b: '',
        guess:
          '. Newslettery lądują na tym samym stosie, a ma je niemal każdy — co najmniej jedną subskrypcję ma ',
        guessAmount: '90% Amerykanów',
        tail: ' Tekst, który sam wybrałeś do czytania, konkuruje więc z fakturami, wątkami i zaproszeniami z kalendarza — i zwykle przegrywa.',
      },
      stats: [
        {
          value: '126',
          label:
            'e-maili przeciętny profesjonalista wysyła i odbiera każdego dnia — to na tym stosie lądują twoje newslettery',
        },
        { value: '90%', label: 'Amerykanów subskrybuje co najmniej jeden newsletter' },
        {
          value: '74%',
          label:
            'czytelników z osobną skrzynką na newslettery uważa je za dobry sposób kontaktu z wydawcą — wobec 46% tych, którzy czytają je w skrzynce głównej',
        },
      ],
      substack: {
        pre: 'A kategoria wciąż rośnie. Sam Substack osiągnął ',
        subs: '8,4 miliona płatnych subskrypcji',
        mid: ' w I kwartale 2026 — wzrost o 68% w jeden rok — a autorzy zarabiają ',
        earn: '$510 milionów',
        post: ' rocznie.',
        tail: ' Tyle dobrego pisania nie trafia się przypadkiem ani nie da się go wykopać ze czwartej strony służbowej skrzynki.',
      },
    },
    how: {
      h2: 'Jak działa Nevarro',
      steps: [
        {
          title: 'Subskrybuj w aplikacji',
          body: 'Dodaj newsletter w kilka sekund, wyszukując i subskrybując bezpośrednio w Nevarro. Każde wydanie trafia automatycznie do Twojej skrzynki do czytania — bez reguł, bez filtrów.',
        },
        {
          title: 'Czytaj bez szumu',
          body: 'Skupiona skrzynka, czysty czytnik i codzienne podsumowanie. Newslettery są oddzielone od poczty służbowej — posortowane według tego, co naprawdę otwierasz, a nie według czasu nadejścia.',
        },
        {
          title: 'I tak zostaje',
          body: 'Codzienne podsumowanie, wypisanie jednym dotknięciem i bieżący widok kosztów subskrypcji — żeby skrzynka pozostała twoja, zamiast po cichu zapełniać się na nowo.',
        },
      ],
    },
    discover: {
      h2: 'I dalej będziesz trafiać na teksty, których sam nigdy byś nie znalazł.',
      sub: 'Nevarro szuka w wyselekcjonowanym katalogu newsletterów, a nie w otwartym internecie, układa je według tego, co czytelnicy naprawdę otwierają, i wciąż pokazuje ci te, które pomijasz.',
      points: [
        {
          title: 'Katalog, nie wyszukiwarka',
          body: 'Setki wyselekcjonowanych newsletterów z prawdziwymi czytelnikami za nimi, więc pierwszy wynik jest wart twojego czasu, a nie tylko najlepiej zoptymalizowany pod zapytanie.',
        },
        {
          title: 'Uporządkowane według tego, co ludzie naprawdę czytają',
          body: 'Trafność i czytelnicy, nie SEO. Zapisz się jednym kliknięciem, a następne wydanie samo trafi do twojej skrzynki do czytania.',
        },
        {
          title: 'Dalej niż to, co już znasz',
          body: 'Dodaj newsletter, a Nevarro podpowie kolejne z tego samego tematu, których jeszcze nie czytasz — twoje czytanie się poszerza, zamiast krążyć wokół trzech znanych nazw.',
        },
      ],
    },
    faq: {
      h2: 'Pytania, odpowiedzi',
      items: [
        {
          q: 'Czy Nevarro czyta moją pocztę?',
          a: 'Nie. Nevarro widzi tylko newslettery, które subskrybujesz przez nas — nigdy Twojej osobistej ani służbowej skrzynki. Twoja główna skrzynka pozostaje całkowicie prywatna.',
        },
        {
          q: 'Czy to tylko folder albo filtr?',
          a: 'Nie. Filtr zostawia newslettery w aplikacji pocztowej, gdzie nadal konkurują z pracą. Nevarro to osobna aplikacja do czytania: subskrybujesz w aplikacji, wydania trafiają prosto do Nevarro zamiast być sortowane po fakcie, a skrzynka jest uporządkowana według tego, co naprawdę otwierasz — z czytnikiem, podsumowaniem i statystykami dla każdego newslettera, czego folder nie zapewni.',
        },
        {
          q: 'Czy przegapię wydania?',
          a: 'Nie. Wszystko nadal przychodzi — po prostu trafia do skupionej przestrzeni do czytania, zamiast konkurować z pocztą służbową. Możesz też otrzymywać codzienne podsumowanie, żeby nic Ci nie umknęło.',
        },
        {
          q: 'Które newslettery działają?',
          a: 'Każdy newsletter dostarczany e-mailem — Substack, beehiiv, Ghost, Kit i zwykłe listy e-mailowe. Wyszukaj i subskrybuj w aplikacji, a wydania przychodzą same. Jeśli dociera e-mailem, Nevarro może go śledzić.',
        },
        {
          q: 'Ile to kosztuje?',
          a: 'Za darmo na start — jedna skrzynka, skupiony widok czytania i przegląd wydatków, bez limitu czasu. Pro to $19/miesiąc (lub $16/miesiąc przy rozliczeniu rocznym) i obejmuje pełen zestaw: wykresy kosztu na przeczytanie, silnik kandydatów do anulowania, mapę cieplną czytania i eksport CSV. 14 dni za darmo, bez karty.',
        },
        {
          q: 'Czy mogę anulować w dowolnym momencie?',
          a: 'Tak. Bez umów, bez zobowiązań. Anuluj w ustawieniach w kilka sekund i eksportuj swoje dane, kiedy tylko chcesz.',
        },
      ],
    },
    cta: {
      h2: 'Daj swoim newsletterom własne miejsce.',
      sub: 'Jedna spokojna skrzynka, czytnik stworzony do długich tekstów i wszystko, co subskrybujesz, w jednym miejscu. Za darmo na start, gotowe w mniej niż minutę.',
      button: 'Pobierz Nevarro za darmo',
      quizPre: 'Jeszcze nie masz pewności? ',
      quizLink: 'Rozwiąż 60-sekundowy quiz →',
    },
    sources: { view: 'Zobacz źródło' },
  },
  tr: {
    social: {
      works: 'Şunlarla çalışır',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'favori bültenleriniz'],
    },
    problem: {
      h2: 'Bültenlerin, iş için kurulmuş bir gelen kutusunda kayboluyor.',
      lead: {
        a: 'Ortalama bir profesyonel günde ',
        amount: '126 e-posta',
        b: ' gönderip alıyor',
        guess:
          '. Bültenler de aynı yığına düşüyor ve neredeyse herkeste var — en az bir aboneliği olanlar ',
        guessAmount: 'Amerikalıların%90’ı',
        tail: ' Böylece okumayı bizzat seçtiğin metin; faturalarla, yazışmalarla ve takvim davetleriyle yarışıyor ve çoğu zaman kaybediyor.',
      },
      stats: [
        {
          value: '126',
          label:
            'ortalama bir profesyonelin her gün gönderip aldığı e-posta — bültenlerinin düştüğü yığın da bu',
        },
        { value: '90%', label: 'Amerikalı en az bir bültene abone' },
        {
          value: '74%',
          label:
            'bültenlere ayrı bir gelen kutusu ayıran okur, bültenleri bir yayıncıdan haber almanın iyi bir yolu olarak görüyor — ana gelen kutusunda okuyanlarda bu oran %46',
        },
      ],
      substack: {
        pre: 'Üstelik kategori büyümeye devam ediyor. Tek başına Substack ',
        subs: '8,4 milyon ücretli aboneliğe',
        mid: ' ulaştı — 2026 ilk çeyreğinde, tek yılda %68 artış — ve yazarlar yılda ',
        earn: '$510 milyon',
        post: ' kazanıyor.',
        tail: ' Bu kadar iyi yazı ne tesadüfen denk gelinir ne de bir iş gelen kutusunun dördüncü sayfasından kazılıp çıkarılır.',
      },
    },
    how: {
      h2: 'Nevarro nasıl çalışır',
      steps: [
        {
          title: 'Uygulamada abone olun',
          body: 'Doğrudan Nevarro içinde arayıp abone olarak saniyeler içinde bir bülten ekleyin. Her sayı otomatik olarak okuma gelen kutunuza düşer — kural yok, filtre yok.',
        },
        {
          title: 'Gürültüsüz okuyun',
          body: 'Odaklı bir gelen kutusu, temiz bir okuyucu ve günlük bir özet. Bültenler iş e-postanızdan ayrı durur — geliş saatine göre değil, gerçekten açtığınıza göre sıralanır.',
        },
        {
          title: 'Ve öyle kalsın',
          body: 'Günlük özet, tek dokunuşla abonelikten çıkma ve aboneliklerinin maliyetine dair sürekli bir görünüm — gelen kutusu sessizce yeniden dolmak yerine senin kalsın diye.',
        },
      ],
    },
    discover: {
      h2: 'Ve kendi başına hiç denk gelmeyeceğin yazıları bulmaya devam edeceksin.',
      sub: 'Nevarro açık web yerine özenle seçilmiş bir bülten kataloğunda arar, onları okurların gerçekten açıp açmadığına göre sıralar ve kaçırdıklarını göstermeye devam eder.',
      points: [
        {
          title: 'Arama motoru değil, katalog',
          body: 'Arkasında gerçek okur kitlesi olan yüzlerce seçilmiş bülten. İlk sonuç, sorguya en iyi uyan değil, zamanına değen şey olur.',
        },
        {
          title: 'İnsanların gerçekten okuduğuna göre sıralanmış',
          body: 'SEO değil, alaka ve okur sayısı. Tek tıkla abone ol, sonraki sayı kendi kendine okuma gelen kutuna düşsün.',
        },
        {
          title: 'Zaten bildiklerinin ötesine',
          body: 'Bir bülten ekle, Nevarro aynı konuda henüz takip etmediklerini önersin. Okuduklarını hep aynı üç isimde dolanmak yerine genişletirsin.',
        },
      ],
    },
    faq: {
      h2: 'Sorular, yanıtlandı',
      items: [
        {
          q: 'Nevarro e-postamı okur mu?',
          a: 'Hayır. Nevarro yalnızca bizim aracılığımızla abone olduğunuz bültenleri görür — asla kişisel veya iş gelen kutunuzu değil. Ana gelen kutunuz tamamen gizli kalır.',
        },
        {
          q: 'Bu sadece bir klasör ya da filtre mi?',
          a: 'Hayır. Filtre bültenleri e-posta uygulamanda bırakır ve işle yarışmaya devam ederler. Nevarro ayrı bir okuma uygulaması: abone olmayı uygulama içinde yaparsın, sayılar sonradan ayıklanmak yerine doğrudan Nevarro’ya teslim edilir ve gelen kutusu gerçekten açtıklarına göre sıralanır — bir klasörün veremeyeceği okuyucu, özet ve bülten bazlı istatistiklerle birlikte.',
        },
        {
          q: 'Sayıları kaçırır mıyım?',
          a: 'Hayır. Her şey yine gelir — sadece iş e-postanızla yarışmak yerine odaklı bir okuma alanına düşer. Hiçbir şeyin kaçmaması için günlük bir özet de alabilirsiniz.',
        },
        {
          q: 'Hangi bültenler çalışır?',
          a: 'E-postayla ulaşan her bülten — Substack, beehiiv, Ghost, Kit ve sıradan e-posta listeleri. Uygulamada arayıp abone olun, sayılar kendiliğinden gelsin. E-postayla ulaşıyorsa, Nevarro takip edebilir.',
        },
        {
          q: 'Maliyeti nedir?',
          a: 'Başlaması ücretsiz — tek gelen kutusu, odaklı okuma görünümü ve harcama özeti, süre sınırı olmadan. Pro aylık $19 (yıllık faturalandırmada aylık $16) ve tüm araçları içerir: okuma başına maliyet grafikleri, iptal adayı motoru, okuma ısı haritası ve CSV dışa aktarma. 14 gün ücretsiz deneme, kredi kartı gerekmez.',
        },
        {
          q: 'İstediğim zaman iptal edebilir miyim?',
          a: 'Evet. Sözleşme yok, bağlılık yok. Ayarlardan saniyeler içinde iptal edin ve verilerinizi istediğiniz zaman dışa aktarın.',
        },
      ],
    },
    cta: {
      h2: 'Bültenlerine kendine ait bir yer ver.',
      sub: 'Sakin bir gelen kutusu, uzun metinler için tasarlanmış bir okuyucu ve abone olduğun her şey tek yerde. Başlaması ücretsiz, bir dakikadan kısa sürede kurulur.',
      button: 'Nevarro’yu ücretsiz edinin',
      quizPre: 'Hâlâ emin değil misiniz? ',
      quizLink: '60 saniyelik testi yapın →',
    },
    sources: { view: 'Kaynağı görüntüle' },
  },
  vi: {
    social: {
      works: 'Hoạt động với',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'các bản tin yêu thích của bạn'],
    },
    problem: {
      h2: 'Bản tin của bạn bị chôn vùi trong hộp thư sinh ra để làm việc.',
      lead: {
        a: 'Một người đi làm trung bình gửi và nhận ',
        amount: '126 email mỗi ngày',
        b: '',
        guess:
          '. Bản tin cũng rơi vào đúng đống đó, và gần như ai cũng có — ít nhất một đăng ký ở ',
        guessAmount: '90% người Mỹ',
        tail: ' Thế là bài viết bạn chủ động chọn đọc phải cạnh tranh với hóa đơn, chuỗi thư và lời mời lịch — và thường thua.',
      },
      stats: [
        {
          value: '126',
          label:
            'email một người đi làm trung bình gửi và nhận mỗi ngày — cũng chính là đống mà bản tin của bạn rơi vào',
        },
        { value: '90%', label: 'người Mỹ đăng ký ít nhất một bản tin' },
        {
          value: '74%',
          label:
            'độc giả có hộp thư riêng cho bản tin xem đây là cách tốt để nghe từ nhà xuất bản — so với 46% những người đọc trong hộp thư chính',
        },
      ],
      substack: {
        pre: 'Và lĩnh vực này vẫn đang lớn lên. Riêng Substack đã đạt ',
        subs: '8,4 triệu lượt đăng ký trả phí',
        mid: ' trong quý 1 năm 2026 — tăng 68% chỉ trong một năm — với các tác giả kiếm được ',
        earn: '$510 triệu',
        post: ' mỗi năm.',
        tail: ' Nhiều bài viết hay đến vậy không phải thứ ai cũng tình cờ gặp, hay đào được từ trang bốn của hộp thư công việc.',
      },
    },
    how: {
      h2: 'Nevarro hoạt động thế nào',
      steps: [
        {
          title: 'Đăng ký trong ứng dụng',
          body: 'Thêm một bản tin trong vài giây bằng cách tìm và đăng ký ngay trong Nevarro. Mỗi số tự động đến hộp thư đọc của bạn — không quy tắc, không bộ lọc.',
        },
        {
          title: 'Đọc không ồn ào',
          body: 'Một hộp thư tập trung, một trình đọc gọn gàng và bản tóm tắt hằng ngày. Bản tin nằm tách biệt với email công việc — sắp xếp theo những gì bạn thực sự mở, không phải theo thời gian đến.',
        },
        {
          title: 'Và giữ được như vậy',
          body: 'Bản tóm tắt hằng ngày, hủy đăng ký chỉ một chạm, và một góc nhìn liên tục về chi phí các đăng ký — để hộp thư vẫn là của bạn thay vì lặng lẽ đầy trở lại.',
        },
      ],
    },
    discover: {
      h2: 'Và bạn sẽ tiếp tục gặp những bài viết mà một mình bạn sẽ không bao giờ tìm ra.',
      sub: 'Nevarro tìm trong một danh mục bản tin được tuyển chọn thay vì web mở, sắp xếp theo thứ người đọc thực sự mở, và liên tục chỉ cho bạn những thứ đang bỏ lỡ.',
      points: [
        {
          title: 'Một danh mục, không phải máy tìm kiếm',
          body: 'Hàng trăm bản tin được tuyển chọn với lượng người đọc thật phía sau, nên kết quả đầu tiên là thứ xứng đáng với thời gian của bạn, không phải thứ tối ưu tốt nhất cho truy vấn.',
        },
        {
          title: 'Sắp xếp theo thứ người ta thực sự đọc',
          body: 'Độ liên quan và người đọc, không phải SEO. Đăng ký bằng một cú nhấp và số tiếp theo tự đến hộp thư đọc của bạn.',
        },
        {
          title: 'Vượt ra ngoài những gì bạn đã biết',
          body: 'Thêm một bản tin và Nevarro gợi ý thêm về cùng chủ đề mà bạn chưa theo, để việc đọc mở rộng ra thay vì quay quanh ba cái tên ban đầu.',
        },
      ],
    },
    faq: {
      h2: 'Câu hỏi, đã giải đáp',
      items: [
        {
          q: 'Nevarro có đọc email của tôi không?',
          a: 'Không. Nevarro chỉ thấy các bản tin bạn đăng ký thông qua chúng tôi — không bao giờ là hộp thư cá nhân hay công việc của bạn. Hộp thư chính của bạn hoàn toàn riêng tư.',
        },
        {
          q: 'Đây chỉ là một thư mục hay bộ lọc thôi phải không?',
          a: 'Không. Bộ lọc vẫn để bản tin nằm trong ứng dụng email của bạn, tiếp tục cạnh tranh với công việc. Nevarro là một ứng dụng đọc riêng: bạn đăng ký ngay trong ứng dụng, các số được gửi thẳng tới Nevarro thay vì phân loại sau, và hộp thư được sắp theo thứ bạn thực sự mở — kèm trình đọc, bản tóm tắt và thống kê theo từng bản tin mà một thư mục không thể có.',
        },
        {
          q: 'Tôi có bỏ lỡ số nào không?',
          a: 'Không. Mọi thứ vẫn đến — chỉ là vào một không gian đọc tập trung thay vì tranh giành với email công việc. Bạn cũng có thể nhận bản tóm tắt hằng ngày để không bỏ sót điều gì.',
        },
        {
          q: 'Những bản tin nào hoạt động?',
          a: 'Mọi bản tin gửi qua email — Substack, beehiiv, Ghost, Kit và các danh sách email thông thường. Tìm và đăng ký trong ứng dụng, các số sẽ tự đến. Nếu gửi qua email, Nevarro có thể theo dõi.',
        },
        {
          q: 'Chi phí là bao nhiêu?',
          a: 'Miễn phí để bắt đầu — một hộp thư, chế độ đọc tập trung và tổng quan chi tiêu, không giới hạn thời gian. Pro là $19/tháng (hoặc $16/tháng khi thanh toán theo năm) với trọn bộ công cụ: biểu đồ chi phí mỗi lần đọc, công cụ gợi ý hủy, bản đồ nhiệt thói quen đọc và xuất CSV. Dùng thử miễn phí 14 ngày, không cần thẻ tín dụng.',
        },
        {
          q: 'Tôi có thể hủy bất cứ lúc nào không?',
          a: 'Có. Không hợp đồng, không ràng buộc. Hủy trong phần cài đặt chỉ trong vài giây và xuất dữ liệu bất cứ khi nào bạn muốn.',
        },
      ],
    },
    cta: {
      h2: 'Cho bản tin của bạn một mái nhà riêng.',
      sub: 'Một hộp thư yên tĩnh, một trình đọc dành cho bài dài, và mọi thứ bạn đăng ký ở cùng một nơi. Miễn phí để bắt đầu, cài đặt trong chưa đầy một phút.',
      button: 'Nhận Nevarro miễn phí',
      quizPre: 'Vẫn chưa chắc? ',
      quizLink: 'Làm bài kiểm tra 60 giây →',
    },
    sources: { view: 'Xem nguồn' },
  },
  id: {
    social: {
      works: 'Bekerja dengan',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'newsletter favorit Anda'],
    },
    problem: {
      h2: 'Buletinmu terkubur di kotak masuk yang dibuat untuk bekerja.',
      lead: {
        a: 'Rata-rata pekerja profesional mengirim dan menerima ',
        amount: '126 email sehari',
        b: '',
        guess:
          '. Buletin jatuh ke tumpukan yang sama, dan hampir semua orang punya — setidaknya satu langganan pada ',
        guessAmount: '90% orang Amerika',
        tail: ' Jadi tulisan yang justru kamu pilih untuk dibaca harus bersaing dengan tagihan, utas email, dan undangan kalender — dan biasanya kalah.',
      },
      stats: [
        {
          value: '126',
          label:
            'email yang dikirim dan diterima rata-rata pekerja profesional setiap hari — tumpukan tempat buletinmu mendarat',
        },
        { value: '90%', label: 'orang Amerika berlangganan setidaknya satu buletin' },
        {
          value: '74%',
          label:
            'pembaca dengan kotak masuk khusus buletin menilai buletin cara yang baik untuk mendengar dari penerbit — dibanding 46% yang membacanya di kotak masuk utama',
        },
      ],
      substack: {
        pre: 'Dan kategorinya terus tumbuh. Substack saja mencapai ',
        subs: '8,4 juta langganan berbayar',
        mid: ' pada kuartal pertama 2026 — naik 68% dalam satu tahun — dengan penulis yang menghasilkan ',
        earn: '$510 juta',
        post: ' per tahun.',
        tail: ' Tulisan sebanyak itu bukan sesuatu yang orang temukan secara kebetulan, atau gali dari halaman empat kotak masuk kerja.',
      },
    },
    how: {
      h2: 'Cara kerja Nevarro',
      steps: [
        {
          title: 'Berlangganan di aplikasi',
          body: 'Tambahkan newsletter dalam hitungan detik dengan mencari dan berlangganan langsung di Nevarro. Setiap edisi otomatis masuk ke kotak baca Anda — tanpa aturan, tanpa filter.',
        },
        {
          title: 'Membaca tanpa gangguan',
          body: 'Kotak masuk yang fokus, pembaca yang bersih, dan ringkasan harian. Newsletter terpisah dari email kerja Anda — diurutkan menurut yang benar-benar Anda buka, bukan waktu kedatangan.',
        },
        {
          title: 'Dan tetap begitu',
          body: 'Ringkasan harian, berhenti berlangganan sekali ketuk, dan tampilan berjalan tentang biaya langgananmu — agar kotak masuk tetap milikmu, bukan diam-diam penuh lagi.',
        },
      ],
    },
    discover: {
      h2: 'Dan kamu akan terus menemukan tulisan yang sendirian takkan pernah kamu temui.',
      sub: 'Nevarro mencari di katalog buletin terkurasi, bukan di web terbuka, mengurutkannya berdasarkan yang benar-benar dibuka pembaca, dan terus menunjukkan yang kamu lewatkan.',
      points: [
        {
          title: 'Sebuah katalog, bukan mesin pencari',
          body: 'Ratusan buletin terkurasi dengan pembaca nyata di belakangnya, jadi hasil pertama adalah sesuatu yang layak diberi waktu, bukan yang paling dioptimalkan untuk kata kunci.',
        },
        {
          title: 'Diurutkan berdasarkan yang benar-benar dibaca orang',
          body: 'Relevansi dan pembaca, bukan SEO. Berlangganan sekali klik dan edisi berikutnya datang sendiri ke kotak masuk bacaanmu.',
        },
        {
          title: 'Melampaui yang sudah kamu tahu',
          body: 'Tambahkan satu buletin dan Nevarro menyarankan yang lain pada topik sama yang belum kamu ikuti, supaya bacaanmu meluas alih-alih berputar di tiga nama yang sama.',
        },
      ],
    },
    faq: {
      h2: 'Pertanyaan, dijawab',
      items: [
        {
          q: 'Apakah Nevarro membaca email saya?',
          a: 'Tidak. Nevarro hanya melihat newsletter yang Anda langgani melalui kami — tidak pernah kotak masuk pribadi atau kerja Anda. Kotak masuk utama Anda tetap sepenuhnya privat.',
        },
        {
          q: 'Apakah ini cuma folder atau filter?',
          a: 'Bukan. Filter tetap meninggalkan buletin di aplikasi emailmu, masih bersaing dengan pekerjaan. Nevarro adalah aplikasi baca terpisah: kamu berlangganan di dalam aplikasi, tiap edisi dikirim ke Nevarro alih-alih disortir belakangan, dan kotak masuk diurutkan berdasarkan yang benar-benar kamu buka — dengan pembaca, ringkasan, dan statistik per buletin yang tak bisa diberikan sebuah folder.',
        },
        {
          q: 'Apakah saya akan melewatkan edisi?',
          a: 'Tidak. Semuanya tetap datang — hanya masuk ke ruang baca yang fokus alih-alih bersaing dengan email kerja Anda. Anda juga bisa mendapatkan ringkasan harian agar tidak ada yang terlewat.',
        },
        {
          q: 'Newsletter mana yang didukung?',
          a: 'Setiap newsletter yang dikirim lewat email — Substack, beehiiv, Ghost, Kit, dan milis biasa. Cari dan berlangganan di aplikasi, dan edisinya datang sendiri. Jika dikirim lewat email, Nevarro bisa melacaknya.',
        },
        {
          q: 'Berapa biayanya?',
          a: 'Gratis untuk memulai — satu kotak masuk, tampilan baca yang fokus, dan ikhtisar pengeluaran, tanpa batas waktu. Pro $19/bulan (atau $16/bulan jika ditagih tahunan) untuk seluruh perangkatnya: grafik biaya per bacaan, mesin kandidat pembatalan, peta panas kebiasaan baca, dan ekspor CSV. Uji coba gratis 14 hari, tanpa kartu kredit.',
        },
        {
          q: 'Bisakah saya membatalkan kapan saja?',
          a: 'Ya. Tanpa kontrak, tanpa keterikatan. Batalkan dari pengaturan dalam hitungan detik dan ekspor data Anda kapan pun Anda mau.',
        },
      ],
    },
    cta: {
      h2: 'Beri buletinmu rumahnya sendiri.',
      sub: 'Satu kotak masuk yang tenang, pembaca yang dibuat untuk tulisan panjang, dan semua langgananmu di satu tempat. Gratis untuk memulai, siap dalam kurang dari semenit.',
      button: 'Dapatkan Nevarro gratis',
      quizPre: 'Masih belum yakin? ',
      quizLink: 'Ikuti kuis 60 detik →',
    },
    sources: { view: 'Lihat sumber' },
  },
  cs: {
    social: {
      works: 'Funguje s',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'vaše oblíbené newslettery'],
    },
    problem: {
      h2: 'Tvoje newslettery se ztrácejí ve schránce postavené pro práci.',
      lead: {
        a: 'Průměrný profesionál odešle a přijme ',
        amount: '126 e-mailů denně',
        b: '',
        guess:
          '. Newslettery padají na stejnou hromadu a má je skoro každý — alespoň jeden odběr má ',
        guessAmount: '90% Američanů',
        tail: ' Text, který sis sám vybral ke čtení, tak soupeří s fakturami, vlákny a pozvánkami do kalendáře — a většinou prohrává.',
      },
      stats: [
        {
          value: '126',
          label:
            'e-mailů odešle a přijme průměrný profesionál každý den — na této hromadě končí i tvoje newslettery',
        },
        { value: '90%', label: 'Američanů odebírá alespoň jeden newsletter' },
        {
          value: '74%',
          label:
            'čtenářů s vyhrazenou schránkou na newslettery je považuje za dobrý způsob, jak slyšet vydavatele — oproti 46 % těch, kdo je čtou v hlavní schránce',
        },
      ],
      substack: {
        pre: 'A kategorie dál roste. Samotný Substack dosáhl ',
        subs: '8,4 milionu placených předplatných',
        mid: ' v 1. čtvrtletí 2026 — nárůst o 68 % za jediný rok — přičemž autoři vydělávají ',
        earn: '$510 milionů',
        post: ' ročně.',
        tail: ' Tolik dobrého psaní člověk náhodou nenajde — a už vůbec ne na čtvrté stránce pracovní schránky.',
      },
    },
    how: {
      h2: 'Jak Nevarro funguje',
      steps: [
        {
          title: 'Předplaťte si v aplikaci',
          body: 'Přidejte newsletter během několika sekund vyhledáním a předplacením přímo v Nevarro. Každé vydání automaticky přistane ve vaší čtecí schránce — žádná pravidla, žádné filtry.',
        },
        {
          title: 'Čtěte bez šumu',
          body: 'Soustředěná schránka, čistá čtečka a denní souhrn. Newslettery žijí odděleně od pracovního e-mailu — seřazené podle toho, co skutečně otvíráte, ne podle času doručení.',
        },
        {
          title: 'A tak to zůstane',
          body: 'Denní přehled, odhlášení jedním klepnutím a průběžný pohled na to, kolik tvoje odběry stojí — aby schránka zůstala tvoje, místo aby se potichu zaplnila znovu.',
        },
      ],
    },
    discover: {
      h2: 'A dál budeš narážet na texty, na které bys sám nikdy nepřišel.',
      sub: 'Nevarro hledá v kurátorovaném katalogu newsletterů, ne na otevřeném webu, řadí je podle toho, co čtenáři skutečně otevírají, a pořád ti ukazuje ty, které ti chybí.',
      points: [
        {
          title: 'Katalog, ne vyhledávač',
          body: 'Stovky kurátorovaných newsletterů se skutečnou čtenářskou základnou, takže první výsledek stojí za tvůj čas místo toho, aby byl jen nejlépe optimalizovaný na dotaz.',
        },
        {
          title: 'Seřazené podle toho, co lidi opravdu čtou',
          body: 'Relevance a čtenáři, ne SEO. Přihlas se jedním kliknutím a další číslo ti samo přijde do čtecí schránky.',
        },
        {
          title: 'Dál než to, co už znáš',
          body: 'Přidej newsletter a Nevarro navrhne další na stejné téma, které ještě nečteš — tvoje čtení se rozšíří, místo aby kroužilo kolem tří známých jmen.',
        },
      ],
    },
    faq: {
      h2: 'Otázky, zodpovězeno',
      items: [
        {
          q: 'Čte Nevarro můj e-mail?',
          a: 'Ne. Nevarro vidí pouze newslettery, které si přes nás předplatíte — nikdy vaši osobní ani pracovní schránku. Vaše hlavní schránka zůstává zcela soukromá.',
        },
        {
          q: 'Není to jen složka nebo filtr?',
          a: 'Není. Filtr nechá newslettery v tvé poštovní aplikaci, kde dál soupeří s prací. Nevarro je samostatná čtecí aplikace: odebíráš přímo v ní, jednotlivá čísla se doručují do Nevarra místo dodatečného třídění a schránka je seřazená podle toho, co skutečně otevíráš — se čtečkou, přehledem a statistikami pro každý newsletter, což složka nedokáže.',
        },
        {
          q: 'Přijdu o nějaká vydání?',
          a: 'Ne. Vše stále přichází — jen to přistane v soustředěném prostoru pro čtení místo soupeření s pracovním e-mailem. Můžete také dostávat denní souhrn, aby vám nic neuniklo.',
        },
        {
          q: 'Které newslettery fungují?',
          a: 'Každý newsletter doručovaný e-mailem — Substack, beehiiv, Ghost, Kit i běžné e-mailové seznamy. Vyhledejte a předplaťte v aplikaci a vydání přicházejí sama. Pokud přichází e-mailem, Nevarro ho dokáže sledovat.',
        },
        {
          q: 'Kolik to stojí?',
          a: 'Zdarma na začátek — jedna schránka, soustředěné zobrazení pro čtení a přehled výdajů, bez časového omezení. Pro stojí $19/měsíc (nebo $16/měsíc při roční platbě) a obsahuje celou výbavu: grafy nákladů na přečtení, engine kandidátů na zrušení, heatmapu čtení a export do CSV. 14 dní zdarma, bez platební karty.',
        },
        {
          q: 'Mohu kdykoli zrušit?',
          a: 'Ano. Žádné smlouvy, žádné závazky. Zrušte v nastavení během několika sekund a exportujte svá data, kdykoli budete chtít.',
        },
      ],
    },
    cta: {
      h2: 'Dej svým newsletterům vlastní domov.',
      sub: 'Jedna klidná schránka, čtečka stvořená pro dlouhé texty a všechno, co odebíráš, na jednom místě. Zdarma na začátek, hotovo do minuty.',
      button: 'Získat Nevarro zdarma',
      quizPre: 'Ještě si nejste jistí? ',
      quizLink: 'Vyplňte 60sekundový kvíz →',
    },
    sources: { view: 'Zobrazit zdroj' },
  },
  el: {
    social: {
      works: 'Λειτουργεί με',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'τα αγαπημένα σας newsletter'],
    },
    problem: {
      h2: 'Τα newsletters σου είναι θαμμένα σε ένα εισερχόμενο φτιαγμένο για δουλειά.',
      lead: {
        a: 'Ο μέσος επαγγελματίας στέλνει και λαμβάνει ',
        amount: '126 email την ημέρα',
        b: '',
        guess:
          '. Τα newsletters καταλήγουν στον ίδιο σωρό, και σχεδόν όλοι έχουν κάποιο — τουλάχιστον μία συνδρομή έχει το ',
        guessAmount: '90% των Αμερικανών',
        tail: ' Έτσι το κείμενο που διάλεξες ο ίδιος να διαβάσεις ανταγωνίζεται τιμολόγια, συζητήσεις και προσκλήσεις ημερολογίου — και συνήθως χάνει.',
      },
      stats: [
        {
          value: '126',
          label:
            'email στέλνει και λαμβάνει ο μέσος επαγγελματίας κάθε μέρα — στον ίδιο σωρό καταλήγουν και τα newsletters σου',
        },
        { value: '90%', label: 'των Αμερικανών είναι εγγεγραμμένοι σε τουλάχιστον ένα newsletter' },
        {
          value: '74%',
          label:
            'των αναγνωστών με ξεχωριστό εισερχόμενο για newsletters τα θεωρεί καλό τρόπο επικοινωνίας με έναν εκδότη — έναντι 46% όσων τα διαβάζουν στο κύριο εισερχόμενο',
        },
      ],
      substack: {
        pre: 'Και η κατηγορία συνεχίζει να μεγαλώνει. Μόνο το Substack έφτασε ',
        subs: '8,4 εκατομμύρια επί πληρωμή συνδρομές',
        mid: ' το πρώτο τρίμηνο του 2026 — αύξηση 68% σε έναν μόνο χρόνο — με τους συγγραφείς να κερδίζουν ',
        earn: '$510 εκατομμύρια',
        post: ' ετησίως.',
        tail: ' Τόσο καλό γράψιμο δεν το πετυχαίνει κανείς τυχαία, ούτε το ξεθάβει από την τέταρτη σελίδα ενός εργασιακού εισερχομένου.',
      },
    },
    how: {
      h2: 'Πώς λειτουργεί το Nevarro',
      steps: [
        {
          title: 'Εγγραφείτε στην εφαρμογή',
          body: 'Προσθέστε ένα newsletter σε δευτερόλεπτα αναζητώντας και εγγραφόμενοι μέσα στο Nevarro. Κάθε τεύχος καταλήγει αυτόματα στα εισερχόμενα ανάγνωσής σας — χωρίς κανόνες, χωρίς φίλτρα.',
        },
        {
          title: 'Διαβάστε χωρίς θόρυβο',
          body: 'Ένα εστιασμένο εισερχόμενο, ένας καθαρός αναγνώστης και μια καθημερινή σύνοψη. Τα newsletter ζουν ξεχωριστά από το εργασιακό σας email — ταξινομημένα με βάση αυτά που πραγματικά ανοίγετε, όχι τον χρόνο άφιξης.',
        },
        {
          title: 'Και έτσι παραμένει',
          body: 'Καθημερινή σύνοψη, διαγραφή με ένα άγγιγμα και μια συνεχής εικόνα του τι κοστίζουν οι συνδρομές σου — ώστε το εισερχόμενο να παραμένει δικό σου αντί να ξαναγεμίζει αθόρυβα.',
        },
      ],
    },
    discover: {
      h2: 'Και θα συνεχίσεις να βρίσκεις κείμενα που μόνος σου δεν θα είχες συναντήσει ποτέ.',
      sub: 'Το Nevarro ψάχνει σε έναν επιμελημένο κατάλογο newsletters αντί στον ανοιχτό ιστό, τα ταξινομεί με βάση αυτά που οι αναγνώστες πραγματικά ανοίγουν και συνεχίζει να σου δείχνει όσα σου λείπουν.',
      points: [
        {
          title: 'Κατάλογος, όχι μηχανή αναζήτησης',
          body: 'Εκατοντάδες επιμελημένα newsletters με πραγματικό αναγνωστικό κοινό από πίσω, ώστε το πρώτο αποτέλεσμα να αξίζει τον χρόνο σου και να μην είναι απλώς ό,τι κατατάχθηκε καλύτερα.',
        },
        {
          title: 'Ταξινομημένα με βάση αυτά που όντως διαβάζονται',
          body: 'Συνάφεια και αναγνώστες, όχι SEO. Κάνε συνδρομή με ένα κλικ και το επόμενο τεύχος φτάνει μόνο του στο εισερχόμενο ανάγνωσής σου.',
        },
        {
          title: 'Πιο πέρα από όσα ήδη ξέρεις',
          body: 'Πρόσθεσε ένα newsletter και το Nevarro προτείνει κι άλλα στο ίδιο θέμα που δεν παρακολουθείς ακόμη, ώστε η ανάγνωσή σου να ανοίγει αντί να γυρίζει γύρω από τα ίδια τρία ονόματα.',
        },
      ],
    },
    faq: {
      h2: 'Ερωτήσεις, απαντήθηκαν',
      items: [
        {
          q: 'Διαβάζει το Nevarro το email μου;',
          a: 'Όχι. Το Nevarro βλέπει μόνο τα newsletter στα οποία εγγράφεστε μέσω εμάς — ποτέ το προσωπικό ή εργασιακό σας εισερχόμενο. Το κύριο εισερχόμενό σας παραμένει εντελώς ιδιωτικό.',
        },
        {
          q: 'Είναι απλώς ένας φάκελος ή ένα φίλτρο;',
          a: 'Όχι. Ένα φίλτρο αφήνει τα newsletters στην εφαρμογή αλληλογραφίας σου, όπου συνεχίζουν να ανταγωνίζονται τη δουλειά. Το Nevarro είναι ξεχωριστή εφαρμογή ανάγνωσης: εγγράφεσαι μέσα στην εφαρμογή, τα τεύχη παραδίδονται στο Nevarro αντί να ταξινομούνται εκ των υστέρων, και το εισερχόμενο είναι ταξινομημένο με βάση αυτά που πραγματικά ανοίγεις — με αναγνώστη, σύνοψη και στατιστικά ανά newsletter που δεν μπορεί να δώσει ένας φάκελος.',
        },
        {
          q: 'Θα χάσω τεύχη;',
          a: 'Όχι. Όλα εξακολουθούν να έρχονται — απλώς καταλήγουν σε έναν εστιασμένο χώρο ανάγνωσης αντί να ανταγωνίζονται το εργασιακό σας email. Μπορείτε επίσης να λαμβάνετε μια καθημερινή σύνοψη ώστε να μη σας ξεφεύγει τίποτα.',
        },
        {
          q: 'Ποια newsletter λειτουργούν;',
          a: 'Κάθε newsletter που παραδίδεται με email — Substack, beehiiv, Ghost, Kit και απλές λίστες email. Αναζητήστε και εγγραφείτε στην εφαρμογή και τα τεύχη έρχονται μόνα τους. Αν παραδίδεται με email, το Nevarro μπορεί να το παρακολουθήσει.',
        },
        {
          q: 'Πόσο κοστίζει;',
          a: 'Δωρεάν για αρχή — ένα εισερχόμενο, η εστιασμένη προβολή ανάγνωσης και μια επισκόπηση δαπανών, χωρίς χρονικό όριο. Το Pro κοστίζει $19/μήνα (ή $16/μήνα με ετήσια χρέωση) και περιλαμβάνει όλα τα εργαλεία: γραφήματα κόστους ανά ανάγνωση, μηχανή υποψηφίων για ακύρωση, θερμικό χάρτη ανάγνωσης και εξαγωγή CSV. Δωρεάν δοκιμή 14 ημερών, χωρίς πιστωτική κάρτα.',
        },
        {
          q: 'Μπορώ να ακυρώσω οποτεδήποτε;',
          a: 'Ναι. Χωρίς συμβόλαια, χωρίς δέσμευση. Ακυρώστε από τις ρυθμίσεις σε δευτερόλεπτα και εξάγετε τα δεδομένα σας όποτε θέλετε.',
        },
      ],
    },
    cta: {
      h2: 'Δώσε στα newsletters σου δικό τους σπίτι.',
      sub: 'Ένα ήρεμο εισερχόμενο, ένας αναγνώστης φτιαγμένος για μεγάλα κείμενα και όλα όσα παρακολουθείς σε ένα μέρος. Δωρεάν για αρχή, έτοιμο σε λιγότερο από ένα λεπτό.',
      button: 'Αποκτήστε το Nevarro δωρεάν',
      quizPre: 'Δεν είστε ακόμη σίγουροι; ',
      quizLink: 'Κάντε το κουίζ 60 δευτερολέπτων →',
    },
    sources: { view: 'Προβολή πηγής' },
  },
  sv: {
    social: {
      works: 'Fungerar med',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'dina favoritnyhetsbrev'],
    },
    problem: {
      h2: 'Dina nyhetsbrev är begravda i en inkorg byggd för jobb.',
      lead: {
        a: 'En genomsnittlig yrkesperson skickar och tar emot ',
        amount: '126 mejl om dagen',
        b: '',
        guess:
          '. Nyhetsbrev hamnar i samma hög, och nästan alla har några — minst en prenumeration har ',
        guessAmount: '90% av amerikanerna',
        tail: ' Texten du själv valde att läsa tävlar alltså med fakturor, trådar och kalenderinbjudningar — och förlorar oftast.',
      },
      stats: [
        {
          value: '126',
          label:
            'mejl skickar och tar en genomsnittlig yrkesperson emot varje dag — högen där dina nyhetsbrev hamnar',
        },
        { value: '90%', label: 'av amerikanerna prenumererar på minst ett nyhetsbrev' },
        {
          value: '74%',
          label:
            'av läsarna med en egen nyhetsbrevsinkorg tycker att nyhetsbrev är ett bra sätt att höra från en utgivare — mot 46 % av dem som läser i huvudinkorgen',
        },
      ],
      substack: {
        pre: 'Och kategorin fortsätter växa. Bara Substack nådde ',
        subs: '8,4 miljoner betalda prenumerationer',
        mid: ' under första kvartalet 2026 — upp 68 % på ett enda år — med skribenter som tjänar ',
        earn: '$510 miljoner',
        post: ' per år.',
        tail: ' Så mycket bra skrivande stöter ingen på av en slump, och gräver definitivt inte fram från sida fyra i en jobbinkorg.',
      },
    },
    how: {
      h2: 'Så fungerar Nevarro',
      steps: [
        {
          title: 'Prenumerera i appen',
          body: 'Lägg till ett nyhetsbrev på några sekunder genom att söka och prenumerera direkt i Nevarro. Varje utgåva hamnar automatiskt i din läsinkorg — inga regler, inga filter.',
        },
        {
          title: 'Läs utan brus',
          body: 'En fokuserad inkorg, en ren läsare och en daglig sammanfattning. Nyhetsbrev lever separat från din jobbmejl — sorterade efter vad du faktiskt öppnar, inte ankomsttid.',
        },
        {
          title: 'Och det förblir så',
          body: 'En daglig sammanfattning, avprenumeration med ett tryck och en löpande bild av vad dina prenumerationer kostar — så att inkorgen förblir din i stället för att tyst fyllas på igen.',
        },
      ],
    },
    discover: {
      h2: 'Och du fortsätter hitta texter du aldrig hade stött på själv.',
      sub: 'Nevarro söker i en kurerad katalog av nyhetsbrev i stället för det öppna webben, sorterar dem efter vad läsare faktiskt öppnar och fortsätter peka ut dem du missar.',
      points: [
        {
          title: 'En katalog, inte en sökmotor',
          body: 'Hundratals kurerade nyhetsbrev med verkliga läsare bakom sig, så det första resultatet är värt din tid i stället för att bara vara det som rankade bäst på frågan.',
        },
        {
          title: 'Sorterade efter vad folk faktiskt läser',
          body: 'Relevans och läsare, inte SEO. Prenumerera med ett klick och nästa nummer landar av sig självt i din läsinkorg.',
        },
        {
          title: 'Förbi det du redan känner till',
          body: 'Lägg till ett nyhetsbrev och Nevarro föreslår fler i samma ämne som du inte följer än, så att din läsning breddas i stället för att kretsa kring samma tre namn.',
        },
      ],
    },
    faq: {
      h2: 'Frågor, besvarade',
      items: [
        {
          q: 'Läser Nevarro min mejl?',
          a: 'Nej. Nevarro ser bara de nyhetsbrev du prenumererar på via oss — aldrig din personliga inkorg eller jobbinkorg. Din huvudinkorg förblir helt privat.',
        },
        {
          q: 'Är det bara en mapp eller ett filter?',
          a: 'Nej. Ett filter lämnar kvar nyhetsbreven i din mejlapp, där de fortsätter tävla med jobbet. Nevarro är en separat läsapp: du prenumererar i appen, utgåvor levereras till Nevarro i stället för att sorteras i efterhand, och inkorgen är ordnad efter vad du faktiskt öppnar — med läsare, sammanfattning och statistik per nyhetsbrev som en mapp inte kan ge.',
        },
        {
          q: 'Missar jag utgåvor?',
          a: 'Nej. Allt kommer fortfarande fram — det hamnar bara i ett fokuserat läsutrymme istället för att konkurrera med din jobbmejl. Du kan också få en daglig sammanfattning så att inget slinker igenom.',
        },
        {
          q: 'Vilka nyhetsbrev fungerar?',
          a: 'Varje nyhetsbrev som levereras via mejl — Substack, beehiiv, Ghost, Kit och vanliga e-postlistor. Sök och prenumerera i appen så kommer utgåvorna av sig själva. Levereras det via mejl kan Nevarro spåra det.',
        },
        {
          q: 'Vad kostar det?',
          a: 'Gratis att börja — en inkorg, den fokuserade läsvyn och en utgiftsöversikt, utan tidsgräns. Pro kostar $19/månad (eller $16/månad vid årsvis fakturering) för hela verktygslådan: diagram över kostnad per läsning, motorn för uppsägningskandidater, läsheatmappen och CSV-export. 14 dagars gratis provperiod, inget kort behövs.',
        },
        {
          q: 'Kan jag säga upp när som helst?',
          a: 'Ja. Inga kontrakt, ingen bindning. Säg upp i inställningarna på några sekunder och exportera dina data när du vill.',
        },
      ],
    },
    cta: {
      h2: 'Ge dina nyhetsbrev ett eget hem.',
      sub: 'En lugn inkorg, en läsare byggd för långa texter och allt du prenumererar på på ett ställe. Gratis att börja, klart på under en minut.',
      button: 'Skaffa Nevarro gratis',
      quizPre: 'Fortfarande osäker? ',
      quizLink: 'Gör quizet på 60 sekunder →',
    },
    sources: { view: 'Visa källa' },
  },
  uk: {
    social: {
      works: 'Працює з',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'вашими улюбленими розсилками'],
    },
    problem: {
      h2: 'Ваші розсилки поховані у скриньці, створеній для роботи.',
      lead: {
        a: 'Пересічний фахівець надсилає й отримує ',
        amount: '126 листів на день',
        b: '',
        guess:
          '. Розсилки потрапляють у ту саму купу, і вони є майже в усіх — щонайменше одна підписка у ',
        guessAmount: '90% американців',
        tail: ' Тож текст, який ви самі обрали читати, змагається з рахунками, листуванням і запрошеннями в календар — і зазвичай програє.',
      },
      stats: [
        {
          value: '126',
          label:
            'листів пересічний фахівець надсилає й отримує щодня — саме в цю купу потрапляють ваші розсилки',
        },
        { value: '90%', label: 'американців підписані щонайменше на одну розсилку' },
        {
          value: '74%',
          label:
            'читачів з окремою скринькою для розсилок вважають їх добрим способом чути видавця — проти 46 % тих, хто читає їх в основній скриньці',
        },
      ],
      substack: {
        pre: 'І категорія й далі зростає. Лише Substack досяг ',
        subs: '8,4 мільйона платних підписок',
        mid: ' у першому кварталі 2026 року — зростання на 68% за один рік — а автори заробляють ',
        earn: '$510 мільйонів',
        post: ' щороку.',
        tail: ' Стільки хороших текстів не знайти випадково — і вже точно не викопати з четвертої сторінки робочої пошти.',
      },
    },
    how: {
      h2: 'Як працює Nevarro',
      steps: [
        {
          title: 'Підпишіться в застосунку',
          body: 'Додайте розсилку за секунди, знайшовши й підписавшись прямо в Nevarro. Кожен випуск автоматично потрапляє у вашу скриньку для читання — без правил і фільтрів.',
        },
        {
          title: 'Читайте без шуму',
          body: 'Зосереджена скринька, чиста читалка та щоденний огляд. Розсилки живуть окремо від робочої пошти — упорядковані за тим, що ви справді відкриваєте, а не за часом надходження.',
        },
        {
          title: 'І так і залишається',
          body: 'Щоденний огляд, відписка одним дотиком і постійна картина того, скільки коштують ваші підписки — щоб скринька залишалася вашою, а не наповнювалася знову.',
        },
      ],
    },
    discover: {
      h2: 'І ви й далі знаходитимете тексти, на які самі б не натрапили.',
      sub: 'Nevarro шукає у відібраному каталозі розсилок, а не в відкритому інтернеті, впорядковує їх за тим, що читачі справді відкривають, і далі показує те, що ви пропускаєте.',
      points: [
        {
          title: 'Каталог, а не пошуковик',
          body: 'Сотні відібраних розсилок із справжньою читацькою базою, тож перший результат вартий вашого часу, а не просто найкраще оптимізований під запит.',
        },
        {
          title: 'Впорядковані за тим, що справді читають',
          body: 'Релевантність і читачі, а не SEO. Підпишіться одним кліком — наступний випуск сам прийде до вашої читацької скриньки.',
        },
        {
          title: 'Далі за те, що ви вже знаєте',
          body: 'Додайте розсилку, і Nevarro запропонує інші на ту саму тему, які ви ще не читаєте: коло читання ширшає, а не крутиться навколо трьох знайомих імен.',
        },
      ],
    },
    faq: {
      h2: 'Запитання та відповіді',
      items: [
        {
          q: 'Чи читає Nevarro мою пошту?',
          a: 'Ні. Nevarro бачить лише ті розсилки, на які ви підписалися через нас — ніколи вашу особисту чи робочу скриньку. Ваша основна скринька залишається повністю приватною.',
        },
        {
          q: 'Це просто папка чи фільтр?',
          a: 'Ні. Фільтр залишає розсилки у поштовому застосунку, де вони й далі змагаються з роботою. Nevarro — окремий застосунок для читання: ви підписуєтеся в ньому, випуски доставляються до Nevarro, а не сортуються заднім числом, і скринька впорядкована за тим, що ви справді відкриваєте — з читалкою, оглядом і статистикою за кожною розсилкою, чого папка дати не може.',
        },
        {
          q: 'Чи пропускатиму випуски?',
          a: 'Ні. Усе так само надходить — просто у зосереджений простір для читання, а не в конкуренцію з робочою поштою. Можна також отримувати щоденний огляд, щоб нічого не пропустити.',
        },
        {
          q: 'Які розсилки підтримуються?',
          a: 'Будь-яка розсилка, що надходить поштою — Substack, beehiiv, Ghost, Kit і звичайні списки розсилки. Знайдіть і підпишіться в застосунку, і випуски приходитимуть самі. Якщо надходить поштою — Nevarro зможе її відстежувати.',
        },
        {
          q: 'Скільки це коштує?',
          a: 'Безкоштовно на старті — одна скринька, зосереджений режим читання та огляд витрат без обмеження в часі. Pro — $19/місяць (або $16/місяць при річній оплаті) з усіма інструментами: графіки вартості прочитання, рушій кандидатів на скасування, теплова карта читання та експорт у CSV. 14 днів безкоштовно, без картки.',
        },
        {
          q: 'Чи можу я скасувати будь-коли?',
          a: 'Так. Без договорів і прив’язок. Скасуйте в налаштуваннях за секунди й експортуйте свої дані коли завгодно.',
        },
      ],
    },
    cta: {
      h2: 'Дайте своїм розсилкам власну домівку.',
      sub: 'Спокійна скринька, читалка для довгих текстів і все, на що ви підписані, в одному місці. Безкоштовно на старті, налаштування менш ніж за хвилину.',
      button: 'Отримати Nevarro безкоштовно',
      quizPre: 'Ще не впевнені? ',
      quizLink: 'Пройдіть тест за 60 секунд →',
    },
    sources: { view: 'Переглянути джерело' },
  },
  th: {
    social: {
      works: 'ใช้งานได้กับ',
      platforms: ['Substack', 'beehiiv', 'Ghost', 'Kit', 'จดหมายข่าวที่คุณชื่นชอบ'],
    },
    problem: {
      h2: 'จดหมายข่าวของคุณถูกกลบอยู่ในกล่องจดหมายที่สร้างมาเพื่อการทำงาน',
      lead: {
        a: 'คนทำงานโดยเฉลี่ยส่งและรับ ',
        amount: 'อีเมล 126 ฉบับต่อวัน',
        b: '',
        guess: ' จดหมายข่าวก็ตกลงมาในกองเดียวกัน และแทบทุกคนก็มี — อย่างน้อยหนึ่งฉบับสำหรับ ',
        guessAmount: '90% ของชาวอเมริกัน',
        tail: ' งานเขียนที่คุณเลือกจะอ่านเองจึงต้องแย่งความสนใจกับใบแจ้งหนี้ เธรดอีเมล และคำเชิญในปฏิทิน — และมักจะแพ้',
      },
      stats: [
        {
          value: '126',
          label:
            'อีเมลที่คนทำงานโดยเฉลี่ยส่งและรับในแต่ละวัน — กองเดียวกับที่จดหมายข่าวของคุณตกลงมา',
        },
        { value: '90%', label: 'ของชาวอเมริกันสมัครรับจดหมายข่าวอย่างน้อยหนึ่งฉบับ' },
        {
          value: '74%',
          label:
            'ของผู้อ่านที่มีกล่องจดหมายแยกสำหรับจดหมายข่าว มองว่าเป็นช่องทางที่ดีในการรับข่าวจากผู้จัดทำ — เทียบกับ 46% ของผู้ที่อ่านในกล่องหลัก',
        },
      ],
      substack: {
        pre: 'และหมวดนี้ก็ยังเติบโตต่อเนื่อง เฉพาะ Substack ก็แตะ ',
        subs: '8.4 ล้านการสมัครแบบเสียเงิน',
        mid: ' ในไตรมาสแรกของปี 2026 — เพิ่มขึ้น 68% ในปีเดียว — โดยนักเขียนมีรายได้ ',
        earn: '510 ล้านดอลลาร์',
        post: ' ต่อปี',
        tail: 'งานเขียนดี ๆ มากเท่านี้ ไม่ใช่สิ่งที่ใครจะเจอโดยบังเอิญ หรือขุดขึ้นมาจากหน้าสี่ของกล่องอีเมลงานได้',
      },
    },
    how: {
      h2: 'Nevarro ทำงานอย่างไร',
      steps: [
        {
          title: 'สมัครในแอป',
          body: 'เพิ่มจดหมายข่าวได้ในไม่กี่วินาทีด้วยการค้นหาและสมัครภายใน Nevarro โดยตรง ทุกฉบับจะเข้ากล่องอ่านของคุณโดยอัตโนมัติ — ไม่มีกฎ ไม่มีตัวกรอง',
        },
        {
          title: 'อ่านโดยไม่มีเสียงรบกวน',
          body: 'กล่องจดหมายที่มีสมาธิ โปรแกรมอ่านที่สะอาดตา และสรุปรายวัน จดหมายข่าวอยู่แยกจากอีเมลงานของคุณ — เรียงตามสิ่งที่คุณเปิดอ่านจริง ไม่ใช่ตามเวลาที่มาถึง',
        },
        {
          title: 'และคงไว้อย่างนั้น',
          body: 'สรุปรายวัน ยกเลิกการสมัครในแตะเดียว และภาพรวมค่าใช้จ่ายของการสมัครสมาชิกแบบต่อเนื่อง — เพื่อให้กล่องจดหมายยังเป็นของคุณ ไม่ใช่ค่อย ๆ เต็มขึ้นมาอีก',
        },
      ],
    },
    discover: {
      h2: 'และคุณจะได้เจองานเขียนที่ลำพังคุณเองคงไม่เคยเจอ',
      sub: 'Nevarro ค้นหาในแคตตาล็อกจดหมายข่าวที่คัดสรรไว้ ไม่ใช่ทั่วเว็บ จัดเรียงตามสิ่งที่ผู้อ่านเปิดอ่านจริง และคอยบอกคุณถึงฉบับที่ยังพลาดอยู่',
      points: [
        {
          title: 'แคตตาล็อก ไม่ใช่เครื่องมือค้นหา',
          body: 'จดหมายข่าวคัดสรรหลายร้อยฉบับที่มีผู้อ่านจริงอยู่เบื้องหลัง ผลลัพธ์แรกจึงเป็นสิ่งที่คุ้มค่าเวลาของคุณ ไม่ใช่สิ่งที่ทำ SEO เก่งที่สุด',
        },
        {
          title: 'จัดเรียงตามสิ่งที่คนอ่านจริง',
          body: 'ใช้ความเกี่ยวข้องและจำนวนผู้อ่าน ไม่ใช่ SEO สมัครด้วยคลิกเดียว แล้วฉบับถัดไปจะมาถึงกล่องอ่านของคุณเอง',
        },
        {
          title: 'ไกลกว่าที่คุณรู้จักอยู่แล้ว',
          body: 'เพิ่มจดหมายข่าวหนึ่งฉบับ แล้ว Nevarro จะแนะนำฉบับอื่นในหัวข้อเดียวกันที่คุณยังไม่ติดตาม การอ่านของคุณจะกว้างขึ้น ไม่ใช่วนอยู่กับสามชื่อเดิม',
        },
      ],
    },
    faq: {
      h2: 'คำถามที่พบบ่อย',
      items: [
        {
          q: 'Nevarro อ่านอีเมลของฉันไหม',
          a: 'ไม่ Nevarro เห็นเฉพาะจดหมายข่าวที่คุณสมัครผ่านเราเท่านั้น — ไม่เคยเห็นกล่องจดหมายส่วนตัวหรือที่ทำงานของคุณ กล่องจดหมายหลักของคุณยังคงเป็นส่วนตัวอย่างสมบูรณ์',
        },
        {
          q: 'นี่เป็นแค่โฟลเดอร์หรือตัวกรองใช่ไหม',
          a: 'ไม่ใช่ ตัวกรองยังคงทิ้งจดหมายข่าวไว้ในแอปอีเมลของคุณ ซึ่งยังแย่งความสนใจกับงานอยู่ดี Nevarro เป็นแอปสำหรับอ่านแยกต่างหาก คุณสมัครรับภายในแอป แต่ละฉบับถูกส่งมาที่ Nevarro โดยตรงแทนที่จะมาคัดแยกทีหลัง และกล่องจดหมายเรียงตามสิ่งที่คุณเปิดอ่านจริง พร้อมโปรแกรมอ่าน สรุปรายวัน และสถิติรายฉบับที่โฟลเดอร์ให้ไม่ได้',
        },
        {
          q: 'ฉันจะพลาดฉบับไหนไหม',
          a: 'ไม่ ทุกอย่างยังมาถึงเหมือนเดิม — เพียงแต่เข้าสู่พื้นที่อ่านที่มีสมาธิแทนที่จะแย่งกับอีเมลงานของคุณ คุณยังรับสรุปรายวันได้เพื่อไม่ให้พลาดสิ่งใด',
        },
        {
          q: 'จดหมายข่าวแบบไหนใช้ได้',
          a: 'จดหมายข่าวทุกฉบับที่ส่งทางอีเมล — Substack, beehiiv, Ghost, Kit และรายชื่ออีเมลทั่วไป ค้นหาและสมัครในแอป แล้วฉบับต่าง ๆ จะมาถึงเอง หากส่งทางอีเมล Nevarro ก็ติดตามได้',
        },
        {
          q: 'ค่าใช้จ่ายเท่าไร',
          a: 'เริ่มต้นฟรี — หนึ่งกล่องจดหมาย มุมมองการอ่านแบบมีสมาธิ และภาพรวมค่าใช้จ่าย โดยไม่จำกัดเวลา Pro อยู่ที่ $19/เดือน (หรือ $16/เดือน เมื่อเรียกเก็บรายปี) พร้อมเครื่องมือครบชุด ทั้งกราฟต้นทุนต่อการอ่าน ระบบแนะนำฉบับที่ควรยกเลิก แผนภูมิความหนาแน่นการอ่าน และการส่งออก CSV ทดลองใช้ฟรี 14 วัน ไม่ต้องใช้บัตรเครดิต',
        },
        {
          q: 'ยกเลิกเมื่อไรก็ได้ไหม',
          a: 'ได้ ไม่มีสัญญา ไม่มีการผูกมัด ยกเลิกได้จากการตั้งค่าในไม่กี่วินาที และส่งออกข้อมูลของคุณได้ทุกเมื่อ',
        },
      ],
    },
    cta: {
      h2: 'ให้จดหมายข่าวของคุณมีบ้านของตัวเอง',
      sub: 'กล่องจดหมายที่สงบหนึ่งใบ โปรแกรมอ่านที่ออกแบบมาเพื่อบทความยาว และทุกฉบับที่คุณติดตามในที่เดียว เริ่มต้นฟรี ตั้งค่าในเวลาไม่ถึงหนึ่งนาที',
      button: 'รับ Nevarro ฟรี',
      quizPre: 'ยังไม่แน่ใจใช่ไหม ',
      quizLink: 'ทำแบบทดสอบ 60 วินาที →',
    },
    sources: { view: 'ดูแหล่งที่มา' },
  },
};
