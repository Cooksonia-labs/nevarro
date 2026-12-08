import type { ReactNode } from 'react';
import { HomeIcons, Numeric } from '@nevarro/ui';
import { useCopy } from '../../lib/i18n/language';
import { PAYWALL } from '../../lib/paywall';

/**
 * EN/FR copy for the showcase. The inline mocks are decorative (`aria-hidden`)
 * miniatures of the real — English — product UI, so their tiny labels are
 * deliberately not translated.
 */
const COPY = {
  en: {
    h2: 'Everything your inbox has been missing',
    sub: 'One calm home for every newsletter — and the numbers to tell which ones are worth it.',
    tryLive: 'Try it live ↑',
    cards: [
      {
        title: 'A focused inbox',
        body: 'Every newsletter in its own quiet inbox — tabbed by Unread, Today, and category, ranked by what you actually read.',
      },
      {
        title: "Discover what's worth reading",
        body: 'One ranked list over a curated catalog and the live web. Subscribe in a click; set an alert when something new matches.',
      },
      {
        title: 'Reading habits that mean something',
        body: 'Streaks, time-on-issue, top senders, and a day-by-hour heatmap. The inbox as a tool for attention, not a landfill.',
      },
      {
        title: 'Unsubscribe that actually works',
        body: 'One button tries the publisher’s own one-click unsubscribe, then emails their unsubscribe address. If neither takes, you get their page — and the choice to let us finish it.',
      },
      {
        title: 'A distraction-free reader',
        body: 'Long-form reading with light, dark, sepia, and high-contrast themes, a table of contents, and a width and type size you pick.',
      },
      {
        title: 'Everywhere you read',
        // The iOS/Android app and the browser clipper exist in this repo and
        // are NOT distributed: apps/mobile has no eas.json and has never been
        // built for a store, and apps/extension is not on the Chrome Web Store
        // or AMO. Under a heading that says "Everywhere you read", telling a
        // visitor there is a native app is telling them they can get one.
        // Pre-rendering put this claim into crawlable HTML, which is what
        // turned it from dormant copy into a published promise.
        // The other 19 locales still carry the old wording — see
        // followups/unshipped-platform-claims.md.
        body: 'The full web app in any browser, plus a daily digest on your schedule. Native mobile apps and a browser clipper are in development.',
      },
    ],
  },
  fr: {
    h2: 'Tout ce qui manquait à votre boîte de réception',
    sub: 'Un espace calme pour toutes vos infolettres — et les chiffres pour savoir lesquelles en valent la peine.',
    tryLive: 'Essayez-le ↑',
    cards: [
      {
        title: 'Une boîte de réception dédiée',
        body: 'Chaque infolettre dans sa propre boîte tranquille — onglets Non lues, Aujourd’hui et par catégorie, classées selon ce que vous lisez vraiment.',
      },
      {
        title: 'Découvrez ce qui vaut la lecture',
        body: 'Une seule liste classée, couvrant un catalogue soigné et le web en direct. Abonnez-vous en un clic; créez une alerte quand une nouveauté correspond.',
      },
      {
        title: 'Des habitudes de lecture qui ont du sens',
        body: 'Séries, temps par numéro, meilleurs expéditeurs et une carte thermique jour par heure. La boîte de réception comme outil d’attention, pas comme dépotoir.',
      },
      {
        title: 'Un désabonnement qui fonctionne vraiment',
        body: 'Un bouton tente le désabonnement en un clic de l’éditeur, puis écrit à son adresse de désabonnement. Si rien ne marche, vous obtenez sa page — et le choix de nous laisser finir.',
      },
      {
        title: 'Un lecteur sans distraction',
        body: 'La lecture au long cours avec thèmes clair, sombre, sépia et contraste élevé, une table des matières et une largeur et une taille de texte à votre choix.',
      },
      {
        title: 'Partout où vous lisez',
        body: 'L’appli web complète, une appli iOS et Android au rendu natif, un clippeur Chrome / Firefox et un résumé quotidien à votre horaire.',
      },
    ],
  },
  es: {
    h2: 'Todo lo que le faltaba a tu bandeja de entrada',
    sub: 'Un hogar tranquilo para cada newsletter — y los números para saber cuáles valen la pena.',
    tryLive: 'Pruébalo en vivo ↑',
    cards: [
      {
        title: 'Una bandeja enfocada',
        body: 'Cada newsletter en su propia bandeja tranquila — con pestañas de No leídos, Hoy y categoría, ordenadas por lo que realmente lees.',
      },
      {
        title: 'Descubre lo que vale la pena leer',
        body: 'Una sola lista ordenada sobre un catálogo curado y la web en vivo. Suscríbete con un clic; crea una alerta cuando algo nuevo coincida.',
      },
      {
        title: 'Hábitos de lectura que significan algo',
        body: 'Rachas, tiempo por número, remitentes destacados y un mapa de calor por hora y día. La bandeja como herramienta de atención, no un vertedero.',
      },
      {
        title: 'Un “darse de baja” que sí funciona',
        body: 'Un botón prueba la baja en un clic del editor y luego escribe a su dirección de baja. Si ninguna funciona, recibes su página — y la opción de que lo terminemos nosotros.',
      },
      {
        title: 'Un lector sin distracciones',
        body: 'Lectura de formato largo con temas claro, oscuro, sepia y de alto contraste, una tabla de contenidos y un ancho y tamaño de letra que eliges tú.',
      },
      {
        title: 'Dondequiera que leas',
        body: 'La app web completa, una app con estilo nativo para iOS y Android, un recortador para Chrome / Firefox y un resumen diario a tu horario.',
      },
    ],
  },
  ja: {
    h2: '受信箱に足りなかったものすべて',
    sub: 'すべてのニュースレターのための落ち着いた居場所と、どれに価値があるかを教える数字。',
    tryLive: 'ライブで試す ↑',
    cards: [
      {
        title: '集中できる受信箱',
        body: 'それぞれのニュースレターが静かな受信箱に。未読・今日・カテゴリのタブで整理され、実際に読むものの順に並びます。',
      },
      {
        title: '読む価値のあるものを見つける',
        body: '厳選カタログとライブなウェブを横断した、順位付きの一覧。ワンクリックで購読し、新着が条件に合ったら通知を設定。',
      },
      {
        title: '意味のある読書習慣',
        body: '連続記録、1号あたりの時間、よく読む送信者、時間×曜日のヒートマップ。受信箱を、ゴミ捨て場ではなく集中の道具に。',
      },
      {
        title: '本当に効く配信停止',
        body: 'ボタン一つで発行元のワンクリック購読解除を試し、次に解除用アドレスへメールします。どちらも通らなければ、発行元のページと「続きを任せる」選択肢をお渡しします。',
      },
      {
        title: '集中できるリーダー',
        body: 'ライト・ダーク・セピア・高コントラストのテーマ、目次、そして自分で選べる横幅と文字サイズを備えた長文向けの読書体験。',
      },
      {
        title: 'どこで読んでも',
        body: 'フル機能のウェブアプリ、ネイティブ級の iOS・Android アプリ、Chrome / Firefox クリッパー、そして好きな時間の毎日ダイジェスト。',
      },
    ],
  },
  ko: {
    h2: '받은편지함에 없던 모든 것',
    sub: '모든 뉴스레터를 위한 차분한 공간 — 그리고 어떤 것이 가치 있는지 알려주는 숫자.',
    tryLive: '지금 체험하기 ↑',
    cards: [
      {
        title: '집중되는 받은편지함',
        body: '각 뉴스레터가 저마다 조용한 받은편지함에 — 안 읽음·오늘·카테고리 탭으로 나뉘고, 실제로 읽는 순서로 정렬됩니다.',
      },
      {
        title: '읽을 가치가 있는 것 발견',
        body: '엄선한 카탈로그와 실시간 웹을 아우르는 하나의 순위 목록. 클릭 한 번으로 구독하고, 새 항목이 맞으면 알림을 설정하세요.',
      },
      {
        title: '의미 있는 읽기 습관',
        body: '연속 기록, 호별 읽은 시간, 자주 읽는 발신자, 요일×시간 히트맵. 받은편지함을 쓰레기장이 아니라 집중의 도구로.',
      },
      {
        title: '진짜로 되는 구독 해지',
        body: '버튼 하나로 발행사의 원클릭 수신거부를 시도하고, 이어서 수신거부 주소로 메일을 보냅니다. 둘 다 안 되면 발행사 페이지와 저희가 마무리할지 선택할 권한을 드립니다.',
      },
      {
        title: '방해 없는 리더',
        body: '라이트·다크·세피아·고대비 테마, 목차, 그리고 직접 고르는 본문 너비와 글자 크기를 갖춘 장문 읽기.',
      },
      {
        title: '어디서 읽든',
        body: '완전한 웹 앱, 네이티브 느낌의 iOS·Android 앱, Chrome / Firefox 클리퍼, 그리고 원하는 시간의 매일 요약.',
      },
    ],
  },
  de: {
    h2: 'Alles, was deinem Posteingang gefehlt hat',
    sub: 'Ein ruhiger Ort für jeden Newsletter — und die Zahlen, die zeigen, welche sich lohnen.',
    tryLive: 'Jetzt live testen ↑',
    cards: [
      {
        title: 'Ein fokussierter Posteingang',
        body: 'Jeder Newsletter in seinem eigenen ruhigen Posteingang — mit Tabs für Ungelesen, Heute und Kategorie, sortiert nach dem, was du wirklich liest.',
      },
      {
        title: 'Entdecke, was sich zu lesen lohnt',
        body: 'Eine einzige gerankte Liste über einen kuratierten Katalog und das Live-Web. Abonniere mit einem Klick; richte eine Benachrichtigung ein, wenn etwas Neues passt.',
      },
      {
        title: 'Lesegewohnheiten, die etwas bedeuten',
        body: 'Serien, Zeit pro Ausgabe, Top-Absender und eine Heatmap nach Tag und Stunde. Der Posteingang als Werkzeug für Aufmerksamkeit, nicht als Deponie.',
      },
      {
        title: 'Abmelden, das wirklich funktioniert',
        body: 'Ein Knopf versucht die Ein-Klick-Abmeldung des Anbieters und schreibt dann an dessen Abmelde-Adresse. Klappt beides nicht, bekommst du seine Seite — und die Wahl, uns den Rest zu überlassen.',
      },
      {
        title: 'Ein ablenkungsfreier Reader',
        body: 'Langform-Lesen mit hellen, dunklen, Sepia- und kontrastreichen Themes, einem Inhaltsverzeichnis und einer Breite und Schriftgröße nach Wahl.',
      },
      {
        title: 'Überall, wo du liest',
        body: 'Die vollständige Web-App, eine iOS- und Android-App mit nativem Gefühl, ein Chrome-/Firefox-Clipper und eine tägliche Zusammenfassung nach deinem Zeitplan.',
      },
    ],
  },
  pt: {
    h2: 'Tudo o que faltava na sua caixa de entrada',
    sub: 'Um lar tranquilo para cada newsletter — e os números para saber quais valem a pena.',
    tryLive: 'Experimente ao vivo ↑',
    cards: [
      {
        title: 'Uma caixa de entrada focada',
        body: 'Cada newsletter na sua própria caixa tranquila — com abas de Não lidas, Hoje e categoria, ordenadas pelo que você realmente lê.',
      },
      {
        title: 'Descubra o que vale a pena ler',
        body: 'Uma única lista ordenada sobre um catálogo selecionado e a web ao vivo. Assine com um clique; crie um alerta quando algo novo combinar.',
      },
      {
        title: 'Hábitos de leitura que significam algo',
        body: 'Sequências, tempo por edição, principais remetentes e um mapa de calor por hora e dia. A caixa de entrada como ferramenta de atenção, não um depósito.',
      },
      {
        title: 'Cancelamento que realmente funciona',
        body: 'Um botão tenta o cancelamento num clique do editor e depois escreve para o seu endereço de cancelamento. Se nenhum funcionar, recebe a página dele — e a opção de nós terminarmos.',
      },
      {
        title: 'Um leitor sem distrações',
        body: 'Leitura de formato longo com temas claro, escuro, sépia e de alto contraste, um índice e uma largura e tamanho de letra à sua escolha.',
      },
      {
        title: 'Em todo lugar onde você lê',
        body: 'O app web completo, um app iOS e Android com cara de nativo, um recortador para Chrome / Firefox e um resumo diário no seu horário.',
      },
    ],
  },
  it: {
    h2: 'Tutto ciò che mancava alla tua casella di posta',
    sub: 'Una casa tranquilla per ogni newsletter — e i numeri per capire quali valgono la pena.',
    tryLive: 'Provalo dal vivo ↑',
    cards: [
      {
        title: 'Una casella di posta dedicata',
        body: 'Ogni newsletter nella sua casella tranquilla — con schede Non lette, Oggi e categoria, ordinate in base a ciò che leggi davvero.',
      },
      {
        title: 'Scopri cosa vale la pena leggere',
        body: 'Un unico elenco ordinato su un catalogo selezionato e il web in tempo reale. Iscriviti con un clic; imposta un avviso quando qualcosa di nuovo corrisponde.',
      },
      {
        title: 'Abitudini di lettura che contano',
        body: 'Serie, tempo per edizione, mittenti principali e una heatmap per ora e giorno. La casella come strumento di attenzione, non una discarica.',
      },
      {
        title: 'Una disiscrizione che funziona davvero',
        body: 'Un pulsante prova la disiscrizione in un clic dell’editore, poi scrive al suo indirizzo di disiscrizione. Se nessuna funziona, ottieni la sua pagina — e la scelta di farci finire.',
      },
      {
        title: 'Un lettore senza distrazioni',
        body: 'Lettura long-form con temi chiaro, scuro, seppia e ad alto contrasto, un indice e larghezza e corpo del testo a tua scelta.',
      },
      {
        title: 'Ovunque tu legga',
        body: 'L’app web completa, un’app iOS e Android dal feeling nativo, un clipper per Chrome / Firefox e un riassunto giornaliero secondo i tuoi orari.',
      },
    ],
  },
  ru: {
    h2: 'Всё, чего не хватало вашему почтовому ящику',
    sub: 'Спокойный дом для каждой рассылки — и цифры, которые подскажут, какие из них стоят внимания.',
    tryLive: 'Попробовать вживую ↑',
    cards: [
      {
        title: 'Сфокусированный ящик',
        body: 'Каждая рассылка в своём спокойном ящике — вкладки «Непрочитанные», «Сегодня» и по категориям, отсортированные по тому, что вы действительно читаете.',
      },
      {
        title: 'Находите то, что стоит прочитать',
        body: 'Единый ранжированный список по отобранному каталогу и живому вебу. Подпишитесь в один клик; настройте оповещение, когда появится подходящее новое.',
      },
      {
        title: 'Привычки чтения, которые важны',
        body: 'Серии, время на выпуск, топ-отправители и тепловая карта по часам и дням. Ящик как инструмент внимания, а не свалка.',
      },
      {
        title: 'Отписка, которая действительно работает',
        body: 'Одна кнопка пробует отписку издателя в один клик, затем пишет на его адрес отписки. Если ни то, ни другое не сработало, вы получаете его страницу — и выбор, доделать ли это за вас.',
      },
      {
        title: 'Читалка без отвлечений',
        body: 'Чтение длинных текстов со светлой, тёмной, сепия и высококонтрастной темами, оглавлением и шириной и размером шрифта на ваш выбор.',
      },
      {
        title: 'Везде, где вы читаете',
        body: 'Полноценное веб-приложение, приложения для iOS и Android с нативным ощущением, клиппер для Chrome / Firefox и ежедневная сводка по вашему расписанию.',
      },
    ],
  },
  zh: {
    h2: '收件箱一直缺少的一切',
    sub: '为每份新闻通讯提供一个安静的家 — 以及告诉你哪些值得的数字。',
    tryLive: '立即体验 ↑',
    cards: [
      {
        title: '专注的收件箱',
        body: '每份新闻通讯都有自己安静的收件箱 — 按未读、今天和分类分标签，并按你真正阅读的内容排序。',
      },
      {
        title: '发现值得一读的内容',
        body: '一个覆盖精选目录和实时网络的排序列表。一键订阅；当有新的匹配时设置提醒。',
      },
      {
        title: '有意义的阅读习惯',
        body: '连续记录、每期用时、常读发件人，以及按小时和星期的热力图。让收件箱成为专注的工具，而不是垃圾场。',
      },
      {
        title: '真正有效的退订',
        body: '一个按钮先试出版方自己的一键退订，再给他们的退订地址发邮件。两者都不行时，你会拿到他们的页面——以及让我们代你完成的选择。',
      },
      {
        title: '无干扰的阅读器',
        body: '长文阅读，提供浅色、深色、护眼和高对比度主题、目录，以及由你决定的栏宽和字号。',
      },
      {
        title: '在你阅读的任何地方',
        body: '完整的网页应用、原生质感的 iOS 和 Android 应用、Chrome / Firefox 剪藏工具，以及按你的时间安排的每日摘要。',
      },
    ],
  },
  nl: {
    h2: 'Alles wat je inbox miste',
    sub: 'Eén rustige plek voor elke nieuwsbrief — en de cijfers om te zien welke de moeite waard zijn.',
    tryLive: 'Probeer het live ↑',
    cards: [
      {
        title: 'Een gefocuste inbox',
        body: 'Elke nieuwsbrief in zijn eigen rustige inbox — met tabs voor Ongelezen, Vandaag en categorie, gerangschikt op wat je echt leest.',
      },
      {
        title: 'Ontdek wat het lezen waard is',
        body: 'Eén gerangschikte lijst over een samengestelde catalogus en het live web. Abonneer met één klik; stel een melding in als er iets nieuws past.',
      },
      {
        title: 'Leesgewoonten die ertoe doen',
        body: 'Reeksen, tijd per editie, topafzenders en een heatmap per uur en dag. De inbox als hulpmiddel voor aandacht, geen stortplaats.',
      },
      {
        title: 'Uitschrijven dat echt werkt',
        body: 'Eén knop probeert de afmelding met één klik van de uitgever en mailt daarna hun afmeldadres. Werkt geen van beide, dan krijg je hun pagina — en de keuze om ons het af te laten maken.',
      },
      {
        title: 'Een afleidingsvrije lezer',
        body: 'Langvormig lezen met lichte, donkere, sepia- en hoogcontrastthema’s, een inhoudsopgave en een breedte en tekstgrootte die je zelf kiest.',
      },
      {
        title: 'Overal waar je leest',
        body: 'De volledige web-app, een iOS- en Android-app die native aanvoelt, een Chrome-/Firefox-clipper en een dagelijkse samenvatting op jouw schema.',
      },
    ],
  },
  pl: {
    h2: 'Wszystko, czego brakowało Twojej skrzynce',
    sub: 'Jedno spokojne miejsce dla każdego newslettera — i liczby, które mówią, które są tego warte.',
    tryLive: 'Wypróbuj na żywo ↑',
    cards: [
      {
        title: 'Skupiona skrzynka',
        body: 'Każdy newsletter we własnej spokojnej skrzynce — z zakładkami Nieprzeczytane, Dziś i kategoriami, uszeregowany według tego, co naprawdę czytasz.',
      },
      {
        title: 'Odkryj, co warto czytać',
        body: 'Jedna uszeregowana lista obejmująca wyselekcjonowany katalog i sieć na żywo. Subskrybuj jednym kliknięciem; ustaw alert, gdy pojawi się coś pasującego.',
      },
      {
        title: 'Nawyki czytania, które coś znaczą',
        body: 'Serie, czas na wydanie, najczęstsi nadawcy i mapa cieplna według godzin i dni. Skrzynka jako narzędzie uwagi, a nie wysypisko.',
      },
      {
        title: 'Wypisywanie, które naprawdę działa',
        body: 'Jeden przycisk próbuje wypisania jednym kliknięciem u wydawcy, a potem pisze na jego adres wypisu. Jeśli nic nie zadziała, dostajesz jego stronę — i wybór, czy mamy dokończyć.',
      },
      {
        title: 'Czytnik bez rozpraszaczy',
        body: 'Czytanie długich treści z motywami jasnym, ciemnym, sepia i wysokiego kontrastu, spisem treści oraz szerokością i rozmiarem pisma do wyboru.',
      },
      {
        title: 'Wszędzie, gdzie czytasz',
        body: 'Pełna aplikacja webowa, natywnie działająca aplikacja na iOS i Android, wtyczka do Chrome / Firefox oraz codzienne podsumowanie w Twoim rytmie.',
      },
    ],
  },
  tr: {
    h2: 'Gelen kutunuzda eksik olan her şey',
    sub: 'Her bülten için sakin bir yer — ve hangilerinin buna değer olduğunu söyleyen sayılar.',
    tryLive: 'Canlı deneyin ↑',
    cards: [
      {
        title: 'Odaklı bir gelen kutusu',
        body: 'Her bülten kendi sakin gelen kutusunda — Okunmadı, Bugün ve kategoriye göre sekmelerle, gerçekten okuduğunuza göre sıralanmış.',
      },
      {
        title: 'Okumaya değer olanı keşfedin',
        body: 'Seçkin bir katalog ve canlı web üzerinde tek bir sıralı liste. Tek tıkla abone olun; yeni bir şey eşleştiğinde bildirim ayarlayın.',
      },
      {
        title: 'Anlamlı okuma alışkanlıkları',
        body: 'Seriler, sayı başına süre, en çok okunan göndericiler ve saate-güne göre ısı haritası. Gelen kutusu bir çöplük değil, dikkat aracı olarak.',
      },
      {
        title: 'Gerçekten işe yarayan abonelikten çıkma',
        body: 'Tek düğme yayıncının tek tıkla abonelikten çıkma bağlantısını dener, sonra abonelik iptal adresine e-posta yazar. İkisi de olmazsa onun sayfasını ve işi bize bırakma seçeneğini alırsın.',
      },
      {
        title: 'Dikkat dağıtmayan bir okuyucu',
        body: 'Açık, koyu, sepya ve yüksek kontrastlı temalar, bir içindekiler tablosu ve kendi seçtiğin genişlik ile yazı boyutuyla uzun biçimli okuma.',
      },
      {
        title: 'Okuduğunuz her yerde',
        body: 'Tam web uygulaması, yerel hissi veren iOS ve Android uygulaması, Chrome / Firefox kırpıcısı ve programınıza göre günlük özet.',
      },
    ],
  },
  vi: {
    h2: 'Mọi thứ hộp thư của bạn còn thiếu',
    sub: 'Một nơi yên tĩnh cho mọi bản tin — và những con số cho biết cái nào đáng giá.',
    tryLive: 'Dùng thử trực tiếp ↑',
    cards: [
      {
        title: 'Hộp thư tập trung',
        body: 'Mỗi bản tin trong hộp thư yên tĩnh riêng — với các tab Chưa đọc, Hôm nay và theo danh mục, xếp theo những gì bạn thực sự đọc.',
      },
      {
        title: 'Khám phá điều đáng đọc',
        body: 'Một danh sách xếp hạng duy nhất trên một danh mục tuyển chọn và web trực tiếp. Đăng ký chỉ với một cú nhấp; đặt cảnh báo khi có nội dung mới phù hợp.',
      },
      {
        title: 'Thói quen đọc có ý nghĩa',
        body: 'Chuỗi ngày, thời gian mỗi số, người gửi hàng đầu và bản đồ nhiệt theo giờ và ngày. Hộp thư như một công cụ tập trung, không phải bãi rác.',
      },
      {
        title: 'Hủy đăng ký thực sự hiệu quả',
        body: 'Một nút thử liên kết hủy đăng ký một cú nhấp của nhà xuất bản, rồi gửi email tới địa chỉ hủy của họ. Nếu đều không được, bạn nhận trang của họ — và quyền chọn để chúng tôi làm nốt.',
      },
      {
        title: 'Trình đọc không xao nhãng',
        body: 'Đọc nội dung dài với giao diện sáng, tối, sepia và tương phản cao, mục lục, cùng chiều rộng và cỡ chữ do bạn chọn.',
      },
      {
        title: 'Ở mọi nơi bạn đọc',
        body: 'Ứng dụng web đầy đủ, ứng dụng iOS và Android cảm giác như bản địa, tiện ích cắt trang Chrome / Firefox và bản tóm tắt hằng ngày theo lịch của bạn.',
      },
    ],
  },
  id: {
    h2: 'Semua yang selama ini kurang dari kotak masuk Anda',
    sub: 'Satu tempat tenang untuk setiap newsletter — dan angka untuk tahu mana yang layak.',
    tryLive: 'Coba langsung ↑',
    cards: [
      {
        title: 'Kotak masuk yang fokus',
        body: 'Setiap newsletter di kotak masuknya sendiri yang tenang — dengan tab Belum dibaca, Hari ini, dan kategori, diurutkan menurut yang benar-benar Anda baca.',
      },
      {
        title: 'Temukan yang layak dibaca',
        body: 'Satu daftar berperingkat atas katalog pilihan dan web langsung. Berlangganan dengan sekali klik; setel peringatan saat ada yang baru cocok.',
      },
      {
        title: 'Kebiasaan membaca yang berarti',
        body: 'Rangkaian, waktu per edisi, pengirim teratas, dan peta panas per jam dan hari. Kotak masuk sebagai alat perhatian, bukan tempat sampah.',
      },
      {
        title: 'Berhenti berlangganan yang benar-benar berhasil',
        body: 'Satu tombol mencoba tautan berhenti langganan sekali klik milik penerbit, lalu mengirim email ke alamat berhenti langganan mereka. Jika keduanya gagal, Anda mendapat halaman mereka — dan pilihan membiarkan kami menyelesaikannya.',
      },
      {
        title: 'Pembaca tanpa gangguan',
        body: 'Membaca teks panjang dengan tema terang, gelap, sepia, dan kontras tinggi, daftar isi, serta lebar dan ukuran huruf pilihan Anda.',
      },
      {
        title: 'Di mana pun Anda membaca',
        body: 'Aplikasi web lengkap, aplikasi iOS & Android yang terasa native, pemotong Chrome / Firefox, dan ringkasan harian sesuai jadwal Anda.',
      },
    ],
  },
  cs: {
    h2: 'Vše, co vaší schránce chybělo',
    sub: 'Jedno klidné místo pro každý newsletter — a čísla, která řeknou, které stojí za to.',
    tryLive: 'Vyzkoušejte naživo ↑',
    cards: [
      {
        title: 'Soustředěná schránka',
        body: 'Každý newsletter ve vlastní klidné schránce — se záložkami Nepřečtené, Dnes a podle kategorie, seřazený podle toho, co opravdu čtete.',
      },
      {
        title: 'Objevte, co stojí za čtení',
        body: 'Jeden seřazený seznam napříč pečlivě vybraným katalogem a živým webem. Odebírejte jedním kliknutím; nastavte upozornění, když se objeví něco nového.',
      },
      {
        title: 'Čtenářské návyky, které mají smysl',
        body: 'Série, čas na vydání, nejčastější odesílatelé a tepelná mapa podle hodin a dnů. Schránka jako nástroj pozornosti, ne skládka.',
      },
      {
        title: 'Odhlášení, které opravdu funguje',
        body: 'Jedno tlačítko zkusí odhlášení jedním kliknutím u vydavatele a pak napíše na jeho odhlašovací adresu. Když neuspěje ani jedno, dostanete jeho stránku — a volbu, zda to máme dokončit.',
      },
      {
        title: 'Čtečka bez rozptylování',
        body: 'Čtení dlouhých textů se světlým, tmavým, sépiovým a vysoce kontrastním motivem, obsahem a šířkou i velikostí písma podle vás.',
      },
      {
        title: 'Všude, kde čtete',
        body: 'Plná webová aplikace, aplikace pro iOS a Android s nativním pocitem, ořezávač pro Chrome / Firefox a denní souhrn podle vašeho rozvrhu.',
      },
    ],
  },
  el: {
    h2: 'Όλα όσα έλειπαν από τα εισερχόμενά σας',
    sub: 'Ένα ήρεμο σπίτι για κάθε newsletter — και οι αριθμοί που δείχνουν ποια αξίζουν.',
    tryLive: 'Δοκιμάστε το ζωντανά ↑',
    cards: [
      {
        title: 'Ένα εστιασμένο εισερχόμενο',
        body: 'Κάθε newsletter στο δικό του ήρεμο εισερχόμενο — με καρτέλες Μη αναγνωσμένα, Σήμερα και ανά κατηγορία, ταξινομημένα με βάση αυτά που πραγματικά διαβάζετε.',
      },
      {
        title: 'Ανακαλύψτε τι αξίζει να διαβάσετε',
        body: 'Μία κατάταξη πάνω από έναν επιμελημένο κατάλογο και τον ζωντανό ιστό. Εγγραφείτε με ένα κλικ· ορίστε ειδοποίηση όταν κάτι νέο ταιριάζει.',
      },
      {
        title: 'Συνήθειες ανάγνωσης με νόημα',
        body: 'Σερί, χρόνος ανά τεύχος, κορυφαίοι αποστολείς και θερμικός χάρτης ανά ώρα και ημέρα. Τα εισερχόμενα ως εργαλείο προσοχής, όχι χωματερή.',
      },
      {
        title: 'Απεγγραφή που πραγματικά δουλεύει',
        body: 'Ένα κουμπί δοκιμάζει την απεγγραφή με ένα κλικ του εκδότη και μετά στέλνει email στη διεύθυνση απεγγραφής του. Αν δεν πιάσει καμία, παίρνετε τη σελίδα του — και την επιλογή να το τελειώσουμε εμείς.',
      },
      {
        title: 'Ένας αναγνώστης χωρίς περισπασμούς',
        body: 'Ανάγνωση μεγάλης φόρμας με φωτεινό, σκούρο, σέπια και υψηλής αντίθεσης θέμα, πίνακα περιεχομένων και πλάτος και μέγεθος γραμμάτων που επιλέγετε.',
      },
      {
        title: 'Όπου κι αν διαβάζετε',
        body: 'Η πλήρης εφαρμογή ιστού, μια εφαρμογή iOS και Android με φυσική αίσθηση, ένα clipper για Chrome / Firefox και μια καθημερινή σύνοψη στο πρόγραμμά σας.',
      },
    ],
  },
  sv: {
    h2: 'Allt som din inkorg har saknat',
    sub: 'Ett lugnt hem för varje nyhetsbrev — och siffrorna som visar vilka som är värda det.',
    tryLive: 'Prova det live ↑',
    cards: [
      {
        title: 'En fokuserad inkorg',
        body: 'Varje nyhetsbrev i sin egen lugna inkorg — med flikar för Olästa, Idag och kategori, rangordnade efter vad du faktiskt läser.',
      },
      {
        title: 'Upptäck vad som är värt att läsa',
        body: 'En rankad lista över en utvald katalog och det live webben. Prenumerera med ett klick; ställ in en avisering när något nytt matchar.',
      },
      {
        title: 'Läsvanor som betyder något',
        body: 'Serier, tid per utgåva, toppavsändare och en värmekarta per timme och dag. Inkorgen som ett verktyg för uppmärksamhet, inte en soptipp.',
      },
      {
        title: 'Avprenumeration som faktiskt fungerar',
        body: 'En knapp provar utgivarens egen avregistrering med ett klick och mejlar sedan deras avregistreringsadress. Funkar ingen av dem får du deras sida — och valet att låta oss avsluta.',
      },
      {
        title: 'En distraktionsfri läsare',
        body: 'Långläsning med ljust, mörkt, sepia och högkontrasttema, en innehållsförteckning och en bredd och textstorlek du väljer själv.',
      },
      {
        title: 'Överallt där du läser',
        body: 'Den fullständiga webbappen, en iOS- och Android-app med nativ känsla, en Chrome-/Firefox-klippare och en daglig sammanfattning enligt ditt schema.',
      },
    ],
  },
  uk: {
    h2: 'Усе, чого бракувало вашій скриньці',
    sub: 'Спокійне місце для кожної розсилки — і цифри, які підкажуть, які з них варті уваги.',
    tryLive: 'Спробувати наживо ↑',
    cards: [
      {
        title: 'Зосереджена скринька',
        body: 'Кожна розсилка у власній спокійній скриньці — з вкладками «Непрочитані», «Сьогодні» та за категоріями, упорядкована за тим, що ви справді читаєте.',
      },
      {
        title: 'Відкривайте те, що варто читати',
        body: 'Єдиний ранжований список за відібраним каталогом і живим вебом. Підписуйтесь одним кліком; налаштуйте сповіщення, коли з’явиться щось нове.',
      },
      {
        title: 'Звички читання, що мають значення',
        body: 'Серії, час на випуск, найпопулярніші відправники й теплова карта за годинами й днями. Скринька як інструмент уваги, а не смітник.',
      },
      {
        title: 'Відписка, що справді працює',
        body: 'Одна кнопка пробує відписку видавця в один клік, далі пише на його адресу відписки. Якщо не спрацювало ні те, ні те, ви отримуєте його сторінку — і вибір, чи доробити це за вас.',
      },
      {
        title: 'Читалка без відволікань',
        body: 'Читання довгих текстів зі світлою, темною, сепія та висококонтрастною темами, змістом і шириною та розміром шрифту на ваш вибір.',
      },
      {
        title: 'Скрізь, де ви читаєте',
        body: 'Повноцінний вебзастосунок, застосунки для iOS та Android із нативним відчуттям, кліпер для Chrome / Firefox і щоденний огляд за вашим розкладом.',
      },
    ],
  },
  th: {
    h2: 'ทุกสิ่งที่กล่องจดหมายของคุณเคยขาดไป',
    sub: 'บ้านที่สงบสำหรับจดหมายข่าวทุกฉบับ — และตัวเลขที่บอกว่าฉบับไหนคุ้มค่า',
    tryLive: 'ลองใช้งานสด ↑',
    cards: [
      {
        title: 'กล่องจดหมายที่มีสมาธิ',
        body: 'จดหมายข่าวแต่ละฉบับอยู่ในกล่องที่สงบของตัวเอง — แบ่งแท็บ ยังไม่ได้อ่าน วันนี้ และตามหมวดหมู่ จัดลำดับตามสิ่งที่คุณอ่านจริง',
      },
      {
        title: 'ค้นพบสิ่งที่ควรค่าแก่การอ่าน',
        body: 'รายการจัดอันดับเดียวครอบคลุมแคตตาล็อกคัดสรรและเว็บสด สมัครได้ในคลิกเดียว ตั้งการแจ้งเตือนเมื่อมีสิ่งใหม่ที่ตรงกัน',
      },
      {
        title: 'นิสัยการอ่านที่มีความหมาย',
        body: 'สถิติต่อเนื่อง เวลาต่อฉบับ ผู้ส่งยอดนิยม และแผนที่ความร้อนรายชั่วโมงต่อวัน กล่องจดหมายในฐานะเครื่องมือของสมาธิ ไม่ใช่ที่ทิ้งขยะ',
      },
      {
        title: 'การยกเลิกที่ได้ผลจริง',
        body: 'ปุ่มเดียวลองลิงก์ยกเลิกการสมัครแบบคลิกเดียวของผู้เผยแพร่ แล้วส่งอีเมลไปยังที่อยู่ยกเลิกของเขา ถ้าไม่สำเร็จทั้งสองทาง คุณจะได้หน้าเว็บของเขา และเลือกได้ว่าจะให้เราทำต่อให้',
      },
      {
        title: 'โปรแกรมอ่านที่ปราศจากสิ่งรบกวน',
        body: 'การอ่านเนื้อหายาวด้วยธีมสว่าง มืด ซีเปีย และคอนทราสต์สูง สารบัญ และความกว้างกับขนาดตัวอักษรที่คุณเลือกเอง',
      },
      {
        title: 'ทุกที่ที่คุณอ่าน',
        body: 'เว็บแอปครบครัน แอป iOS และ Android ที่ให้ความรู้สึกเหมือนเนทีฟ ตัวคลิปสำหรับ Chrome / Firefox และสรุปรายวันตามตารางของคุณ',
      },
    ],
  },
};

