import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePublicNewsletterSearch } from '@nevarro/hooks';
import { HomeIcons, Search, Skeleton } from '@nevarro/ui';
import type { NewsletterSearchResult } from '@nevarro/api-client';
import { useDebouncedValue } from '../../lib/use-debounced-value';
import { formatReaders } from '../../lib/discover/format';
import { storePendingSubscribe } from '../../lib/discover/pending-subscribe';
import {
  LOCALIZED_SUGGESTED_SEARCHES,
  resolveSuggestedQuery,
} from '../../lib/discover/suggested-searches';
import { NewsletterLogo } from '../../components/inbox/NewsletterLogo';
import { useCopy } from '../../lib/i18n/language';
import { SEARCH_BASE } from '../../lib/config';

/**
 * EN/FR copy. Suggested-search chips are localized too, but the catalog is
 * English-language — FR chip labels map to English queries under the hood
 * (see resolveSuggestedQuery).
 */
const COPY = {
  en: {
    eyebrow: 'Live demo — no account needed',
    h2: 'Find your next favorite newsletter',
    sub: 'This is Nevarro’s real discovery engine — hundreds of curated newsletters, ranked by relevance and readership. Search anything.',
    placeholder: 'Try “AI”, “finance”, “running”…',
    inputAria: 'Search newsletters — live demo',
    searching: 'Searching newsletters',
    noMatchPre: 'No newsletters match “',
    noMatchPost: '” — try a broader topic.',
    membersHint: 'Signed-in members get full results and alerts for new matches.',
    unavailable: 'The live demo is taking a breather. The full search is always on inside Nevarro.',
    getFree: 'Get Nevarro free',
    popularAria: 'Popular newsletter',
    popularTitle: 'Popular — read by a lot of people',
    paid: 'Paid',
    by: 'by',
    readers: 'readers',
    subscribe: 'Subscribe',
  },
  fr: {
    eyebrow: 'Démo en direct — aucun compte requis',
    h2: 'Trouvez votre prochaine infolettre préférée',
    sub: 'C’est le vrai moteur de découverte de Nevarro — des centaines d’infolettres choisies avec soin, classées par pertinence et par lectorat. Cherchez n’importe quoi.',
    placeholder: 'Essayez « IA », « finance », « design »…',
    inputAria: 'Rechercher des infolettres — démo en direct',
    searching: 'Recherche d’infolettres en cours',
    noMatchPre: 'Aucune infolettre ne correspond à « ',
    noMatchPost: ' » — essayez un sujet plus large.',
    membersHint:
      'Les membres connectés obtiennent tous les résultats et des alertes pour les nouveautés.',
    unavailable:
      'La démo en direct reprend son souffle. La recherche complète est toujours disponible dans Nevarro.',
    getFree: 'Obtenir Nevarro gratuitement',
    popularAria: 'Infolettre populaire',
    popularTitle: 'Populaire — lue par beaucoup de gens',
    paid: 'Payante',
    by: 'par',
    readers: 'lecteurs',
    subscribe: 'S’abonner',
  },
  es: {
    eyebrow: 'Demo en vivo — sin cuenta',
    h2: 'Encuentra tu próxima newsletter favorita',
    sub: 'Este es el verdadero motor de descubrimiento de Nevarro — cientos de newsletters curadas, ordenadas por relevancia y lectores. Busca lo que sea.',
    placeholder: 'Prueba “IA”, “finanzas”, “running”…',
    inputAria: 'Buscar newsletters — demo en vivo',
    searching: 'Buscando newsletters',
    noMatchPre: 'Ninguna newsletter coincide con “',
    noMatchPost: '” — prueba un tema más amplio.',
    membersHint: 'Los miembros con sesión obtienen todos los resultados y alertas de novedades.',
    unavailable:
      'La demo en vivo está tomando aire. La búsqueda completa siempre está activa dentro de Nevarro.',
    getFree: 'Prueba Nevarro gratis',
    popularAria: 'Newsletter popular',
    popularTitle: 'Popular — leída por mucha gente',
    paid: 'De pago',
    by: 'de',
    readers: 'lectores',
    subscribe: 'Suscribirse',
  },
  ja: {
    eyebrow: 'ライブデモ — アカウント不要',
    h2: '次のお気に入りニュースレターを見つけよう',
    sub: 'これは Nevarro の本物の発見エンジンです — 厳選された数百のニュースレターを、関連度と読者数で順位付け。何でも検索できます。',
    placeholder: '「AI」「金融」「ランニング」など…',
    inputAria: 'ニュースレターを検索 — ライブデモ',
    searching: 'ニュースレターを検索中',
    noMatchPre: '「',
    noMatchPost: '」に一致するニュースレターがありません — もっと広いテーマでお試しください。',
    membersHint: 'ログイン中のメンバーは、すべての結果と新着の通知を受け取れます。',
    unavailable: 'ライブデモはひと休み中です。完全な検索は Nevarro の中で常に利用できます。',
    getFree: 'Nevarro を無料で使う',
    popularAria: '人気のニュースレター',
    popularTitle: '人気 — 多くの人に読まれています',
    paid: '有料',
    by: '発行:',
    readers: '読者',
    subscribe: '購読',
  },
  ko: {
    eyebrow: '라이브 데모 — 계정 불필요',
    h2: '다음 최애 뉴스레터를 찾아보세요',
    sub: '이것은 Nevarro의 실제 발견 엔진입니다 — 엄선된 수백 개의 뉴스레터를 관련도와 구독자 수로 정렬합니다. 무엇이든 검색하세요.',
    placeholder: '“AI”, “금융”, “러닝” 등을 검색…',
    inputAria: '뉴스레터 검색 — 라이브 데모',
    searching: '뉴스레터 검색 중',
    noMatchPre: '“',
    noMatchPost: '”와 일치하는 뉴스레터가 없습니다 — 더 넓은 주제로 시도해 보세요.',
    membersHint: '로그인한 회원은 전체 결과와 새 항목 알림을 받습니다.',
    unavailable:
      '라이브 데모가 잠시 쉬고 있습니다. 전체 검색은 Nevarro 안에서 언제나 이용할 수 있습니다.',
    getFree: 'Nevarro 무료로 시작',
    popularAria: '인기 뉴스레터',
    popularTitle: '인기 — 많은 사람이 읽습니다',
    paid: '유료',
    by: '발행:',
    readers: '구독자',
    subscribe: '구독',
  },
  de: {
    eyebrow: 'Live-Demo — kein Konto nötig',
    h2: 'Finde deinen nächsten Lieblings-Newsletter',
    sub: 'Das ist Nevarros echte Entdeckungs-Engine — Hunderte kuratierte Newsletter, sortiert nach Relevanz und Leserschaft. Such nach allem.',
    placeholder: 'Versuch “KI”, “Finanzen”, “Laufen”…',
    inputAria: 'Newsletter suchen — Live-Demo',
    searching: 'Newsletter werden gesucht',
    noMatchPre: 'Keine Newsletter passen zu “',
    noMatchPost: '” — versuch ein breiteres Thema.',
    membersHint:
      'Angemeldete Mitglieder erhalten alle Ergebnisse und Benachrichtigungen zu neuen Treffern.',
    unavailable:
      'Die Live-Demo macht gerade Pause. Die vollständige Suche ist in Nevarro immer verfügbar.',
    getFree: 'Nevarro kostenlos holen',
    popularAria: 'Beliebter Newsletter',
    popularTitle: 'Beliebt — von vielen gelesen',
    paid: 'Bezahlt',
    by: 'von',
    readers: 'Leser',
    subscribe: 'Abonnieren',
  },
  pt: {
    eyebrow: 'Demo ao vivo — sem conta',
    h2: 'Encontre sua próxima newsletter favorita',
    sub: 'Este é o verdadeiro motor de descoberta do Nevarro — centenas de newsletters selecionadas, ordenadas por relevância e número de leitores. Pesquise qualquer coisa.',
    placeholder: 'Tente “IA”, “finanças”, “corrida”…',
    inputAria: 'Pesquisar newsletters — demo ao vivo',
    searching: 'Pesquisando newsletters',
    noMatchPre: 'Nenhuma newsletter corresponde a “',
    noMatchPost: '” — tente um tema mais amplo.',
    membersHint: 'Membros conectados recebem todos os resultados e alertas de novos achados.',
    unavailable:
      'A demo ao vivo está tirando uma pausa. A busca completa está sempre ativa dentro do Nevarro.',
    getFree: 'Obter o Nevarro grátis',
    popularAria: 'Newsletter popular',
    popularTitle: 'Popular — lida por muita gente',
    paid: 'Paga',
    by: 'por',
    readers: 'leitores',
    subscribe: 'Assinar',
  },
  it: {
    eyebrow: 'Demo dal vivo — nessun account',
    h2: 'Trova la tua prossima newsletter preferita',
    sub: 'Questo è il vero motore di scoperta di Nevarro — centinaia di newsletter selezionate, ordinate per pertinenza e lettori. Cerca qualsiasi cosa.',
    placeholder: 'Prova “IA”, “finanza”, “corsa”…',
    inputAria: 'Cerca newsletter — demo dal vivo',
    searching: 'Ricerca delle newsletter',
    noMatchPre: 'Nessuna newsletter corrisponde a “',
    noMatchPost: '” — prova un tema più ampio.',
    membersHint: 'I membri registrati ottengono tutti i risultati e avvisi per le novità.',
    unavailable:
      'La demo dal vivo si sta prendendo una pausa. La ricerca completa è sempre attiva dentro Nevarro.',
    getFree: 'Ottieni Nevarro gratis',
    popularAria: 'Newsletter popolare',
    popularTitle: 'Popolare — letta da molte persone',
    paid: 'A pagamento',
    by: 'di',
    readers: 'lettori',
    subscribe: 'Iscriviti',
  },
  ru: {
    eyebrow: 'Живое демо — без аккаунта',
    h2: 'Найдите свою следующую любимую рассылку',
    sub: 'Это настоящий движок подбора Nevarro — сотни отобранных рассылок, отсортированных по релевантности и числу читателей. Ищите что угодно.',
    placeholder: 'Попробуйте «ИИ», «финансы», «бег»…',
    inputAria: 'Поиск рассылок — живое демо',
    searching: 'Идёт поиск рассылок',
    noMatchPre: 'Нет рассылок по запросу «',
    noMatchPost: '» — попробуйте более широкую тему.',
    membersHint: 'Вошедшие участники получают все результаты и уведомления о новых совпадениях.',
    unavailable: 'Живое демо взяло паузу. Полный поиск всегда доступен внутри Nevarro.',
    getFree: 'Получить Nevarro бесплатно',
    popularAria: 'Популярная рассылка',
    popularTitle: 'Популярная — её читают многие',
    paid: 'Платно',
    by: 'от',
    readers: 'читателей',
    subscribe: 'Подписаться',
  },
  zh: {
    eyebrow: '实时演示 — 无需账户',
    h2: '找到你下一个最爱的新闻通讯',
    sub: '这是 Nevarro 真正的发现引擎 — 数百个精选新闻通讯，按相关度和读者数排序。搜索任何内容。',
    placeholder: '试试“AI”“金融”“跑步”…',
    inputAria: '搜索新闻通讯 — 实时演示',
    searching: '正在搜索新闻通讯',
    noMatchPre: '没有匹配“',
    noMatchPost: '”的新闻通讯 — 试试更宽泛的主题。',
    membersHint: '登录会员可获得完整结果和新匹配提醒。',
    unavailable: '实时演示正在休息。完整搜索在 Nevarro 中始终可用。',
    getFree: '免费获取 Nevarro',
    popularAria: '热门新闻通讯',
    popularTitle: '热门 — 很多人在读',
    paid: '付费',
    by: '作者:',
    readers: '读者',
    subscribe: '订阅',
  },
  nl: {
    eyebrow: 'Live demo — geen account nodig',
    h2: 'Vind je volgende favoriete nieuwsbrief',
    sub: 'Dit is Nevarro’s echte ontdekkingsengine — honderden zorgvuldig gekozen nieuwsbrieven, gerangschikt op relevantie en lezersaantal. Zoek op alles.',
    placeholder: 'Probeer “AI”, “financiën”, “hardlopen”…',
    inputAria: 'Nieuwsbrieven zoeken — live demo',
    searching: 'Nieuwsbrieven zoeken',
    noMatchPre: 'Geen nieuwsbrieven komen overeen met “',
    noMatchPost: '” — probeer een breder onderwerp.',
    membersHint: 'Ingelogde leden krijgen alle resultaten en meldingen bij nieuwe treffers.',
    unavailable:
      'De live demo neemt even pauze. De volledige zoekfunctie staat altijd aan in Nevarro.',
    getFree: 'Nevarro gratis halen',
    popularAria: 'Populaire nieuwsbrief',
    popularTitle: 'Populair — door veel mensen gelezen',
    paid: 'Betaald',
    by: 'van',
    readers: 'lezers',
    subscribe: 'Abonneren',
  },
  pl: {
    eyebrow: 'Demo na żywo — bez konta',
    h2: 'Znajdź swój kolejny ulubiony newsletter',
    sub: 'To prawdziwy silnik odkrywania Nevarro — setki wyselekcjonowanych newsletterów, uszeregowanych według trafności i liczby czytelników. Szukaj czegokolwiek.',
    placeholder: 'Wpisz “AI”, “finanse”, “bieganie”…',
    inputAria: 'Szukaj newsletterów — demo na żywo',
    searching: 'Wyszukiwanie newsletterów',
    noMatchPre: 'Żaden newsletter nie pasuje do “',
    noMatchPost: '” — spróbuj szerszego tematu.',
    membersHint: 'Zalogowani członkowie otrzymują pełne wyniki i powiadomienia o nowościach.',
    unavailable:
      'Demo na żywo robi sobie przerwę. Pełne wyszukiwanie jest zawsze dostępne w Nevarro.',
    getFree: 'Pobierz Nevarro za darmo',
    popularAria: 'Popularny newsletter',
    popularTitle: 'Popularny — czytany przez wielu',
    paid: 'Płatny',
    by: 'od',
    readers: 'czytelników',
    subscribe: 'Subskrybuj',
  },
  tr: {
    eyebrow: 'Canlı demo — hesap gerekmez',
    h2: 'Bir sonraki favori bülteninizi bulun',
    sub: 'Bu, Nevarro’nun gerçek keşif motoru — alaka düzeyine ve okur sayısına göre sıralanmış yüzlerce seçkin bülten. Ne isterseniz arayın.',
    placeholder: '“Yapay zeka”, “finans”, “koşu” deneyin…',
    inputAria: 'Bülten ara — canlı demo',
    searching: 'Bültenler aranıyor',
    noMatchPre: 'Hiçbir bülten şununla eşleşmiyor: “',
    noMatchPost: '” — daha geniş bir konu deneyin.',
    membersHint: 'Giriş yapan üyeler tüm sonuçları ve yeni eşleşme bildirimlerini alır.',
    unavailable: 'Canlı demo biraz mola veriyor. Tam arama Nevarro içinde her zaman açık.',
    getFree: 'Nevarro’yu ücretsiz edinin',
    popularAria: 'Popüler bülten',
    popularTitle: 'Popüler — birçok kişi okuyor',
    paid: 'Ücretli',
    by: 'yazan',
    readers: 'okur',
    subscribe: 'Abone ol',
  },
  vi: {
    eyebrow: 'Bản demo trực tiếp — không cần tài khoản',
    h2: 'Tìm bản tin yêu thích tiếp theo của bạn',
    sub: 'Đây là công cụ khám phá thực sự của Nevarro — hàng trăm bản tin được tuyển chọn, xếp hạng theo mức độ liên quan và lượng người đọc. Tìm bất cứ điều gì.',
    placeholder: 'Thử “AI”, “tài chính”, “chạy bộ”…',
    inputAria: 'Tìm bản tin — bản demo trực tiếp',
    searching: 'Đang tìm bản tin',
    noMatchPre: 'Không có bản tin nào khớp với “',
    noMatchPost: '” — hãy thử một chủ đề rộng hơn.',
    membersHint: 'Thành viên đã đăng nhập nhận đầy đủ kết quả và thông báo khi có kết quả mới.',
    unavailable: 'Bản demo trực tiếp đang tạm nghỉ. Tìm kiếm đầy đủ luôn bật trong Nevarro.',
    getFree: 'Nhận Nevarro miễn phí',
    popularAria: 'Bản tin phổ biến',
    popularTitle: 'Phổ biến — được nhiều người đọc',
    paid: 'Trả phí',
    by: 'bởi',
    readers: 'người đọc',
    subscribe: 'Đăng ký',
  },
  id: {
    eyebrow: 'Demo langsung — tanpa akun',
    h2: 'Temukan newsletter favorit Anda berikutnya',
    sub: 'Ini adalah mesin penemuan asli Nevarro — ratusan newsletter pilihan, diperingkat menurut relevansi dan jumlah pembaca. Cari apa saja.',
    placeholder: 'Coba “AI”, “keuangan”, “lari”…',
    inputAria: 'Cari newsletter — demo langsung',
    searching: 'Mencari newsletter',
    noMatchPre: 'Tidak ada newsletter yang cocok dengan “',
    noMatchPost: '” — coba topik yang lebih luas.',
    membersHint:
      'Anggota yang masuk mendapatkan hasil lengkap dan pemberitahuan untuk kecocokan baru.',
    unavailable:
      'Demo langsung sedang beristirahat. Pencarian lengkap selalu aktif di dalam Nevarro.',
    getFree: 'Dapatkan Nevarro gratis',
    popularAria: 'Newsletter populer',
    popularTitle: 'Populer — dibaca banyak orang',
    paid: 'Berbayar',
    by: 'oleh',
    readers: 'pembaca',
    subscribe: 'Langganan',
  },
  cs: {
    eyebrow: 'Živé demo — bez účtu',
    h2: 'Najděte svůj další oblíbený newsletter',
    sub: 'Toto je skutečný objevovací engine Nevarro — stovky pečlivě vybraných newsletterů seřazených podle relevance a čtenosti. Hledejte cokoli.',
    placeholder: 'Zkuste “AI”, “finance”, “běh”…',
    inputAria: 'Hledat newslettery — živé demo',
    searching: 'Hledání newsletterů',
    noMatchPre: 'Žádný newsletter neodpovídá “',
    noMatchPost: '” — zkuste širší téma.',
    membersHint: 'Přihlášení členové získají všechny výsledky a upozornění na nové shody.',
    unavailable: 'Živé demo si dává pauzu. Úplné vyhledávání je v Nevarro vždy zapnuté.',
    getFree: 'Získat Nevarro zdarma',
    popularAria: 'Oblíbený newsletter',
    popularTitle: 'Oblíbený — čte ho spousta lidí',
    paid: 'Placený',
    by: 'od',
    readers: 'čtenářů',
    subscribe: 'Odebírat',
  },
  el: {
    eyebrow: 'Ζωντανή επίδειξη — χωρίς λογαριασμό',
    h2: 'Βρείτε το επόμενο αγαπημένο σας newsletter',
    sub: 'Αυτή είναι η πραγματική μηχανή ανακάλυψης του Nevarro — εκατοντάδες επιμελημένα newsletter, ταξινομημένα κατά συνάφεια και αναγνωσιμότητα. Αναζητήστε οτιδήποτε.',
    placeholder: 'Δοκιμάστε “AI”, “οικονομικά”, “τρέξιμο”…',
    inputAria: 'Αναζήτηση newsletter — ζωντανή επίδειξη',
    searching: 'Αναζήτηση newsletter',
    noMatchPre: 'Κανένα newsletter δεν ταιριάζει με “',
    noMatchPost: '” — δοκιμάστε ένα ευρύτερο θέμα.',
    membersHint:
      'Τα συνδεδεμένα μέλη λαμβάνουν όλα τα αποτελέσματα και ειδοποιήσεις για νέες αντιστοιχίες.',
    unavailable:
      'Η ζωντανή επίδειξη ξεκουράζεται. Η πλήρης αναζήτηση είναι πάντα ενεργή μέσα στο Nevarro.',
    getFree: 'Αποκτήστε το Nevarro δωρεάν',
    popularAria: 'Δημοφιλές newsletter',
    popularTitle: 'Δημοφιλές — το διαβάζουν πολλοί',
    paid: 'Επί πληρωμή',
    by: 'από',
    readers: 'αναγνώστες',
    subscribe: 'Εγγραφή',
  },
  sv: {
    eyebrow: 'Livedemo — inget konto behövs',
    h2: 'Hitta ditt nästa favoritnyhetsbrev',
    sub: 'Detta är Nevarros riktiga upptäcktsmotor — hundratals utvalda nyhetsbrev, rangordnade efter relevans och läsekrets. Sök på vad som helst.',
    placeholder: 'Prova “AI”, “ekonomi”, “löpning”…',
    inputAria: 'Sök nyhetsbrev — livedemo',
    searching: 'Söker nyhetsbrev',
    noMatchPre: 'Inga nyhetsbrev matchar “',
    noMatchPost: '” — prova ett bredare ämne.',
    membersHint: 'Inloggade medlemmar får alla resultat och aviseringar om nya träffar.',
    unavailable: 'Livedemon tar en paus. Den fullständiga sökningen är alltid på inne i Nevarro.',
    getFree: 'Skaffa Nevarro gratis',
    popularAria: 'Populärt nyhetsbrev',
    popularTitle: 'Populärt — läses av många',
    paid: 'Betald',
    by: 'av',
    readers: 'läsare',
    subscribe: 'Prenumerera',
  },
  uk: {
    eyebrow: 'Жива демонстрація — без облікового запису',
    h2: 'Знайдіть свою наступну улюблену розсилку',
    sub: 'Це справжній рушій відкриттів Nevarro — сотні відібраних розсилок, упорядкованих за релевантністю та кількістю читачів. Шукайте будь-що.',
    placeholder: 'Спробуйте «ШІ», «фінанси», «біг»…',
    inputAria: 'Пошук розсилок — жива демонстрація',
    searching: 'Пошук розсилок',
    noMatchPre: 'Немає розсилок за запитом «',
    noMatchPost: '» — спробуйте ширшу тему.',
    membersHint: 'Учасники, які увійшли, отримують усі результати та сповіщення про нові збіги.',
    unavailable: 'Жива демонстрація зробила паузу. Повний пошук завжди доступний у Nevarro.',
    getFree: 'Отримати Nevarro безкоштовно',
    popularAria: 'Популярна розсилка',
    popularTitle: 'Популярна — її читає багато людей',
    paid: 'Платна',
    by: 'від',
    readers: 'читачів',
    subscribe: 'Підписатися',
  },
  th: {
    eyebrow: 'เดโมสด — ไม่ต้องมีบัญชี',
    h2: 'ค้นหาจดหมายข่าวเล่มโปรดถัดไปของคุณ',
    sub: 'นี่คือเครื่องมือค้นพบจริงของ Nevarro — จดหมายข่าวคัดสรรหลายร้อยฉบับ จัดอันดับตามความเกี่ยวข้องและจำนวนผู้อ่าน ค้นหาอะไรก็ได้',
    placeholder: 'ลอง “AI”, “การเงิน”, “วิ่ง”…',
    inputAria: 'ค้นหาจดหมายข่าว — เดโมสด',
    searching: 'กำลังค้นหาจดหมายข่าว',
    noMatchPre: 'ไม่มีจดหมายข่าวที่ตรงกับ “',
    noMatchPost: '” — ลองหัวข้อที่กว้างขึ้น',
    membersHint:
      'สมาชิกที่เข้าสู่ระบบจะได้รับผลลัพธ์ทั้งหมดและการแจ้งเตือนเมื่อมีรายการใหม่ที่ตรงกัน',
    unavailable: 'เดโมสดกำลังพักสักครู่ การค้นหาแบบเต็มเปิดใช้งานอยู่เสมอภายใน Nevarro',
    getFree: 'รับ Nevarro ฟรี',
    popularAria: 'จดหมายข่าวยอดนิยม',
    popularTitle: 'ยอดนิยม — มีคนอ่านจำนวนมาก',
    paid: 'เสียเงิน',
    by: 'โดย',
    readers: 'ผู้อ่าน',
    subscribe: 'ติดตาม',
  },
};

