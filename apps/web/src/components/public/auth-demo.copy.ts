import type { LocalizedCopy } from '../../lib/i18n/language';

/**
 * Prose for the auth panel's feature demo — the eyebrow and one-line claim
 * that sit above each act's miniature.
 *
 * Split from `AuthFeatureDemo.tsx` for the same reason `stacks-section.copy.ts`
 * is split from its component: the dictionaries dwarf the markup.
 *
 * All twenty locales, same bar as every other public dictionary. This one
 * carried **only `en` and `fr`** for a while, so eighteen languages silently
 * fell back to English on `/login` and `/signup` — the first authenticated
 * surface a new reader sees, reached from a nav that *is* translated in all
 * twenty. An external audit read the 20-language picker as over-promising; it
 * was right about this file and wrong about the rest, which were already
 * complete. `tests/auth-demo-i18n.test.ts` is what holds it now, because
 * `LocalizedCopy` only requires `en` and `useCopy` falls back silently — a
 * missing language renders a perfectly good page in the wrong language.
 *
 * Only this prose is translated. The **mock labels are not** — they are
 * constants in the component, matching the rule `stacks-section.tsx` documents:
 * the miniatures depict the real, English product UI, so a translated label
 * would draw a screen that doesn't exist once the reader signs in. "Stacks" is
 * likewise the name of a surface in the app, not a word to translate.
 */
export interface AuthDemoAct {
  /** Small uppercase label — the feature's name. */
  eyebrow: string;
  /** One line on what the reader is watching happen. */
  line: string;
}

export interface AuthDemoCopy {
  stacks: AuthDemoAct;
  discover: AuthDemoAct;
}