/**
 * Landing feature showcase — a grid of six product pillars, each paired with a
 * small inline mock of the real surface. Every visual is inline SVG/CSS (no
 * image fetch) so the Lighthouse perf gate stays green and the brand palette
 * adapts to dark mode automatically through the token CSS variables. Mocks are
 * decorative (`aria-hidden`); the heading + copy carry the meaning.
 */
export function FeatureShowcase() {
  const t = useCopy(COPY);
  const [inbox, discover, habits, unsubscribe, reader, everywhere] = t.cards;
  return (
    <section
      aria-labelledby="features-heading"
      className="border-y border-[color:var(--n-200)] bg-[color:var(--n-100)]"
    >
      <div className="mx-auto max-w-6xl px-6 py-20">
        <div className="mx-auto max-w-2xl text-center">
          <h2
            id="features-heading"
            className="text-balance text-3xl font-semibold tracking-tight text-[color:var(--n-900)] sm:text-4xl"
          >
            {t.h2}
          </h2>
          <p className="mt-4 text-balance text-base text-[color:var(--text-muted)] sm:text-lg">
            {t.sub}
          </p>
        </div>

        <ul className="mt-14 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <FeatureCard title={inbox!.title} body={inbox!.body} mock={<InboxMock />} />
          <FeatureCard
            title={discover!.title}
            body={discover!.body}
            mock={<DiscoverMock />}
            cta={
              <a
                href="#try-search"
                className="text-sm font-medium text-[color:var(--accent)] hover:underline"
              >
                {t.tryLive}
              </a>
            }
          />
          <FeatureCard title={habits!.title} body={habits!.body} mock={<HeatmapMock />} />
          <FeatureCard
            title={unsubscribe!.title}
            body={unsubscribe!.body}
            mock={<UnsubscribeMock />}
            pro
          />
          <FeatureCard title={reader!.title} body={reader!.body} mock={<ReaderMock />} />
          <FeatureCard title={everywhere!.title} body={everywhere!.body} mock={<PlatformsMock />} />
        </ul>
      </div>
    </section>
  );
}

