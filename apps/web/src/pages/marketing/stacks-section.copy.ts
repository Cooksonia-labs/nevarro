import type { LocalizedCopy } from '../../lib/i18n/language';

/**
 * Copy for the landing's Stacks section, translated into every supported
 * language. Split out of `stacks-section.tsx` for the same reason
 * `value.copy.ts` and `sections.copy.ts` are split from their components:
 * twenty dictionaries dwarf the markup that renders them.
 *
 * "Stacks" itself and the mock's labels are deliberately NOT here — they are
 * constants in the component, which explains why they stay English.
 */

export interface StackBeat {
  title: string;
  body: string;
}

export interface StacksCopy {
  h2: string;
  sub: string;
  beats: StackBeat[];
  cta: string;
}

/** Exported so a test can assert every supported language is covered — this
 *  section is fully translated, and a newly added language should fail the
 *  build here rather than silently fall back to English on a live page. */
export const STACKS_COPY: LocalizedCopy<StacksCopy> = {
  en: {
    h2: 'Build a reading list that actually teaches you something.',
    sub: 'A stack is a shelf you name and fill with newsletters that belong together. Nevarro then keeps pointing you at the ones you’re missing — and you can hand the whole shelf to a friend as a link.',
    beats: [
      {
        title: 'Curate by subject, not by sender',
        body: 'Group the newsletters that cover one thing — “Monday econ reads”, “Design systems”, “Climate, seriously” — and open the shelf instead of hunting the inbox.',
      },
      {
        title: 'Get pointed past what you already read',
        body: 'Add a newsletter and Nevarro suggests more in that same subject that you don’t follow yet. Your stack widens into the topic instead of circling the three names you already know.',
      },
      {
        title: 'Share it, or borrow one',
        body: 'Turn any stack into a link that opens without an account, and browse what other readers have curated. Subscribe to a whole stack, not one newsletter at a time.',
      },
    ],
    cta: 'Start your first stack — free',
  },
  fr: {
    h2: 'Composez une liste de lecture qui vous apprend vraiment quelque chose.',
    sub: 'Un stack est une étagère que vous nommez et remplissez d’infolettres qui vont ensemble. Nevarro vous signale ensuite celles qui vous manquent — et vous pouvez confier l’étagère entière à un ami sous forme de lien.',
    beats: [
      {
        title: 'Classez par sujet, pas par expéditeur',
        body: 'Regroupez les infolettres qui traitent d’un même thème — « Lectures éco du lundi », « Design systems », « Le climat, sérieusement » — et ouvrez l’étagère au lieu de fouiller la boîte de réception.',
      },
      {
        title: 'Allez au-delà de ce que vous lisez déjà',
        body: 'Ajoutez une infolettre et Nevarro en propose d’autres sur le même sujet, que vous ne suivez pas encore. Votre stack s’élargit au thème au lieu de tourner autour des trois noms que vous connaissez déjà.',
      },
      {
        title: 'Partagez-le, ou empruntez celui d’un autre',
        body: 'Transformez n’importe quel stack en lien qui s’ouvre sans compte, et parcourez ce que d’autres lecteurs ont composé. Abonnez-vous à un stack entier, pas à une infolettre à la fois.',
      },
    ],
    cta: 'Créez votre premier stack — gratuit',
  },
  es: {
    h2: 'Arma una lista de lectura que de verdad te enseñe algo.',
    sub: 'Un stack es un estante al que pones nombre y llenas con newsletters que van juntas. Nevarro te va señalando las que te faltan — y puedes pasarle el estante entero a un amigo como enlace.',
    beats: [
      {
        title: 'Agrupa por tema, no por remitente',
        body: 'Reúne las newsletters que tratan de una misma cosa — «Lecturas de economía del lunes», «Design systems», «Clima, en serio» — y abre el estante en vez de rebuscar en la bandeja.',
      },
      {
        title: 'Que te lleven más allá de lo que ya lees',
        body: 'Añade una newsletter y Nevarro te sugiere más del mismo tema que aún no sigues. Tu stack se abre al tema en lugar de dar vueltas a los tres nombres que ya conoces.',
      },
      {
        title: 'Compártelo, o toma prestado uno',
        body: 'Convierte cualquier stack en un enlace que se abre sin cuenta, y explora lo que otros lectores han montado. Suscríbete a un stack entero, no a un boletín cada vez.',
      },
    ],
    cta: 'Crea tu primer stack — gratis',
  },
  de: {
    h2: 'Bau dir eine Leseliste, die dir wirklich etwas beibringt.',
    sub: 'Ein Stack ist ein Regal, dem du einen Namen gibst und das du mit Newslettern füllst, die zusammengehören. Nevarro zeigt dir dann laufend, was dir noch fehlt — und du kannst das ganze Regal als Link weitergeben.',
    beats: [
      {
        title: 'Nach Thema sortieren, nicht nach Absender',
        body: 'Fasse die Newsletter zusammen, die ein Thema abdecken — „Montags-Wirtschaft“, „Design Systems“, „Klima, ernsthaft“ — und öffne das Regal, statt den Posteingang zu durchsuchen.',
      },
      {
        title: 'Über das hinaus, was du ohnehin liest',
        body: 'Füge einen Newsletter hinzu, und Nevarro schlägt weitere zum selben Thema vor, denen du noch nicht folgst. Dein Stack wächst ins Thema hinein, statt um die drei bekannten Namen zu kreisen.',
      },
      {
        title: 'Teile ihn — oder leih dir einen',
        body: 'Mach aus jedem Stack einen Link, der sich ohne Konto öffnet, und stöbere in dem, was andere zusammengestellt haben. Abonniere einen ganzen Stack statt einzelner Newsletter.',
      },
    ],
    cta: 'Ersten Stack anlegen — kostenlos',
  },
  pt: {
    h2: 'Monte uma lista de leitura que realmente te ensina alguma coisa.',
    sub: 'Um stack é uma prateleira que você nomeia e enche com newsletters que combinam. O Nevarro então continua apontando as que faltam — e você pode entregar a prateleira inteira a um amigo como link.',
    beats: [
      {
        title: 'Organize por assunto, não por remetente',
        body: 'Junte as newsletters que cobrem um mesmo tema — “Leituras de economia de segunda”, “Design systems”, “Clima, a sério” — e abra a prateleira em vez de garimpar a caixa de entrada.',
      },
      {
        title: 'Vá além do que você já lê',
        body: 'Adicione uma newsletter e o Nevarro sugere mais do mesmo assunto que você ainda não acompanha. Seu stack se abre para o tema em vez de girar em torno dos três nomes de sempre.',
      },
      {
        title: 'Compartilhe, ou pegue um emprestado',
        body: 'Transforme qualquer stack em um link que abre sem conta, e explore o que outros leitores montaram. Assine um stack inteiro, não um boletim de cada vez.',
      },
    ],
    cta: 'Crie seu primeiro stack — grátis',
  },
  it: {
    h2: 'Costruisci una lista di lettura che ti insegni davvero qualcosa.',
    sub: 'Uno stack è uno scaffale a cui dai un nome e che riempi con le newsletter che stanno bene insieme. Nevarro continua poi a segnalarti quelle che ti mancano — e puoi passare l’intero scaffale a un amico come link.',
    beats: [
      {
        title: 'Raccogli per argomento, non per mittente',
        body: 'Metti insieme le newsletter che parlano della stessa cosa — «Letture di economia del lunedì», «Design system», «Clima, sul serio» — e apri lo scaffale invece di frugare nella posta.',
      },
      {
        title: 'Spingiti oltre quello che leggi già',
        body: 'Aggiungi una newsletter e Nevarro te ne propone altre sullo stesso argomento che ancora non segui. Il tuo stack si allarga al tema invece di girare intorno ai tre nomi che conosci.',
      },
      {
        title: 'Condividilo, o prendine uno in prestito',
        body: 'Trasforma qualsiasi stack in un link che si apre senza account, e sfoglia quello che altri lettori hanno costruito. Iscriviti a uno stack intero, non a una newsletter alla volta.',
      },
    ],
    cta: 'Crea il tuo primo stack — gratis',
  },
  nl: {
    h2: 'Stel een leeslijst samen waar je echt iets van opsteekt.',
    sub: 'Een stack is een plank die je een naam geeft en vult met nieuwsbrieven die bij elkaar horen. Nevarro blijft je vervolgens wijzen op wat je mist — en je kunt de hele plank als link aan een vriend geven.',
    beats: [
      {
        title: 'Orden op onderwerp, niet op afzender',
        body: 'Zet de nieuwsbrieven over één onderwerp bij elkaar — “Maandag economie”, “Design systems”, “Klimaat, serieus” — en open de plank in plaats van je inbox uit te kammen.',
      },
      {
        title: 'Verder dan wat je al leest',
        body: 'Voeg een nieuwsbrief toe en Nevarro stelt er meer voor over hetzelfde onderwerp die je nog niet volgt. Je stack groeit het thema in, in plaats van rond te blijven cirkelen bij drie bekende namen.',
      },
      {
        title: 'Deel hem, of leen er een',
        body: 'Maak van elke stack een link die zonder account opent, en blader door wat andere lezers hebben samengesteld. Abonneer je op een hele stack, niet op één nieuwsbrief tegelijk.',
      },
    ],
    cta: 'Maak je eerste stack — gratis',
  },
  pl: {
    h2: 'Zbuduj listę lektur, która naprawdę czegoś cię uczy.',
    sub: 'Stack to półka, którą nazywasz i zapełniasz newsletterami pasującymi do siebie. Nevarro dalej podpowiada ci te, których brakuje — a całą półkę możesz przekazać znajomemu jako link.',
    beats: [
      {
        title: 'Porządkuj według tematu, nie nadawcy',
        body: 'Zbierz newslettery o jednej rzeczy — „Poniedziałkowa ekonomia”, „Design systems”, „Klimat, na poważnie” — i otwieraj półkę zamiast przekopywać skrzynkę.',
      },
      {
        title: 'Wyjdź poza to, co już czytasz',
        body: 'Dodaj newsletter, a Nevarro zaproponuje kolejne z tego samego tematu, których jeszcze nie śledzisz. Twój stack rozrasta się w temat, zamiast krążyć wokół trzech znanych nazw.',
      },
      {
        title: 'Udostępnij go albo pożycz cudzy',
        body: 'Zamień dowolny stack w link, który otwiera się bez konta, i przeglądaj to, co złożyli inni czytelnicy. Zasubskrybuj cały stack, a nie jeden newsletter naraz.',
      },
    ],
    cta: 'Załóż pierwszy stack — za darmo',
  },
  cs: {
    h2: 'Sestavte si čtecí seznam, který vás opravdu něco naučí.',
    sub: 'Stack je police, které dáte jméno a naplníte ji newslettery, co patří k sobě. Nevarro vám pak dál ukazuje ty, které vám chybí — a celou polici můžete předat příteli jako odkaz.',
    beats: [
      {
        title: 'Třiďte podle tématu, ne podle odesílatele',
        body: 'Dejte dohromady newslettery o jedné věci — „Pondělní ekonomie“, „Design systems“, „Klima, vážně“ — a otevřete polici místo prohrabávání schránky.',
      },
      {
        title: 'Dostaňte se dál než k tomu, co už čtete',
        body: 'Přidejte newsletter a Nevarro nabídne další ze stejného tématu, které zatím nesledujete. Váš stack se rozšíří do tématu místo kroužení kolem tří známých jmen.',
      },
      {
        title: 'Sdílejte ho, nebo si půjčte cizí',
        body: 'Proměňte kterýkoli stack v odkaz, který se otevře bez účtu, a projděte si, co poskládali ostatní čtenáři. Odebírejte celý stack, ne jeden newsletter po druhém.',
      },
    ],
    cta: 'Založte první stack — zdarma',
  },
  el: {
    h2: 'Φτιάξτε μια λίστα ανάγνωσης που πραγματικά σας μαθαίνει κάτι.',
    sub: 'Ένα stack είναι ένα ράφι που ονομάζετε και γεμίζετε με newsletter που πάνε μαζί. Το Nevarro σας δείχνει έπειτα αυτά που σας λείπουν — και μπορείτε να δώσετε ολόκληρο το ράφι σε έναν φίλο ως σύνδεσμο.',
    beats: [
      {
        title: 'Οργανώστε ανά θέμα, όχι ανά αποστολέα',
        body: 'Μαζέψτε τα newsletter που καλύπτουν ένα θέμα — «Δευτέρα, οικονομία», «Design systems», «Κλίμα, στα σοβαρά» — και ανοίξτε το ράφι αντί να ψάχνετε στα εισερχόμενα.',
      },
      {
        title: 'Πηγαίνετε πέρα από όσα ήδη διαβάζετε',
        body: 'Προσθέστε ένα newsletter και το Nevarro προτείνει κι άλλα στο ίδιο θέμα που δεν ακολουθείτε ακόμη. Το stack σας ανοίγει στο θέμα αντί να γυρίζει γύρω από τα τρία γνωστά ονόματα.',
      },
      {
        title: 'Μοιραστείτε το ή δανειστείτε ένα',
        body: 'Κάντε οποιοδήποτε stack σύνδεσμο που ανοίγει χωρίς λογαριασμό και δείτε τι έχουν φτιάξει άλλοι αναγνώστες. Εγγραφείτε σε ολόκληρο stack, όχι σε ένα newsletter τη φορά.',
      },
    ],
    cta: 'Ξεκινήστε το πρώτο σας stack — δωρεάν',
  },
  sv: {
    h2: 'Bygg en läslista som faktiskt lär dig något.',
    sub: 'En stack är en hylla du namnger och fyller med nyhetsbrev som hör ihop. Nevarro fortsätter sedan peka ut dem du missar — och du kan ge hela hyllan till en vän som en länk.',
    beats: [
      {
        title: 'Sortera efter ämne, inte efter avsändare',
        body: 'Samla nyhetsbreven som handlar om en sak — ”Måndagens ekonomi”, ”Design systems”, ”Klimat, på allvar” — och öppna hyllan i stället för att leta i inkorgen.',
      },
      {
        title: 'Kom längre än det du redan läser',
        body: 'Lägg till ett nyhetsbrev så föreslår Nevarro fler i samma ämne som du inte följer än. Din stack växer in i ämnet i stället för att kretsa kring de tre namn du redan kan.',
      },
      {
        title: 'Dela den, eller låna någon annans',
        body: 'Gör vilken stack som helst till en länk som öppnas utan konto, och bläddra bland det andra läsare satt ihop. Prenumerera på en hel stack, inte ett nyhetsbrev i taget.',
      },
    ],
    cta: 'Skapa din första stack — gratis',
  },
  tr: {
    h2: 'Size gerçekten bir şey öğreten bir okuma listesi kurun.',
    sub: 'Stack, adını sizin koyduğunuz ve birbirine ait bültenlerle doldurduğunuz bir raftır. Nevarro sonrasında eksik kalanları göstermeyi sürdürür — ve rafın tamamını bir arkadaşınıza bağlantı olarak verebilirsiniz.',
    beats: [
      {
        title: 'Gönderene göre değil, konuya göre toplayın',
        body: 'Tek bir konuyu işleyen bültenleri bir araya getirin — “Pazartesi ekonomi okumaları”, “Design systems”, “Ciddi ciddi iklim” — ve gelen kutusunu eşelemek yerine rafı açın.',
      },
      {
        title: 'Zaten okuduklarınızın ötesine geçin',
        body: 'Bir bülten ekleyin, Nevarro aynı konuda henüz takip etmediklerinizi önersin. Stack’iniz bildiğiniz üç ismin etrafında dönmek yerine konunun içine doğru genişler.',
      },
      {
        title: 'Paylaşın ya da birinden ödünç alın',
        body: 'Herhangi bir stack’i hesapsız açılan bir bağlantıya dönüştürün, diğer okurların derlediklerine göz atın. Bir stack’in tamamına abone olun, tek tek bültenlere değil.',
      },
    ],
    cta: 'İlk stack’inizi kurun — ücretsiz',
  },
  ru: {
    h2: 'Соберите список чтения, который действительно чему-то учит.',
    sub: 'Stack — это полка, которой вы даёте имя и наполняете рассылками, подходящими друг к другу. Дальше Nevarro подсказывает, чего вам не хватает, — а всю полку можно передать другу ссылкой.',
    beats: [
      {
        title: 'Собирайте по теме, а не по отправителю',
        body: 'Соберите рассылки об одном и том же — «Экономика по понедельникам», «Design systems», «Климат, всерьёз» — и открывайте полку вместо раскопок в почте.',
      },
      {
        title: 'Выходите за пределы того, что уже читаете',
        body: 'Добавьте рассылку, и Nevarro предложит другие по той же теме, на которые вы ещё не подписаны. Ваш stack прорастает в тему, а не кружит вокруг трёх знакомых имён.',
      },
      {
        title: 'Поделитесь им — или возьмите чужой',
        body: 'Превратите любой stack в ссылку, которая открывается без аккаунта, и смотрите, что собрали другие читатели. Подпишитесь на целый stack, а не на одну рассылку за раз.',
      },
    ],
    cta: 'Создать первый stack — бесплатно',
  },
  uk: {
    h2: 'Складіть список читання, який справді чогось вас навчить.',
    sub: 'Stack — це полиця, якій ви даєте назву й наповнюєте розсилками, що пасують одна одній. Далі Nevarro підказує, чого бракує, — а всю полицю можна передати другові посиланням.',
    beats: [
      {
        title: 'Збирайте за темою, а не за відправником',
        body: 'Зберіть розсилки про одну річ — «Економіка по понеділках», «Design systems», «Клімат, серйозно» — і відкривайте полицю замість розкопок у пошті.',
      },
      {
        title: 'Вийдіть за межі того, що вже читаєте',
        body: 'Додайте розсилку, і Nevarro запропонує інші з тієї ж теми, на які ви ще не підписані. Ваш stack росте вглиб теми, а не кружляє навколо трьох знайомих імен.',
      },
      {
        title: 'Поділіться ним — або позичте чужий',
        body: 'Перетворіть будь-який stack на посилання, що відкривається без акаунта, і гортайте те, що зібрали інші читачі. Підпишіться на цілий stack, а не на одну розсилку за раз.',
      },
    ],
    cta: 'Створити перший stack — безкоштовно',
  },
  vi: {
    h2: 'Dựng một danh sách đọc thực sự dạy bạn điều gì đó.',
    sub: 'Stack là một kệ sách bạn tự đặt tên và xếp vào những bản tin thuộc về nhau. Nevarro sau đó tiếp tục chỉ cho bạn những gì còn thiếu — và bạn có thể trao cả kệ cho bạn bè bằng một đường liên kết.',
    beats: [
      {
        title: 'Sắp theo chủ đề, không theo người gửi',
        body: 'Gom những bản tin cùng nói về một thứ — “Kinh tế thứ Hai”, “Design systems”, “Khí hậu, nghiêm túc” — rồi mở kệ thay vì lục hộp thư.',
      },
      {
        title: 'Đi xa hơn những gì bạn đã đọc',
        body: 'Thêm một bản tin và Nevarro gợi ý thêm những bản tin cùng chủ đề mà bạn chưa theo dõi. Stack của bạn mở rộng vào chủ đề thay vì quẩn quanh ba cái tên quen thuộc.',
      },
      {
        title: 'Chia sẻ nó, hoặc mượn của người khác',
        body: 'Biến bất kỳ stack nào thành đường liên kết mở được mà không cần tài khoản, và xem những gì độc giả khác đã dựng. Đăng ký cả một stack, thay vì từng bản tin một.',
      },
    ],
    cta: 'Tạo stack đầu tiên — miễn phí',
  },
  id: {
    h2: 'Susun daftar bacaan yang benar-benar mengajari Anda sesuatu.',
    sub: 'Stack adalah rak yang Anda beri nama dan isi dengan newsletter yang saling berkaitan. Nevarro lalu terus menunjukkan yang belum Anda punya — dan Anda bisa memberikan seluruh rak itu ke teman sebagai tautan.',
    beats: [
      {
        title: 'Kelompokkan per topik, bukan per pengirim',
        body: 'Kumpulkan newsletter yang membahas satu hal — “Bacaan ekonomi Senin”, “Design systems”, “Iklim, serius” — lalu buka raknya alih-alih mengaduk kotak masuk.',
      },
      {
        title: 'Melangkah lebih jauh dari yang sudah Anda baca',
        body: 'Tambahkan satu newsletter dan Nevarro menyarankan lebih banyak di topik yang sama yang belum Anda ikuti. Stack Anda melebar ke topiknya, bukan berputar di tiga nama yang itu-itu saja.',
      },
      {
        title: 'Bagikan, atau pinjam milik orang lain',
        body: 'Ubah stack mana pun menjadi tautan yang terbuka tanpa akun, dan telusuri yang disusun pembaca lain. Berlangganan satu stack penuh, bukan satu buletin setiap kali.',
      },
    ],
    cta: 'Mulai stack pertama Anda — gratis',
  },
  th: {
    h2: 'สร้างรายการอ่านที่สอนคุณได้จริง ๆ',
    sub: 'Stack คือชั้นวางที่คุณตั้งชื่อเองและใส่จดหมายข่าวที่เข้ากันไว้ด้วยกัน จากนั้น Nevarro จะคอยชี้ให้เห็นเล่มที่คุณยังขาด — และคุณส่งต่อทั้งชั้นให้เพื่อนเป็นลิงก์ได้',
    beats: [
      {
        title: 'จัดตามหัวข้อ ไม่ใช่ตามผู้ส่ง',
        body: 'รวมจดหมายข่าวที่พูดถึงเรื่องเดียวกัน — “อ่านเศรษฐกิจวันจันทร์”, “Design systems”, “เรื่องภูมิอากาศ แบบจริงจัง” — แล้วเปิดชั้นวางแทนที่จะรื้อกล่องจดหมาย',
      },
      {
        title: 'ไปไกลกว่าสิ่งที่คุณอ่านอยู่แล้ว',
        body: 'เพิ่มจดหมายข่าวหนึ่งฉบับ แล้ว Nevarro จะแนะนำฉบับอื่นในหัวข้อเดียวกันที่คุณยังไม่ได้ติดตาม Stack ของคุณจะขยายเข้าไปในหัวข้อ แทนที่จะวนอยู่กับสามชื่อเดิม',
      },
      {
        title: 'แบ่งปันมัน หรือหยิบยืมของคนอื่น',
        body: 'เปลี่ยน stack ใดก็ได้ให้เป็นลิงก์ที่เปิดได้โดยไม่ต้องมีบัญชี และดูสิ่งที่ผู้อ่านคนอื่นรวบรวมไว้ สมัครรับทั้ง stack ไม่ใช่ทีละฉบับ',
      },
    ],
    cta: 'เริ่ม stack แรกของคุณ — ฟรี',
  },
  zh: {
    h2: '建一份真正能让你学到东西的阅读清单。',
    sub: 'Stack 是一层由你命名、放进彼此相关的新闻通讯的书架。之后 Nevarro 会不断为你指出还缺哪些——整层书架还能作为一个链接交给朋友。',
    beats: [
      {
        title: '按主题归拢，而不是按发件人',
        body: '把讲同一件事的新闻通讯放在一起——“周一经济阅读”“设计系统”“认真谈气候”——然后打开这层书架，而不是在收件箱里翻找。',
      },
      {
        title: '走出你已经在读的那几份',
        body: '添加一份新闻通讯，Nevarro 就会推荐同一主题里你还没关注的其他几份。你的 stack 会向这个主题延展，而不是围着熟悉的三个名字打转。',
      },
      {
        title: '分享它，或者借用别人的',
        body: '把任意 stack 变成无需账号即可打开的链接，也可以浏览其他读者整理的内容。一次订阅整个 stack，而不是一封一封地订。',
      },
    ],
    cta: '创建你的第一个 stack — 免费',
  },
  ja: {
    h2: '本当に学びになる読書リストをつくる。',
    sub: 'Stack は、自分で名前を付けて、まとまりのあるニュースレターを並べる棚です。Nevarro はそのあとも足りないものを教えてくれますし、棚ごとリンクで友人に渡せます。',
    beats: [
      {
        title: '差出人ではなく、テーマでまとめる',
        body: 'ひとつのテーマを扱うニュースレターをまとめて——「月曜の経済」「デザインシステム」「気候の話、真面目に」——受信箱を掘り返す代わりに棚を開きます。',
      },
      {
        title: 'すでに読んでいるものの先へ',
        body: '1本追加すると、Nevarro が同じテーマでまだ購読していないものを提案します。知っている3つの名前の周りを回るのではなく、stack がテーマの奥へ広がっていきます。',
      },
      {
        title: '共有する、あるいは借りる',
        body: 'どの stack もアカウント不要で開けるリンクにでき、ほかの読者がまとめたものも見られます。stack 丸ごと購読できます。1 誌ずつ登録する必要はありません。',
      },
    ],
    cta: '最初の stack をつくる — 無料',
  },
  ko: {
    h2: '진짜로 배우게 되는 읽기 목록을 만드세요.',
    sub: 'Stack은 직접 이름을 붙이고 어울리는 뉴스레터로 채우는 선반입니다. 이후 Nevarro가 빠진 것들을 계속 짚어 주고, 선반 전체를 링크로 친구에게 건넬 수 있습니다.',
    beats: [
      {
        title: '보낸 사람이 아니라 주제로 묶기',
        body: '한 가지를 다루는 뉴스레터를 모으세요 — “월요일의 경제”, “디자인 시스템”, “기후, 진지하게” — 받은편지함을 뒤지는 대신 선반을 엽니다.',
      },
      {
        title: '이미 읽는 것 너머로',
        body: '뉴스레터를 하나 추가하면 Nevarro가 같은 주제에서 아직 구독하지 않은 것들을 제안합니다. 아는 이름 셋 주위를 맴도는 대신 stack이 주제 속으로 넓어집니다.',
      },
      {
        title: '공유하거나, 남의 것을 빌리거나',
        body: '어떤 stack이든 계정 없이 열리는 링크로 만들고, 다른 독자들이 꾸린 것도 둘러보세요. Stack 전체를 구독하세요. 하나씩 등록할 필요가 없습니다.',
      },
    ],
    cta: '첫 stack 만들기 — 무료',
  },
};