/**
 * "Try the search" — a live, no-account taste of the discovery engine, high on
 * the landing page. Hits the search service's anonymous /discover/public (rate
 * limited, capped results). Nothing is fetched until the visitor types or taps a
 * topic chip, so the landing page stays static for the Lighthouse/axe gates,
 * which run without the search service. Subscribe stashes the newsletter as a
 * pending intent and routes to signup, which finishes the subscription.
 */
export function TrySearch() {
  const [input, setInput] = useState('');
  const query = useDebouncedValue(input, 250);
  // Chip labels (FR especially) translate to the English catalog query; the
  // visible input and no-matches message keep the visitor's own words.
  const engineQuery = resolveSuggestedQuery(query);
  const { data, isLoading, isError } = usePublicNewsletterSearch(engineQuery, {
    baseUrl: SEARCH_BASE,
  });
  const results = data?.results;
  // An empty list is only honestly "no matches" when the live leg actually ran.
  // When it timed out or errored we have nothing to say about what exists, so
  // the branch below shows the busy copy instead. Note this is keyed on the
  // list being empty, NOT on the status alone — a degraded leg that still
  // returned local catalog hits should render them, which is what keeps the
  // suggestion chips (all of which have local coverage) working through an
  // upstream wobble.
  const liveFailed = (data?.liveStatus ?? 'ok') !== 'ok';
  const hasQuery = query.trim().length > 0;
  const t = useCopy(COPY);
  const chips = useCopy(LOCALIZED_SUGGESTED_SEARCHES);

  return (
    <section
      id="try-search"
      aria-labelledby="try-search-heading"
      className="mx-auto max-w-3xl px-6 py-16 sm:py-20"
    >
      <div className="text-center">
        <p className="text-xs font-semibold uppercase tracking-widest text-[color:var(--accent)]">
          {t.eyebrow}
        </p>
        <h2
          id="try-search-heading"
          className="mt-3 text-balance text-3xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-4xl"
        >
          {t.h2}
        </h2>
        <p className="mx-auto mt-4 max-w-xl text-balance text-base text-[color:var(--text-muted)] sm:text-lg">
          {t.sub}
        </p>
      </div>

      <div className="relative mt-8">
        <Search
          aria-hidden
          className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[color:var(--text-muted)]"
        />
        <input
          type="search"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={t.placeholder}
          aria-label={t.inputAria}
          className="w-full rounded-full border border-[color:var(--n-300)] bg-[color:var(--n-50)] py-3 pl-11 pr-5 text-base shadow-sm outline-none transition-colors focus-visible:border-[color:var(--accent)]"
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
        {chips.map(({ label }) => (
          <button
            key={label}
            type="button"
            onClick={() => setInput(label)}
            aria-pressed={input === label}
            className={`rounded-full border px-3 py-1 text-xs transition-colors ${
              input === label
                ? 'border-[color:var(--accent)] bg-[color:var(--accent)] text-[color:var(--n-50)]'
                : 'border-[color:var(--n-300)] text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div aria-live="polite" className="mt-6 min-h-[120px]">
        {!hasQuery ? null : isLoading ? (
          <div className="space-y-2" role="status" aria-label={t.searching}>
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} height={72} />
            ))}
          </div>
        ) : isError ? (
          <DemoUnavailable />
        ) : results && results.length === 0 && liveFailed ? (
          <DemoUnavailable />
        ) : results && results.length === 0 ? (
          <p className="px-1 py-6 text-center text-sm text-[color:var(--text-muted)]">
            {t.noMatchPre}
            {query}
            {t.noMatchPost}
          </p>
        ) : results ? (
          <>
            <ul className="space-y-2" data-testid="try-search-results">
              {results.map((item) => (
                <TryResultRow key={item.id} item={item} />
              ))}
            </ul>
            <p className="mt-3 text-center text-xs text-[color:var(--text-muted)]">
              {t.membersHint}
            </p>
          </>
        ) : null}
      </div>
    </section>
  );
}

/** Service down or rate-limited — stay friendly, never a broken section. */
function DemoUnavailable() {
  const t = useCopy(COPY);
  return (
    <div
      className="rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-100)] px-5 py-6 text-center"
      data-testid="try-search-unavailable"
    >
      <p className="text-sm text-[color:var(--n-900)]">{t.unavailable}</p>
      <a
        href="/signup"
        className="mt-3 inline-block rounded-lg bg-[color:var(--accent)] px-4 py-2 text-sm font-medium text-[color:var(--n-50)] hover:opacity-95"
      >
        {t.getFree}
      </a>
    </div>
  );
}

function TryResultRow({ item }: { item: NewsletterSearchResult }) {
  const navigate = useNavigate();
  const hasReaders = (item.subscribers ?? 0) > 0;
  const t = useCopy(COPY);

  const handleSubscribe = () => {
    storePendingSubscribe({
      id: item.id,
      name: item.name,
      domain: item.domain,
      signupUrl: item.signupUrl,
      category: item.category ?? null,
    });
    navigate(`/signup?subscribe=${encodeURIComponent(item.id)}`);
  };

  return (
    <li className="flex items-center gap-3 rounded-xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-3 text-left shadow-sm">
      <NewsletterLogo domain={item.domain} name={item.name} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate text-sm font-semibold text-[color:var(--n-900)]">{item.name}</p>
          {item.hot ? (
            <span
              aria-label={t.popularAria}
              title={t.popularTitle}
              className="text-[color:var(--spend)]"
            >
              <HomeIcons.Flame size={14} aria-hidden="true" />
            </span>
          ) : null}
          {item.category ? (
            <span className="shrink-0 rounded-full bg-[color:var(--n-100)] px-2 py-0.5 text-[11px] text-[color:var(--text-muted)]">
              {item.category}
            </span>
          ) : null}
          {item.paid ? (
            <span className="shrink-0 rounded-full border border-[color:var(--spend)]/[0.4] bg-[color:var(--spend)]/[0.12] px-2 py-0.5 text-[11px] font-semibold text-[color:var(--n-900)]">
              {t.paid}
            </span>
          ) : null}
        </div>
        {item.description ? (
          <p className="mt-0.5 line-clamp-1 text-xs text-[color:var(--text-muted)]">
            {item.description}
          </p>
        ) : null}
        <p className="mt-0.5 text-[11px] text-[color:var(--text-muted)]">
          {item.author ? (
            <>
              <span className="font-medium text-[color:var(--n-700)]">
                {t.by} {item.author}
              </span>
              <span aria-hidden> · </span>
            </>
          ) : null}
          {hasReaders ? (
            <>
              <span className="font-medium text-[color:var(--n-700)]">
                {formatReaders(item.subscribers ?? 0)} {t.readers}
              </span>
              <span aria-hidden> · </span>
            </>
          ) : null}
          <span className="text-[color:var(--text-muted)]">{item.domain}</span>
        </p>
      </div>
      <button
        type="button"
        onClick={handleSubscribe}
        data-testid={`try-subscribe-${item.id}`}
        className="shrink-0 rounded-md bg-[color:var(--accent)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-50)] hover:opacity-90"
      >
        {t.subscribe}
      </button>
    </li>
  );
}