function FeatureCard({
  title,
  body,
  mock,
  cta,
  pro = false,
}: {
  title: string;
  body: string;
  mock: ReactNode;
  cta?: ReactNode;
  /**
   * Tag the card as a paid feature.
   *
   * The showcase sells six headline capabilities with no tier context, so a
   * Pro-only one reads as included. "Pro" stays untranslated in every locale —
   * it names the plan and has to match the badge in the app and the column on
   * `/pricing` — which is also why this is a structural prop rather than copy.
   *
   * **The badge is suppressed unless `PAYWALL` is on.** Nothing in the product
   * withholds this feature — `PLAN_ENFORCEMENT` is pinned false, so `requirePlan`
   * is a no-op — and the same page says "every feature is open". A Pro badge on
   * something everyone can use *is* that contradiction, so the tag is kept as
   * data and only painted if a paywall is ever switched on.
   */
  pro?: boolean;
}) {
  const showPro = pro && PAYWALL;
  return (
    <li className="flex flex-col overflow-hidden rounded-2xl border border-[color:var(--n-200)] bg-[color:var(--n-50)] shadow-sm">
      <div
        aria-hidden
        className="flex h-40 items-stretch overflow-hidden border-b border-[color:var(--n-200)] bg-[color:var(--n-100)] p-4"
      >
        {mock}
      </div>
      <div className="p-5">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-base font-semibold text-[color:var(--n-900)]">{title}</h3>
          {showPro ? (
            <span className="shrink-0 rounded bg-[color:var(--accent)] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[color:var(--n-50)]">
              Pro
            </span>
          ) : null}
        </div>
        <p className="mt-2 text-sm leading-relaxed text-[color:var(--text-muted)]">{body}</p>
        {cta ? <div className="mt-3">{cta}</div> : null}
      </div>
    </li>
  );
}

