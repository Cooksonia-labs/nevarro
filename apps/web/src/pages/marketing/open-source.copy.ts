import type { LocalizedCopy } from '../../lib/i18n/language';

/**
 * "Free and open source" copy for the marketing surface, in one table.
 *
 * Shown wherever the page would otherwise talk about money while `PAYWALL`
 * (`lib/paywall.ts`) is off — which is the open-source default: the landing's
 * hero note and pricing band, the FAQ's cost answer, and `/pricing` itself.
 *
 * It replaces the beta copy that used to stand in those slots. That copy said
 * "free during the beta, pricing later", which stopped being true the day the
 * code went public: nothing here promises a future price.
 *
 * All 20 supported locales, same bar as every other public table — the parity
 * test in `tests/landing-i18n.test.tsx` holds it to the full set. "GitHub" and
 * "AGPL-3.0" are names and stay untranslated.
 */
export interface OpenSourceCopy {
  /** One line under the hero sub. */
  heroNote: string;
  /** The band in the landing's pricing slot. */
  bandH2: string;
  bandBody: string;
  /** Link label to the source repository. */
  sourceCta: string;
  /** Sign-up button on `/pricing`; mirrors the landing hero's CTA. */
  signupCta: string;
  /** Replaces the FAQ entry that quotes a monthly price. */
  faqQ: string;
  faqA: string;
  /** `/pricing` heading and sub. */
  pricingH1: string;
  pricingSub: string;
  /** Heading over the list of included features on `/pricing`. */
  featuresH2: string;
  /** The self-hosting block on `/pricing`. */
  selfHostH2: string;
  selfHostBody: string;
}