export const AUTH_DEMO_COPY: LocalizedCopy<AuthDemoCopy> = {
  en: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'Shelve the newsletters that belong together — then let Nevarro point you at the ones you’re missing.',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'Search the whole directory by topic, title or writer — no account needed. No forwarding rules, no filters.',
    },
  },
  fr: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'Regroupez les infolettres qui vont ensemble — puis laissez Nevarro vous signaler celles qui vous manquent.',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'Cherchez dans tout le répertoire par thème, titre ou auteur — sans compte. Aucune règle de transfert, aucun filtre.',
    },
  },
  es: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'Agrupa en estantes las newsletters que van juntas — y deja que Nevarro te señale las que te faltan.',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'Busca en todo el directorio por tema, título o autor — sin cuenta. Sin reglas de reenvío, sin filtros.',
    },
  },
  de: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'Stelle die Newsletter zusammen, die zusammengehören — und lass dir von Nevarro zeigen, welche dir fehlen.',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'Durchsuche das ganze Verzeichnis nach Thema, Titel oder Autor — ohne Konto. Keine Weiterleitungsregeln, keine Filter.',
    },
  },
  pt: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'Agrupe numa estante as newsletters que combinam — e deixe o Nevarro mostrar as que lhe faltam.',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'Pesquise todo o diretório por tema, título ou autor — sem conta. Sem regras de encaminhamento, sem filtros.',
    },
  },
  it: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'Metti sullo stesso scaffale le newsletter che stanno insieme — poi lascia che Nevarro ti indichi quelle che ti mancano.',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'Cerca in tutta la directory per argomento, titolo o autore — senza account. Nessuna regola di inoltro, nessun filtro.',
    },
  },
  nl: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'Zet de nieuwsbrieven die bij elkaar horen op één schap — en laat Nevarro je wijzen op wat je mist.',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'Zoek de hele directory op onderwerp, titel of auteur — zonder account. Geen doorstuurregels, geen filters.',
    },
  },
  pl: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'Ustaw na jednej półce newslettery, które do siebie pasują — a Nevarro wskaże ci te, których brakuje.',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'Przeszukaj cały katalog po temacie, tytule lub autorze — bez konta. Bez reguł przekazywania, bez filtrów.',
    },
  },
  cs: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'Dej na jednu poličku newslettery, které patří k sobě — a nech Nevarro ukázat ty, které ti chybí.',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'Prohledej celý katalog podle tématu, názvu nebo autora — bez účtu. Žádná pravidla přeposílání, žádné filtry.',
    },
  },
  el: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'Βάλε στο ίδιο ράφι τα newsletters που ταιριάζουν — και άσε το Nevarro να σου δείξει αυτά που σου λείπουν.',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'Αναζήτησε όλον τον κατάλογο ανά θέμα, τίτλο ή συντάκτη — χωρίς λογαριασμό. Χωρίς κανόνες προώθησης, χωρίς φίλτρα.',
    },
  },
  sv: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'Ställ nyhetsbreven som hör ihop på samma hylla — och låt Nevarro peka ut dem du missar.',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'Sök hela katalogen efter ämne, titel eller skribent — utan konto. Inga vidarebefordringsregler, inga filter.',
    },
  },
  tr: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'Birbirine ait bültenleri aynı rafa koy — sonra Nevarro kaçırdıklarını göstersin.',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'Tüm dizini konuya, başlığa veya yazara göre ara — hesap gerekmez. Yönlendirme kuralı yok, filtre yok.',
    },
  },
  ru: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'Соберите на одной полке рассылки, которые идут вместе, — а Nevarro подскажет, каких вам не хватает.',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'Ищите по всему каталогу: тема, название или автор — без аккаунта. Никаких правил пересылки и фильтров.',
    },
  },
  uk: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'Складіть на одну полицю розсилки, які пасують одна до одної, — а Nevarro підкаже, яких вам бракує.',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'Шукайте в усьому каталозі за темою, назвою чи автором — без акаунта. Жодних правил пересилання й фільтрів.',
    },
  },
  vi: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'Xếp chung những bản tin thuộc về nhau — rồi để Nevarro chỉ ra những bản tin bạn đang bỏ lỡ.',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'Tìm trong toàn bộ thư mục theo chủ đề, tên hoặc tác giả — không cần tài khoản. Không quy tắc chuyển tiếp, không bộ lọc.',
    },
  },
  id: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'Tata buletin yang saling berkaitan di satu rak — lalu biarkan Nevarro menunjukkan yang Anda lewatkan.',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'Telusuri seluruh direktori berdasarkan topik, judul, atau penulis — tanpa akun. Tanpa aturan penerusan, tanpa filter.',
    },
  },
  th: {
    stacks: {
      eyebrow: 'Stacks',
      line: 'จัดจดหมายข่าวที่เข้ากันไว้ชั้นเดียวกัน แล้วให้ Nevarro ชี้ให้เห็นฉบับที่คุณพลาดไป',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'ค้นทั้งไดเรกทอรีตามหัวข้อ ชื่อ หรือผู้เขียน ไม่ต้องมีบัญชี ไม่มีกฎการส่งต่อ ไม่มีตัวกรอง',
    },
  },
  zh: {
    stacks: {
      eyebrow: 'Stacks',
      line: '把相关的电子报放在同一个书架上——然后让 Nevarro 告诉你还漏了哪些。',
    },
    discover: {
      eyebrow: 'Discover',
      line: '按主题、标题或作者搜索整个目录——无需账号。不用转发规则，不用过滤器。',
    },
  },
  ja: {
    stacks: {
      eyebrow: 'Stacks',
      line: '関連するニュースレターを同じ棚にまとめると、Nevarro が見逃しているものを教えてくれます。',
    },
    discover: {
      eyebrow: 'Discover',
      line: 'ディレクトリ全体をトピック・タイトル・著者で検索できます。アカウントは不要。転送ルールもフィルタも要りません。',
    },
  },
  ko: {
    stacks: {
      eyebrow: 'Stacks',
      line: '서로 어울리는 뉴스레터를 한 선반에 모으면, Nevarro가 놓치고 있는 것을 알려줍니다.',
    },
    discover: {
      eyebrow: 'Discover',
      line: '주제, 제목, 글쓴이로 전체 디렉터리를 검색하세요. 계정은 필요 없습니다. 전달 규칙도 필터도 없습니다.',
    },
  },
};