/* -------------------------------------------------------------------------- */
/*  Inline mocks — all token-driven, no image fetch, dark-mode aware.         */
/* -------------------------------------------------------------------------- */

const AVATAR_TINTS = ['var(--accent)', 'var(--success)', 'var(--spend)'];

function InboxMock() {
  const tabs = ['Inbox', 'Unread', 'Today'];
  const rows = [
    { tint: 0, price: '$15/mo' },
    { tint: 1, price: null },
    { tint: 2, price: '$40/mo' },
  ];
  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex gap-1.5">
        {tabs.map((t, i) => (
          <span
            key={t}
            className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium ${
              i === 0
                ? 'bg-[color:var(--accent)] text-[color:var(--n-50)]'
                : 'border border-[color:var(--n-200)] text-[color:var(--text-muted)]'
            }`}
          >
            {t}
          </span>
        ))}
      </div>
      <div className="flex flex-col gap-1.5">
        {rows.map((r, i) => (
          <div
            key={i}
            className="flex items-center gap-2 rounded-lg border border-[color:var(--n-200)] bg-[color:var(--n-50)] px-2 py-1.5"
          >
            <span
              className="h-5 w-5 shrink-0 rounded-full opacity-80"
              style={{ background: AVATAR_TINTS[r.tint] }}
            />
            <span className="flex-1">
              <span className="block h-1.5 w-3/4 rounded-full bg-[color:var(--n-300)]" />
              <span className="mt-1 block h-1.5 w-1/2 rounded-full bg-[color:var(--n-200)]" />
            </span>
            {r.price && (
              <span className="rounded px-1.5 py-0.5 text-[9px] font-medium text-[color:var(--success)]">
                {r.price}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function DiscoverMock() {
  const results = [
    { name: 'The Information', hot: true },
    { name: 'Big Technology', hot: false },
  ];
  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex items-center gap-1.5 rounded-full border border-[color:var(--n-200)] bg-[color:var(--n-50)] px-2.5 py-1.5">
        <svg viewBox="0 0 24 24" className="h-3 w-3 text-[color:var(--text-muted)]" aria-hidden>
          <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
          <line x1="16" y1="16" x2="21" y2="21" stroke="currentColor" strokeWidth="2" />
        </svg>
        <span className="text-[11px] text-[color:var(--n-900)]">technology</span>
      </div>
      {results.map((r) => (
        <div
          key={r.name}
          className="flex items-center gap-2 rounded-lg border border-[color:var(--n-200)] bg-[color:var(--n-50)] px-2 py-1.5"
        >
          <span className="flex-1 truncate text-[11px] font-medium text-[color:var(--n-900)]">
            {r.name}
            {r.hot && (
              <HomeIcons.Flame
                size={11}
                aria-hidden
                className="ml-1 inline align-[-1px] text-[color:var(--spend)]"
              />
            )}
          </span>
          <span className="rounded-full bg-[color:var(--accent)] px-2 py-0.5 text-[9px] font-semibold text-[color:var(--n-50)]">
            Subscribe
          </span>
        </div>
      ))}
    </div>
  );
}

function HeatmapMock() {
  // Deterministic intensity grid — 7 cols (days) × 4 rows (hour bands). Capped
  // width keeps the square cells small enough to sit inside the mock frame.
  const cells = Array.from({ length: 28 }, (_, i) => {
    const v = (Math.sin(i * 1.7) + 1) / 2; // 0..1, stable
    return Math.round(v * 100) / 100;
  });
  return (
    <div className="flex w-full flex-col justify-center">
      <div className="mx-auto grid w-full max-w-[180px] grid-cols-7 gap-1">
        {cells.map((v, i) => (
          <span
            key={i}
            className="aspect-square rounded-[3px]"
            style={{ background: 'var(--accent)', opacity: 0.12 + v * 0.8 }}
          />
        ))}
      </div>
      <div className="mx-auto mt-1.5 flex w-full max-w-[180px] items-center justify-between text-[9px] text-[color:var(--text-muted)]">
        <span>Mon</span>
        <span>Sun</span>
      </div>
    </div>
  );
}

function UnsubscribeMock() {
  const steps = ['One-click', 'Email', 'Your call'];
  return (
    <div className="flex w-full flex-col items-center justify-center gap-3">
      <div className="flex items-center gap-1">
        {steps.map((s, i) => (
          <div key={s} className="flex items-center gap-1">
            <span className="flex flex-col items-center gap-1">
              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[color:var(--accent)] text-[10px] font-semibold text-[color:var(--n-50)]">
                {i + 1}
              </span>
              <span className="text-[9px] text-[color:var(--text-muted)]">{s}</span>
            </span>
            {i < steps.length - 1 && <span className="mb-3 text-[color:var(--n-300)]">→</span>}
          </div>
        ))}
      </div>
      <span className="rounded-md border border-[color:var(--n-200)] bg-[color:var(--n-50)] px-2.5 py-1 text-[10px] font-medium text-[color:var(--n-900)]">
        Unsubscribe
      </span>
    </div>
  );
}

function ReaderMock() {
  const dots = ['var(--n-50)', 'var(--n-900)', 'var(--spend)'];
  return (
    <div className="flex w-full flex-col gap-2 rounded-lg border border-[color:var(--n-200)] bg-[color:var(--n-50)] p-3">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-[color:var(--n-900)]">Aa</span>
        <div className="flex gap-1">
          {dots.map((d, i) => (
            <span
              key={i}
              className="h-3 w-3 rounded-full border border-[color:var(--n-300)]"
              style={{ background: d }}
            />
          ))}
        </div>
      </div>
      <div className="space-y-1.5">
        <span className="block h-1.5 w-full rounded-full bg-[color:var(--n-300)]" />
        <span className="block h-1.5 w-11/12 rounded-full bg-[color:var(--n-200)]" />
        <span className="block h-1.5 w-full rounded-full bg-[color:var(--n-200)]" />
        <span className="block h-1.5 w-2/3 rounded-full bg-[color:var(--n-200)]" />
      </div>
    </div>
  );
}

function PlatformsMock() {
  const platforms = ['Web', 'iOS', 'Android', 'Extension', 'Digest'];
  return (
    <div className="flex w-full flex-wrap content-center items-center justify-center gap-2">
      {platforms.map((p) => (
        <span
          key={p}
          className="rounded-full border border-[color:var(--n-200)] bg-[color:var(--n-50)] px-3 py-1 text-[11px] font-medium text-[color:var(--n-900)]"
        >
          {p}
        </span>
      ))}
      <Numeric
        variant="tnum"
        className="mt-1 w-full text-center text-[10px] text-[color:var(--text-muted)]"
      >
        One account · everywhere you read
      </Numeric>
    </div>
  );
}