export const OPEN_SOURCE_COPY: LocalizedCopy<OpenSourceCopy> = {
  en: {
    heroNote: 'Free for everyone, and open source.',
    bandH2: 'Free and open source',
    bandBody:
      'Every feature is free for every account — no card, no trial, no paid tier. The code is public under the AGPL-3.0 licence: read it, run your own copy, or help build it.',
    sourceCta: 'View the source on GitHub',
    signupCta: 'Get Nevarro free',
    faqQ: 'What does it cost?',
    faqA: 'Nothing. Every feature is free for everyone, and Nevarro is open source under the AGPL-3.0 licence — you can read the code or run your own copy from GitHub.',
    pricingH1: 'Free, and open source',
    pricingSub:
      'Every feature is included for every account. No plans, no card, no trial countdown.',
    featuresH2: 'Everything is included',
    selfHostH2: 'Run your own',
    selfHostBody:
      "Nevarro's full source code is on GitHub under the AGPL-3.0 licence. Host your own instance with Docker, or help improve the one at nevarroapp.com.",
  },
  fr: {
    heroNote: 'Gratuit pour tous, et open source.',
    bandH2: 'Gratuit et open source',
    bandBody:
      'Toutes les fonctionnalités sont gratuites pour tous les comptes — sans carte bancaire, sans essai, sans formule payante. Le code est public sous licence AGPL-3.0 : lisez-le, hébergez votre propre copie ou aidez à le développer.',
    sourceCta: 'Voir le code source sur GitHub',
    signupCta: 'Obtenir Nevarro gratuitement',
    faqQ: 'Combien ça coûte ?',
    faqA: 'Rien. Toutes les fonctionnalités sont gratuites pour tous, et Nevarro est open source sous licence AGPL-3.0 — vous pouvez lire le code ou héberger votre propre copie depuis GitHub.',
    pricingH1: 'Gratuit, et open source',
    pricingSub:
      "Toutes les fonctionnalités sont incluses pour chaque compte. Pas de forfaits, pas de carte bancaire, pas de compte à rebours d'essai.",
    featuresH2: 'Tout est inclus',
    selfHostH2: 'Hébergez le vôtre',
    selfHostBody:
      'Le code source complet de Nevarro est sur GitHub sous licence AGPL-3.0. Hébergez votre propre instance avec Docker, ou aidez à améliorer celle de nevarroapp.com.',
  },
  es: {
    heroNote: 'Gratis para todos y de código abierto.',
    bandH2: 'Gratis y de código abierto',
    bandBody:
      'Todas las funciones son gratuitas para todas las cuentas: sin tarjeta, sin prueba y sin plan de pago. El código es público bajo la licencia AGPL-3.0: léelo, ejecuta tu propia copia o ayuda a construirlo.',
    sourceCta: 'Ver el código fuente en GitHub',
    signupCta: 'Prueba Nevarro gratis',
    faqQ: '¿Cuánto cuesta?',
    faqA: 'Nada. Todas las funciones son gratuitas para todos, y Nevarro es de código abierto bajo la licencia AGPL-3.0: puedes leer el código o ejecutar tu propia copia desde GitHub.',
    pricingH1: 'Gratis y de código abierto',
    pricingSub:
      'Todas las funciones están incluidas en todas las cuentas. Sin planes, sin tarjeta y sin cuenta atrás de prueba.',
    featuresH2: 'Todo está incluido',
    selfHostH2: 'Ejecuta el tuyo',
    selfHostBody:
      'El código fuente completo de Nevarro está en GitHub bajo la licencia AGPL-3.0. Aloja tu propia instancia con Docker o ayuda a mejorar la de nevarroapp.com.',
  },
  de: {
    heroNote: 'Kostenlos für alle – und Open Source.',
    bandH2: 'Kostenlos und Open Source',
    bandBody:
      'Jede Funktion ist für jedes Konto kostenlos – keine Karte, keine Testphase, kein Bezahltarif. Der Code ist unter der AGPL-3.0-Lizenz öffentlich: Lies ihn, betreibe deine eigene Kopie oder hilf beim Weiterbau.',
    sourceCta: 'Quellcode auf GitHub ansehen',
    signupCta: 'Nevarro kostenlos holen',
    faqQ: 'Was kostet das?',
    faqA: 'Nichts. Jede Funktion ist für alle kostenlos, und Nevarro ist Open Source unter der AGPL-3.0-Lizenz – du kannst den Code lesen oder deine eigene Kopie von GitHub betreiben.',
    pricingH1: 'Kostenlos – und Open Source',
    pricingSub:
      'Jede Funktion ist in jedem Konto enthalten. Keine Tarife, keine Karte, kein Countdown für eine Testphase.',
    featuresH2: 'Alles ist enthalten',
    selfHostH2: 'Betreibe deine eigene Instanz',
    selfHostBody:
      'Der vollständige Quellcode von Nevarro liegt unter der AGPL-3.0-Lizenz auf GitHub. Hoste deine eigene Instanz mit Docker oder hilf mit, die auf nevarroapp.com zu verbessern.',
  },
  pt: {
    heroNote: 'Grátis para todos e de código aberto.',
    bandH2: 'Grátis e de código aberto',
    bandBody:
      'Todas as funcionalidades são gratuitas para todas as contas — sem cartão, sem período de teste, sem plano pago. O código é público sob a licença AGPL-3.0: leia, rode a sua própria cópia ou ajude a construir.',
    sourceCta: 'Ver o código-fonte no GitHub',
    signupCta: 'Obter o Nevarro grátis',
    faqQ: 'Quanto custa?',
    faqA: 'Nada. Todas as funcionalidades são gratuitas para todos, e o Nevarro é de código aberto sob a licença AGPL-3.0 — você pode ler o código ou rodar a sua própria cópia a partir do GitHub.',
    pricingH1: 'Grátis e de código aberto',
    pricingSub:
      'Todas as funcionalidades estão incluídas em todas as contas. Sem planos, sem cartão, sem contagem regressiva de teste.',
    featuresH2: 'Tudo está incluído',
    selfHostH2: 'Rode o seu',
    selfHostBody:
      'O código-fonte completo do Nevarro está no GitHub sob a licença AGPL-3.0. Hospede a sua própria instância com Docker ou ajude a melhorar a do nevarroapp.com.',
  },
  it: {
    heroNote: 'Gratis per tutti, e open source.',
    bandH2: 'Gratis e open source',
    bandBody:
      'Ogni funzione è gratuita per ogni account: niente carta, niente prova, nessun piano a pagamento. Il codice è pubblico con licenza AGPL-3.0: leggilo, gestisci una tua copia o aiutaci a svilupparlo.',
    sourceCta: 'Vedi il codice sorgente su GitHub',
    signupCta: 'Ottieni Nevarro gratis',
    faqQ: 'Quanto costa?',
    faqA: 'Niente. Ogni funzione è gratuita per tutti, e Nevarro è open source con licenza AGPL-3.0: puoi leggere il codice o gestire una tua copia da GitHub.',
    pricingH1: 'Gratis, e open source',
    pricingSub:
      'Ogni funzione è inclusa in ogni account. Niente piani, niente carta, nessun conto alla rovescia di prova.',
    featuresH2: 'È tutto incluso',
    selfHostH2: 'Gestisci la tua istanza',
    selfHostBody:
      'Il codice sorgente completo di Nevarro è su GitHub con licenza AGPL-3.0. Ospita una tua istanza con Docker, oppure aiuta a migliorare quella su nevarroapp.com.',
  },
  nl: {
    heroNote: 'Gratis voor iedereen, en open source.',
    bandH2: 'Gratis en open source',
    bandBody:
      'Elke functie is gratis voor elk account — geen creditcard, geen proefperiode, geen betaald abonnement. De code is openbaar onder de AGPL-3.0-licentie: lees hem, draai je eigen kopie of help mee bouwen.',
    sourceCta: 'Bekijk de broncode op GitHub',
    signupCta: 'Nevarro gratis halen',
    faqQ: 'Wat kost het?',
    faqA: 'Niets. Elke functie is gratis voor iedereen, en Nevarro is open source onder de AGPL-3.0-licentie — je kunt de code lezen of je eigen kopie draaien vanaf GitHub.',
    pricingH1: 'Gratis, en open source',
    pricingSub:
      'Elke functie zit in elk account. Geen abonnementen, geen creditcard, geen aftellende proefperiode.',
    featuresH2: 'Alles is inbegrepen',
    selfHostH2: 'Draai je eigen versie',
    selfHostBody:
      'De volledige broncode van Nevarro staat op GitHub onder de AGPL-3.0-licentie. Host je eigen instantie met Docker, of help de versie op nevarroapp.com te verbeteren.',
  },
  pl: {
    heroNote: 'Za darmo dla wszystkich i z otwartym kodem.',
    bandH2: 'Za darmo i z otwartym kodem',
    bandBody:
      'Każda funkcja jest bezpłatna dla każdego konta — bez karty, bez okresu próbnego, bez płatnego planu. Kod jest publiczny na licencji AGPL-3.0: przeczytaj go, uruchom własną kopię albo pomóż go rozwijać.',
    sourceCta: 'Zobacz kod źródłowy na GitHubie',
    signupCta: 'Pobierz Nevarro za darmo',
    faqQ: 'Ile to kosztuje?',
    faqA: 'Nic. Każda funkcja jest bezpłatna dla wszystkich, a Nevarro ma otwarty kod na licencji AGPL-3.0 — możesz przeczytać kod albo uruchomić własną kopię z GitHuba.',
    pricingH1: 'Za darmo i z otwartym kodem',
    pricingSub:
      'Każda funkcja jest dostępna na każdym koncie. Bez planów, bez karty, bez odliczania okresu próbnego.',
    featuresH2: 'Wszystko w cenie',
    selfHostH2: 'Uruchom własną instancję',
    selfHostBody:
      'Pełny kod źródłowy Nevarro jest na GitHubie na licencji AGPL-3.0. Hostuj własną instancję za pomocą Dockera albo pomóż ulepszyć tę na nevarroapp.com.',
  },
  cs: {
    heroNote: 'Zdarma pro všechny a s otevřeným kódem.',
    bandH2: 'Zdarma a s otevřeným kódem',
    bandBody:
      'Každá funkce je zdarma pro každý účet — bez karty, bez zkušební doby, bez placeného tarifu. Kód je veřejný pod licencí AGPL-3.0: přečtěte si ho, provozujte vlastní kopii, nebo pomozte s vývojem.',
    sourceCta: 'Zobrazit zdrojový kód na GitHubu',
    signupCta: 'Získat Nevarro zdarma',
    faqQ: 'Kolik to stojí?',
    faqA: 'Nic. Každá funkce je zdarma pro všechny a Nevarro má otevřený kód pod licencí AGPL-3.0 — kód si můžete přečíst nebo provozovat vlastní kopii z GitHubu.',
    pricingH1: 'Zdarma a s otevřeným kódem',
    pricingSub:
      'Každá funkce je součástí každého účtu. Žádné tarify, žádná karta, žádné odpočítávání zkušební doby.',
    featuresH2: 'Vše je zahrnuto',
    selfHostH2: 'Provozujte vlastní',
    selfHostBody:
      'Kompletní zdrojový kód Nevarro je na GitHubu pod licencí AGPL-3.0. Hostujte vlastní instanci pomocí Dockeru, nebo pomozte vylepšit tu na nevarroapp.com.',
  },
  el: {
    heroNote: 'Δωρεάν για όλους και ανοιχτού κώδικα.',
    bandH2: 'Δωρεάν και ανοιχτού κώδικα',
    bandBody:
      'Κάθε λειτουργία είναι δωρεάν για κάθε λογαριασμό — χωρίς κάρτα, χωρίς δοκιμαστική περίοδο, χωρίς επί πληρωμή πρόγραμμα. Ο κώδικας είναι δημόσιος με άδεια AGPL-3.0: διαβάστε τον, τρέξτε το δικό σας αντίγραφο ή βοηθήστε στην ανάπτυξή του.',
    sourceCta: 'Δείτε τον πηγαίο κώδικα στο GitHub',
    signupCta: 'Αποκτήστε το Nevarro δωρεάν',
    faqQ: 'Πόσο κοστίζει;',
    faqA: 'Τίποτα. Κάθε λειτουργία είναι δωρεάν για όλους και το Nevarro είναι ανοιχτού κώδικα με άδεια AGPL-3.0 — μπορείτε να διαβάσετε τον κώδικα ή να τρέξετε το δικό σας αντίγραφο από το GitHub.',
    pricingH1: 'Δωρεάν και ανοιχτού κώδικα',
    pricingSub:
      'Κάθε λειτουργία περιλαμβάνεται σε κάθε λογαριασμό. Χωρίς προγράμματα, χωρίς κάρτα, χωρίς αντίστροφη μέτρηση δοκιμής.',
    featuresH2: 'Όλα περιλαμβάνονται',
    selfHostH2: 'Τρέξτε το δικό σας',
    selfHostBody:
      'Ο πλήρης πηγαίος κώδικας του Nevarro βρίσκεται στο GitHub με άδεια AGPL-3.0. Φιλοξενήστε τη δική σας εγκατάσταση με Docker ή βοηθήστε να βελτιωθεί αυτή στο nevarroapp.com.',
  },
  sv: {
    heroNote: 'Gratis för alla, och öppen källkod.',
    bandH2: 'Gratis och öppen källkod',
    bandBody:
      'Varje funktion är gratis för varje konto — inget kort, ingen provperiod, ingen betalplan. Koden är offentlig under AGPL-3.0-licensen: läs den, kör din egen kopia eller hjälp till att bygga den.',
    sourceCta: 'Visa källkoden på GitHub',
    signupCta: 'Skaffa Nevarro gratis',
    faqQ: 'Vad kostar det?',
    faqA: 'Ingenting. Varje funktion är gratis för alla, och Nevarro är öppen källkod under AGPL-3.0-licensen — du kan läsa koden eller köra din egen kopia från GitHub.',
    pricingH1: 'Gratis, och öppen källkod',
    pricingSub:
      'Varje funktion ingår i varje konto. Inga planer, inget kort, ingen nedräkning för provperiod.',
    featuresH2: 'Allt ingår',
    selfHostH2: 'Kör din egen',
    selfHostBody:
      'Nevarros fullständiga källkod finns på GitHub under AGPL-3.0-licensen. Drifta din egen instans med Docker, eller hjälp till att förbättra den på nevarroapp.com.',
  },
  tr: {
    heroNote: 'Herkes için ücretsiz ve açık kaynak.',
    bandH2: 'Ücretsiz ve açık kaynak',
    bandBody:
      'Her özellik her hesap için ücretsiz — kart yok, deneme süresi yok, ücretli plan yok. Kod, AGPL-3.0 lisansı altında herkese açık: okuyun, kendi kopyanızı çalıştırın ya da geliştirmeye yardım edin.',
    sourceCta: "Kaynak kodu GitHub'da görüntüle",
    signupCta: 'Nevarro’yu ücretsiz edinin',
    faqQ: 'Ücreti ne kadar?',
    faqA: "Hiçbir şey. Her özellik herkes için ücretsiz ve Nevarro, AGPL-3.0 lisansıyla açık kaynak — kodu okuyabilir ya da GitHub'dan kendi kopyanızı çalıştırabilirsiniz.",
    pricingH1: 'Ücretsiz ve açık kaynak',
    pricingSub: 'Her özellik her hesaba dahil. Plan yok, kart yok, deneme süresi geri sayımı yok.',
    featuresH2: 'Her şey dahil',
    selfHostH2: 'Kendinizinkini çalıştırın',
    selfHostBody:
      "Nevarro'nun tüm kaynak kodu AGPL-3.0 lisansıyla GitHub'da. Docker ile kendi sunucunuzda barındırın ya da nevarroapp.com'daki sürümü geliştirmeye yardım edin.",
  },
  ru: {
    heroNote: 'Бесплатно для всех и с открытым исходным кодом.',
    bandH2: 'Бесплатно и с открытым кодом',
    bandBody:
      'Все функции бесплатны для каждого аккаунта — без карты, без пробного периода, без платного тарифа. Код открыт по лицензии AGPL-3.0: читайте его, запускайте свою копию или помогайте развивать проект.',
    sourceCta: 'Исходный код на GitHub',
    signupCta: 'Получить Nevarro бесплатно',
    faqQ: 'Сколько это стоит?',
    faqA: 'Нисколько. Все функции бесплатны для всех, а код Nevarro открыт по лицензии AGPL-3.0 — вы можете прочитать его или запустить свою копию с GitHub.',
    pricingH1: 'Бесплатно и с открытым кодом',
    pricingSub:
      'Все функции доступны в каждом аккаунте. Никаких тарифов, никакой карты, никакого обратного отсчёта пробного периода.',
    featuresH2: 'Всё включено',
    selfHostH2: 'Запустите свой экземпляр',
    selfHostBody:
      'Полный исходный код Nevarro опубликован на GitHub по лицензии AGPL-3.0. Разверните свой экземпляр с помощью Docker или помогите улучшить версию на nevarroapp.com.',
  },
  uk: {
    heroNote: 'Безкоштовно для всіх і з відкритим кодом.',
    bandH2: 'Безкоштовно й з відкритим кодом',
    bandBody:
      'Усі функції безкоштовні для кожного акаунта — без картки, без пробного періоду, без платного тарифу. Код відкритий за ліцензією AGPL-3.0: читайте його, запускайте власну копію або допомагайте розвивати проєкт.',
    sourceCta: 'Вихідний код на GitHub',
    signupCta: 'Отримати Nevarro безкоштовно',
    faqQ: 'Скільки це коштує?',
    faqA: 'Нічого. Усі функції безкоштовні для всіх, а код Nevarro відкритий за ліцензією AGPL-3.0 — ви можете прочитати його або запустити власну копію з GitHub.',
    pricingH1: 'Безкоштовно й з відкритим кодом',
    pricingSub:
      'Усі функції доступні в кожному акаунті. Жодних тарифів, жодної картки, жодного зворотного відліку пробного періоду.',
    featuresH2: 'Усе включено',
    selfHostH2: 'Запустіть власний екземпляр',
    selfHostBody:
      'Повний вихідний код Nevarro опубліковано на GitHub за ліцензією AGPL-3.0. Розгорніть власний екземпляр за допомогою Docker або допоможіть покращити версію на nevarroapp.com.',
  },
  vi: {
    heroNote: 'Miễn phí cho mọi người và là mã nguồn mở.',
    bandH2: 'Miễn phí và mã nguồn mở',
    bandBody:
      'Mọi tính năng đều miễn phí cho mọi tài khoản — không cần thẻ, không dùng thử, không có gói trả phí. Mã nguồn được công khai theo giấy phép AGPL-3.0: hãy đọc, tự chạy bản của riêng bạn hoặc cùng xây dựng.',
    sourceCta: 'Xem mã nguồn trên GitHub',
    signupCta: 'Nhận Nevarro miễn phí',
    faqQ: 'Chi phí bao nhiêu?',
    faqA: 'Không mất gì. Mọi tính năng đều miễn phí cho mọi người, và Nevarro là mã nguồn mở theo giấy phép AGPL-3.0 — bạn có thể đọc mã hoặc tự chạy bản của riêng mình từ GitHub.',
    pricingH1: 'Miễn phí và mã nguồn mở',
    pricingSub:
      'Mọi tính năng đều có trong mọi tài khoản. Không có gói, không cần thẻ, không đếm ngược thời gian dùng thử.',
    featuresH2: 'Bao gồm tất cả',
    selfHostH2: 'Tự chạy bản của bạn',
    selfHostBody:
      'Toàn bộ mã nguồn của Nevarro có trên GitHub theo giấy phép AGPL-3.0. Tự lưu trữ phiên bản của bạn bằng Docker, hoặc giúp cải thiện phiên bản tại nevarroapp.com.',
  },
  id: {
    heroNote: 'Gratis untuk semua, dan sumber terbuka.',
    bandH2: 'Gratis dan sumber terbuka',
    bandBody:
      'Setiap fitur gratis untuk setiap akun — tanpa kartu, tanpa masa uji coba, tanpa paket berbayar. Kodenya publik dengan lisensi AGPL-3.0: baca, jalankan salinan Anda sendiri, atau bantu kembangkan.',
    sourceCta: 'Lihat kode sumber di GitHub',
    signupCta: 'Dapatkan Nevarro gratis',
    faqQ: 'Berapa biayanya?',
    faqA: 'Tidak ada. Setiap fitur gratis untuk semua orang, dan Nevarro bersumber terbuka dengan lisensi AGPL-3.0 — Anda bisa membaca kodenya atau menjalankan salinan sendiri dari GitHub.',
    pricingH1: 'Gratis, dan sumber terbuka',
    pricingSub:
      'Setiap fitur tersedia di setiap akun. Tanpa paket, tanpa kartu, tanpa hitung mundur uji coba.',
    featuresH2: 'Semuanya sudah termasuk',
    selfHostH2: 'Jalankan milik Anda sendiri',
    selfHostBody:
      'Seluruh kode sumber Nevarro ada di GitHub dengan lisensi AGPL-3.0. Hosting instans Anda sendiri dengan Docker, atau bantu tingkatkan instans di nevarroapp.com.',
  },
  th: {
    heroNote: 'ฟรีสำหรับทุกคน และเป็นโอเพนซอร์ส',
    bandH2: 'ฟรีและเป็นโอเพนซอร์ส',
    bandBody:
      'ทุกฟีเจอร์ฟรีสำหรับทุกบัญชี — ไม่ต้องใช้บัตร ไม่มีช่วงทดลอง ไม่มีแพ็กเกจแบบชำระเงิน โค้ดเปิดเผยต่อสาธารณะภายใต้สัญญาอนุญาต AGPL-3.0: อ่านได้ รันสำเนาของคุณเองได้ หรือช่วยกันพัฒนา',
    sourceCta: 'ดูซอร์สโค้ดบน GitHub',
    signupCta: 'รับ Nevarro ฟรี',
    faqQ: 'มีค่าใช้จ่ายเท่าไร',
    faqA: 'ไม่มีเลย ทุกฟีเจอร์ฟรีสำหรับทุกคน และ Nevarro เป็นโอเพนซอร์สภายใต้สัญญาอนุญาต AGPL-3.0 — คุณอ่านโค้ดหรือรันสำเนาของคุณเองจาก GitHub ได้',
    pricingH1: 'ฟรี และเป็นโอเพนซอร์ส',
    pricingSub: 'ทุกบัญชีได้ทุกฟีเจอร์ ไม่มีแพ็กเกจ ไม่ต้องใช้บัตร ไม่มีการนับถอยหลังช่วงทดลอง',
    featuresH2: 'รวมทุกอย่างแล้ว',
    selfHostH2: 'รันของคุณเอง',
    selfHostBody:
      'ซอร์สโค้ดทั้งหมดของ Nevarro อยู่บน GitHub ภายใต้สัญญาอนุญาต AGPL-3.0 โฮสต์อินสแตนซ์ของคุณเองด้วย Docker หรือช่วยพัฒนาเวอร์ชันบน nevarroapp.com',
  },
  zh: {
    heroNote: '人人免费，而且开源。',
    bandH2: '免费且开源',
    bandBody:
      '所有功能对每个账户都免费——无需银行卡、没有试用期、没有付费套餐。代码以 AGPL-3.0 许可证公开：你可以阅读它、运行自己的副本，或参与共建。',
    sourceCta: '在 GitHub 上查看源代码',
    signupCta: '免费获取 Nevarro',
    faqQ: '费用是多少？',
    faqA: '分文不取。所有功能对所有人免费，Nevarro 以 AGPL-3.0 许可证开源——你可以阅读代码，或从 GitHub 运行自己的副本。',
    pricingH1: '免费，而且开源',
    pricingSub: '每个账户都包含所有功能。没有套餐，无需银行卡，没有试用倒计时。',
    featuresH2: '全部包含',
    selfHostH2: '自行部署',
    selfHostBody:
      'Nevarro 的完整源代码以 AGPL-3.0 许可证发布在 GitHub 上。用 Docker 部署你自己的实例，或帮助改进 nevarroapp.com 上的版本。',
  },
  ja: {
    heroNote: 'すべての人に無料、そしてオープンソース。',
    bandH2: '無料、そしてオープンソース',
    bandBody:
      'すべての機能がすべてのアカウントで無料です。カード登録も、お試し期間も、有料プランもありません。コードは AGPL-3.0 ライセンスで公開されています。読むことも、自分で動かすことも、開発に参加することもできます。',
    sourceCta: 'GitHub でソースコードを見る',
    signupCta: 'Nevarro を無料で使う',
    faqQ: '料金はいくらですか？',
    faqA: '無料です。すべての機能を誰でも無料で使えます。Nevarro は AGPL-3.0 ライセンスのオープンソースで、コードを読むことも、GitHub から自分のコピーを動かすこともできます。',
    pricingH1: '無料、そしてオープンソース',
    pricingSub:
      'すべての機能がすべてのアカウントに含まれています。プランもカード登録もお試し期間のカウントダウンもありません。',
    featuresH2: 'すべて含まれています',
    selfHostH2: '自分で運用する',
    selfHostBody:
      'Nevarro の全ソースコードは AGPL-3.0 ライセンスで GitHub に公開されています。Docker で自分のインスタンスを運用することも、nevarroapp.com 版の改善に参加することもできます。',
  },
  ko: {
    heroNote: '누구나 무료, 그리고 오픈 소스.',
    bandH2: '무료이자 오픈 소스',
    bandBody:
      '모든 기능이 모든 계정에 무료입니다. 카드도, 체험 기간도, 유료 요금제도 없습니다. 코드는 AGPL-3.0 라이선스로 공개되어 있습니다. 읽어 보고, 직접 실행하거나, 함께 만들어 주세요.',
    sourceCta: 'GitHub에서 소스 코드 보기',
    signupCta: 'Nevarro 무료로 시작',
    faqQ: '비용이 얼마인가요?',
    faqA: '무료입니다. 모든 기능을 누구나 무료로 쓸 수 있고, Nevarro는 AGPL-3.0 라이선스의 오픈 소스입니다. 코드를 읽거나 GitHub에서 직접 실행할 수 있습니다.',
    pricingH1: '무료, 그리고 오픈 소스',
    pricingSub:
      '모든 계정에 모든 기능이 포함됩니다. 요금제도, 카드도, 체험 기간 카운트다운도 없습니다.',
    featuresH2: '모두 포함',
    selfHostH2: '직접 운영하기',
    selfHostBody:
      'Nevarro의 전체 소스 코드는 AGPL-3.0 라이선스로 GitHub에 공개되어 있습니다. Docker로 직접 인스턴스를 운영하거나 nevarroapp.com 버전 개선에 참여하세요.',
  },
};
