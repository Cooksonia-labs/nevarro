import type { LocalizedCopy } from '../../lib/i18n/language';

/**
 * Copy for the landing's value sections — why you need Nevarro (vs. the status
 * quo), who it's for, and how your data is handled.
 *
 * Split out of `value.tsx` for the same reason `sections.copy.ts` is split out
 * of `sections.tsx`: twenty translations of three sections dwarf the components
 * that render them, and a component file should stay readable.
 *
 * Every claim here is grounded in the real product — no invented testimonials
 * or user counts (Nevarro is pre-launch). Translations are faithful to that:
 * where English hedges, so do they.
 */

export type Mark = boolean | 'partial';

export interface Persona {
  title: string;
  body: string;
}

export interface TrustPoint {
  title: string;
  body: string;
}

export interface ValueCopy {
  compare: {
    h2: string;
    sub: string;
    colStatusQuo: string;
    colNevarro: string;
    rows: Array<{ label: string; statusQuo: Mark; nevarro: Mark }>;
    cta: string;
    yes: string;
    limited: string;
    no: string;
  };
  who: {
    h2: string;
    sub: string;
    personas: Persona[];
  };
  trust: {
    h2: string;
    sub: string;
    points: TrustPoint[];
    footPre: string;
    footLink: string;
  };
}

/**
 * The marks (`statusQuo` / `nevarro`) are identical in every language — they're
 * product facts, not copy. Only the row labels translate. Keeping them inline
 * per language costs a little repetition but keeps each dictionary a complete,
 * independently-readable `ValueCopy`, which is what `LocalizedCopy` requires.
 */
export const VALUE_COPY: LocalizedCopy<ValueCopy> = {
  en: {
    compare: {
      h2: "A mail folder won't find you anything new.",
      sub: 'Scattered inboxes, a filter you set up once, and whatever a friend happened to mention — that’s the status quo. Here’s the gap Nevarro closes for you automatically.',
      colStatusQuo: 'The status quo',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'See exactly what you pay for newsletters each month',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Know your real cost per issue you actually read',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'Get told which subscriptions to cancel', statusQuo: false, nevarro: true },
        {
          label: 'Read every newsletter in one calm, ad-free place',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'Discover newsletters worth reading', statusQuo: false, nevarro: true },
        {
          label: 'Unsubscribe without digging through your inbox',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Stays up to date on its own — no manual upkeep',
          statusQuo: false,
          nevarro: true,
        },
      ],
      cta: 'Get Nevarro free',
      yes: 'Yes',
      limited: 'Limited',
      no: 'No',
    },
    who: {
      h2: 'Built for anyone drowning in subscriptions.',
      sub: 'If one of these sounds like you, Nevarro changes what your reading looks like.',
      personas: [
        {
          title: 'The over-subscriber',
          body: 'Signed up for a dozen newsletters and actually read three. Nevarro shows you which three — and finds the ones you would have liked better.',
        },
        {
          title: 'The topic-chaser',
          body: 'You go deep on one subject at a time. Nevarro finds the newsletters covering it that you haven’t met yet, and keeps the shelf together as a Stack.',
        },
        {
          title: 'The deep reader',
          body: 'You want to read, not triage. One quiet, ad-free reader for every subscription, with your place saved across all your devices.',
        },
        {
          title: 'The archivist',
          body: 'Newsletters you want to keep, not just skim. Save anything worth returning to, search every issue you have ever received, and build Stacks that turn a year of reading into something you can revisit.',
        },
      ],
    },
    trust: {
      h2: 'Your newsletters. Not your whole inbox.',
      sub: 'Nevarro is built to earn trust. Here’s exactly how your reading and your data are handled.',
      points: [
        {
          title: 'We never read your personal email',
          body: 'Nevarro only handles the newsletters routed to it — nothing else in your inbox. There’s no mailbox-wide scan and no password sharing.',
        },
        {
          title: 'Your data stays yours',
          body: 'Export or delete everything whenever you want. Account deletion is one click and it’s permanent — no dark-pattern retention, no hoops.',
        },
        {
          title: 'No ads, no selling your attention',
          body: 'Nevarro is funded by subscriptions, not advertisers. Your reading habits help you read better — they are never sold or handed to third parties.',
        },
      ],
      footPre: 'The details are in plain language — ',
      footLink: 'read the full privacy policy',
    },
  },

  fr: {
    compare: {
      h2: 'Un dossier de messagerie ne vous fera rien découvrir.',
      sub: 'Des boîtes éparpillées, un filtre configuré une fois, et ce qu’un ami a mentionné par hasard — voilà le statu quo. Voici l’écart que Nevarro comble automatiquement.',
      colStatusQuo: 'Le statu quo',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'Voir exactement ce que vous payez chaque mois en infolettres',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Connaître votre coût réel par numéro réellement lu',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'Savoir quels abonnements résilier', statusQuo: false, nevarro: true },
        {
          label: 'Lire toutes vos infolettres dans un espace calme et sans pub',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Découvrir des infolettres qui valent la lecture',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Se désabonner sans fouiller sa boîte de réception',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Reste à jour tout seul — aucun entretien manuel',
          statusQuo: false,
          nevarro: true,
        },
      ],
      cta: 'Obtenir Nevarro gratuitement',
      yes: 'Oui',
      limited: 'Limité',
      no: 'Non',
    },
    who: {
      h2: 'Conçu pour quiconque croule sous les abonnements.',
      sub: 'Si l’un de ces profils vous ressemble, Nevarro change votre façon de lire.',
      personas: [
        {
          title: 'Le suraboné',
          body: 'Abonné à une douzaine d’infolettres, trois réellement lues. Nevarro vous montre lesquelles — et trouve celles qui vous auraient plu davantage.',
        },
        {
          title: 'Le passionné d’un sujet',
          body: 'Vous creusez un sujet à la fois. Nevarro trouve les infolettres qui le couvrent et que vous ne connaissez pas encore, et garde le tout réuni dans une Stack.',
        },
        {
          title: 'Le lecteur de fond',
          body: 'Vous voulez lire, pas trier. Un lecteur calme et sans pub pour tous vos abonnements, avec votre position sauvegardée sur tous vos appareils.',
        },
        {
          title: 'L’archiviste',
          body: 'Des infolettres à garder, pas seulement à survoler. Surlignez ce qui mérite d’être relu, cherchez dans toutes les éditions reçues et créez des Stacks qui transforment une année de lecture en quelque chose de consultable.',
        },
      ],
    },
    trust: {
      h2: 'Vos infolettres. Pas toute votre boîte de réception.',
      sub: 'Nevarro est conçu pour mériter votre confiance. Voici précisément comment vos lectures et vos données sont traitées.',
      points: [
        {
          title: 'Nous ne lisons jamais votre courriel personnel',
          body: 'Nevarro ne traite que les infolettres qui lui sont acheminées — rien d’autre dans votre boîte. Aucun balayage de la messagerie entière, aucun partage de mot de passe.',
        },
        {
          title: 'Vos données restent les vôtres',
          body: 'Exportez ou supprimez tout quand vous voulez. La suppression du compte tient en un clic et elle est définitive — pas de rétention piégeuse, pas de parcours du combattant.',
        },
        {
          title: 'Aucune pub, votre attention n’est pas à vendre',
          body: 'Nevarro est financé par les abonnements, pas par les annonceurs. Vos habitudes de lecture servent à mieux lire — elles ne sont jamais vendues ni transmises à des tiers.',
        },
      ],
      footPre: 'Les détails sont en langage clair — ',
      footLink: 'lire la politique de confidentialité complète',
    },
  },

  es: {
    compare: {
      h2: 'Una carpeta de correo no te va a descubrir nada nuevo.',
      sub: 'Bandejas dispersas, un filtro que configuraste una vez y lo que un amigo mencionó de pasada — ese es el statu quo. Este es el hueco que Nevarro cierra por ti.',
      colStatusQuo: 'El statu quo',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'Ver exactamente cuánto pagas al mes en newsletters',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Saber tu coste real por número que de verdad lees',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'Que te digan qué suscripciones cancelar', statusQuo: false, nevarro: true },
        {
          label: 'Leer todas tus newsletters en un lugar tranquilo y sin anuncios',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Descubrir newsletters que valgan la lectura',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Darte de baja sin rebuscar en la bandeja',
          statusQuo: 'partial',
          nevarro: true,
        },
        { label: 'Se mantiene al día solo — sin mantenimiento', statusQuo: false, nevarro: true },
      ],
      cta: 'Consigue Nevarro gratis',
      yes: 'Sí',
      limited: 'Limitado',
      no: 'No',
    },
    who: {
      h2: 'Hecho para cualquiera que se ahogue en suscripciones.',
      sub: 'Si alguno de estos perfiles te suena, Nevarro cambia cómo lees.',
      personas: [
        {
          title: 'El sobresuscrito',
          body: 'Te suscribiste a una docena de newsletters y lees tres. Nevarro te muestra cuáles tres — y encuentra las que te habrían gustado más.',
        },
        {
          title: 'El que persigue un tema',
          body: 'Profundizas en un tema a la vez. Nevarro encuentra las newsletters que lo cubren y que aún no conoces, y mantiene el conjunto junto en una Stack.',
        },
        {
          title: 'El lector de fondo',
          body: 'Quieres leer, no clasificar. Un lector tranquilo y sin anuncios para cada suscripción, con tu punto de lectura guardado en todos tus dispositivos.',
        },
        {
          title: 'El archivista',
          body: 'Newsletters que quieres conservar, no solo ojear. Guarda y resalta lo que merezca volver, busca en cada edición que has recibido y arma Stacks que convierten un año de lectura en algo que puedes revisitar.',
        },
      ],
    },
    trust: {
      h2: 'Tus newsletters. No toda tu bandeja.',
      sub: 'Nevarro está hecho para ganarse tu confianza. Así se tratan exactamente tu lectura y tus datos.',
      points: [
        {
          title: 'Nunca leemos tu correo personal',
          body: 'Nevarro solo gestiona las newsletters que se le enrutan — nada más de tu bandeja. No hay escaneo de todo el buzón ni se comparten contraseñas.',
        },
        {
          title: 'Tus datos siguen siendo tuyos',
          body: 'Exporta o borra todo cuando quieras. Borrar la cuenta es un clic y es permanente — sin retención con trampas ni obstáculos.',
        },
        {
          title: 'Sin anuncios, sin vender tu atención',
          body: 'Nevarro se financia con suscripciones, no con anunciantes. Tus hábitos de lectura te ayudan a leer mejor — nunca se venden ni se entregan a terceros.',
        },
      ],
      footPre: 'Los detalles están en lenguaje claro — ',
      footLink: 'lee la política de privacidad completa',
    },
  },

  de: {
    compare: {
      h2: 'Ein Mail-Ordner findet dir nichts Neues.',
      sub: 'Verstreute Postfächer, ein einmal eingerichteter Filter und was ein Freund zufällig erwähnt hat — das ist der Status quo. Diese Lücke schließt Nevarro automatisch.',
      colStatusQuo: 'Status quo',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'Genau sehen, was du monatlich für Newsletter zahlst',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Deine echten Kosten pro tatsächlich gelesener Ausgabe kennen',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'Erfahren, welche Abos du kündigen solltest', statusQuo: false, nevarro: true },
        {
          label: 'Jeden Newsletter an einem ruhigen, werbefreien Ort lesen',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Newsletter entdecken, die sich lesen lohnen',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Abbestellen, ohne den Posteingang zu durchwühlen',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Bleibt von selbst aktuell — keine Handarbeit',
          statusQuo: false,
          nevarro: true,
        },
      ],
      cta: 'Nevarro kostenlos holen',
      yes: 'Ja',
      limited: 'Eingeschränkt',
      no: 'Nein',
    },
    who: {
      h2: 'Für alle, die in Abos versinken.',
      sub: 'Wenn dir eines davon bekannt vorkommt, verändert Nevarro, wie du liest.',
      personas: [
        {
          title: 'Die Vielabonnentin',
          body: 'Ein Dutzend Newsletter abonniert, drei wirklich gelesen. Nevarro zeigt dir welche drei — und findet die, die dir besser gefallen hätten.',
        },
        {
          title: 'Der Themen-Jäger',
          body: 'Du gehst bei einem Thema in die Tiefe. Nevarro findet die Newsletter dazu, die du noch nicht kennst, und hält sie als Stack zusammen.',
        },
        {
          title: 'Die tiefe Leserin',
          body: 'Du willst lesen, nicht sortieren. Ein ruhiger, werbefreier Reader für jedes Abo — mit deiner Leseposition auf allen Geräten.',
        },
        {
          title: 'Der Archivar',
          body: 'Newsletter, die du behalten willst, nicht nur überfliegen. Markiere, was das Wiederlesen lohnt, durchsuche jede je erhaltene Ausgabe und baue Stacks, die ein Lesejahr wieder auffindbar machen.',
        },
      ],
    },
    trust: {
      h2: 'Deine Newsletter. Nicht dein ganzes Postfach.',
      sub: 'Nevarro ist darauf gebaut, Vertrauen zu verdienen. So genau wird mit deinem Lesen und deinen Daten umgegangen.',
      points: [
        {
          title: 'Wir lesen niemals deine private E-Mail',
          body: 'Nevarro verarbeitet nur die Newsletter, die dorthin geleitet werden — sonst nichts aus deinem Postfach. Kein Scan des ganzen Kontos, keine Passwortweitergabe.',
        },
        {
          title: 'Deine Daten bleiben deine',
          body: 'Exportiere oder lösche alles, wann du willst. Die Kontolöschung ist ein Klick und endgültig — keine Dark Patterns, keine Hürden.',
        },
        {
          title: 'Keine Werbung, kein Verkauf deiner Aufmerksamkeit',
          body: 'Nevarro finanziert sich über Abos, nicht über Werbung. Deine Lesegewohnheiten helfen dir besser zu lesen — sie werden nie verkauft oder weitergegeben.',
        },
      ],
      footPre: 'Die Details stehen in klarer Sprache — ',
      footLink: 'die vollständige Datenschutzerklärung lesen',
    },
  },

  pt: {
    compare: {
      h2: 'Uma pasta de e-mail não vai descobrir nada novo para você.',
      sub: 'Caixas espalhadas, um filtro configurado uma vez e o que um amigo mencionou por acaso — esse é o status quo. Esta é a lacuna que o Nevarro fecha automaticamente.',
      colStatusQuo: 'O status quo',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'Ver exatamente quanto você paga por newsletters todo mês',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Saber seu custo real por edição que você realmente lê',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'Ser avisado de quais assinaturas cancelar', statusQuo: false, nevarro: true },
        {
          label: 'Ler todas as newsletters em um lugar tranquilo e sem anúncios',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Descobrir newsletters que valem a leitura',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Cancelar inscrição sem vasculhar a caixa de entrada',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Se mantém atualizado sozinho — sem manutenção',
          statusQuo: false,
          nevarro: true,
        },
      ],
      cta: 'Obtenha o Nevarro grátis',
      yes: 'Sim',
      limited: 'Limitado',
      no: 'Não',
    },
    who: {
      h2: 'Feito para quem está se afogando em assinaturas.',
      sub: 'Se um destes parece você, o Nevarro muda a forma como você lê.',
      personas: [
        {
          title: 'Quem assina demais',
          body: 'Assinou uma dúzia de newsletters e lê três. O Nevarro mostra quais três — e acha as que você teria gostado mais.',
        },
        {
          title: 'Quem persegue um assunto',
          body: 'Você se aprofunda num assunto por vez. O Nevarro acha as newsletters que o cobrem e que você ainda não conhece, e mantém tudo junto numa Stack.',
        },
        {
          title: 'Quem lê a fundo',
          body: 'Você quer ler, não triar. Um leitor tranquilo e sem anúncios para cada assinatura, com seu ponto de leitura salvo em todos os aparelhos.',
        },
        {
          title: 'O arquivista',
          body: 'Newsletters que você quer guardar, não só passar o olho. Destaque o que vale reler, busque em cada edição que já recebeu e monte Stacks que transformam um ano de leitura em algo que dá para revisitar.',
        },
      ],
    },
    trust: {
      h2: 'Suas newsletters. Não sua caixa de entrada inteira.',
      sub: 'O Nevarro foi feito para merecer confiança. É exatamente assim que sua leitura e seus dados são tratados.',
      points: [
        {
          title: 'Nunca lemos seu e-mail pessoal',
          body: 'O Nevarro só lida com as newsletters encaminhadas a ele — nada mais da sua caixa. Não há varredura da caixa inteira nem compartilhamento de senha.',
        },
        {
          title: 'Seus dados continuam seus',
          body: 'Exporte ou apague tudo quando quiser. Excluir a conta é um clique e é definitivo — sem retenção enganosa, sem burocracia.',
        },
        {
          title: 'Sem anúncios, sem vender sua atenção',
          body: 'O Nevarro é financiado por assinaturas, não por anunciantes. Seus hábitos de leitura servem para você ler melhor — nunca são vendidos ou repassados a terceiros.',
        },
      ],
      footPre: 'Os detalhes estão em linguagem simples — ',
      footLink: 'leia a política de privacidade completa',
    },
  },

  it: {
    compare: {
      h2: 'Una cartella di posta non ti farà scoprire niente di nuovo.',
      sub: 'Caselle sparse, un filtro impostato una volta e quello che un amico ha citato per caso — questo è lo status quo. Ecco il divario che Nevarro colma da sé.',
      colStatusQuo: 'Lo status quo',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'Vedere esattamente quanto spendi ogni mese in newsletter',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Conoscere il costo reale per numero che leggi davvero',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'Sapere quali abbonamenti disdire', statusQuo: false, nevarro: true },
        {
          label: 'Leggere ogni newsletter in un posto tranquillo e senza pubblicità',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Scoprire newsletter che vale la pena leggere',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Disiscriverti senza frugare nella posta',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Si aggiorna da solo — nessuna manutenzione',
          statusQuo: false,
          nevarro: true,
        },
      ],
      cta: 'Ottieni Nevarro gratis',
      yes: 'Sì',
      limited: 'Limitato',
      no: 'No',
    },
    who: {
      h2: 'Pensato per chi annega negli abbonamenti.',
      sub: 'Se uno di questi ti somiglia, Nevarro cambia il modo in cui leggi.',
      personas: [
        {
          title: 'Chi si iscrive a tutto',
          body: 'Iscritto a una dozzina di newsletter, tre lette davvero. Nevarro ti mostra quali tre — e trova quelle che ti sarebbero piaciute di più.',
        },
        {
          title: 'Chi segue un tema',
          body: 'Vai a fondo su un tema alla volta. Nevarro trova le newsletter che lo coprono e che non conosci ancora, e le tiene insieme in una Stack.',
        },
        {
          title: 'Chi legge sul serio',
          body: 'Vuoi leggere, non smistare. Un lettore silenzioso e senza pubblicità per ogni abbonamento, con il segno sempre al punto giusto su tutti i dispositivi.',
        },
        {
          title: 'L’archivista',
          body: 'Newsletter da conservare, non solo da scorrere. Evidenzia quello che vale rileggere, cerca in ogni numero che hai ricevuto e crea Stacks che rendono un anno di letture di nuovo consultabile.',
        },
      ],
    },
    trust: {
      h2: 'Le tue newsletter. Non tutta la tua posta.',
      sub: 'Nevarro è costruito per meritarsi la fiducia. Ecco esattamente come vengono trattate le tue letture e i tuoi dati.',
      points: [
        {
          title: 'Non leggiamo mai la tua email personale',
          body: 'Nevarro gestisce solo le newsletter che gli vengono instradate — nient’altro della tua casella. Nessuna scansione dell’intera posta, nessuna condivisione di password.',
        },
        {
          title: 'I tuoi dati restano tuoi',
          body: 'Esporta o cancella tutto quando vuoi. Eliminare l’account è un clic ed è definitivo — nessuna trattenuta ingannevole, nessun percorso a ostacoli.',
        },
        {
          title: 'Niente pubblicità, la tua attenzione non è in vendita',
          body: 'Nevarro è finanziato dagli abbonamenti, non dagli inserzionisti. Le tue abitudini di lettura servono a farti leggere meglio — non vengono mai vendute né cedute a terzi.',
        },
      ],
      footPre: 'I dettagli sono scritti in parole semplici — ',
      footLink: 'leggi l’informativa sulla privacy completa',
    },
  },

  nl: {
    compare: {
      h2: 'Een mailmap vindt niets nieuws voor je.',
      sub: 'Verspreide inboxen, een filter dat je één keer hebt ingesteld, en wat een vriend toevallig noemde — dat is de status quo. Dit is het gat dat Nevarro automatisch dicht.',
      colStatusQuo: 'De status quo',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'Precies zien wat je maandelijks aan nieuwsbrieven betaalt',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Je echte kosten per nummer weten dat je écht leest',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Te horen krijgen welke abonnementen weg kunnen',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Elke nieuwsbrief lezen op één rustige, reclamevrije plek',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Nieuwsbrieven ontdekken die het lezen waard zijn',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Afmelden zonder je inbox door te spitten',
          statusQuo: 'partial',
          nevarro: true,
        },
        { label: 'Blijft vanzelf actueel — geen onderhoud', statusQuo: false, nevarro: true },
      ],
      cta: 'Nevarro gratis nemen',
      yes: 'Ja',
      limited: 'Beperkt',
      no: 'Nee',
    },
    who: {
      h2: 'Gemaakt voor iedereen die verzuipt in abonnementen.',
      sub: 'Als een van deze je bekend voorkomt, verandert Nevarro hoe je leest.',
      personas: [
        {
          title: 'De overgeabonneerde',
          body: 'Een dozijn nieuwsbrieven genomen, drie echt gelezen. Nevarro laat zien welke drie — en vindt de nieuwsbrieven die je beter hadden bevallen.',
        },
        {
          title: 'De onderwerpjager',
          body: 'Je gaat per keer één onderwerp diep in. Nevarro vindt de nieuwsbrieven erover die je nog niet kent, en houdt ze samen in een Stack.',
        },
        {
          title: 'De diepe lezer',
          body: 'Je wilt lezen, niet sorteren. Eén rustige, reclamevrije lezer voor elk abonnement, met je leespositie bewaard op al je apparaten.',
        },
        {
          title: 'De archivaris',
          body: 'Nieuwsbrieven die je wilt bewaren, niet alleen scannen. Markeer wat het herlezen waard is, doorzoek elke editie die je ooit ontving en bouw Stacks die een jaar lezen weer vindbaar maken.',
        },
      ],
    },
    trust: {
      h2: 'Jouw nieuwsbrieven. Niet je hele inbox.',
      sub: 'Nevarro is gebouwd om vertrouwen te verdienen. Zo wordt er precies met je leesgedrag en je gegevens omgegaan.',
      points: [
        {
          title: 'We lezen je persoonlijke e-mail nooit',
          body: 'Nevarro verwerkt alleen de nieuwsbrieven die ernaartoe gaan — niets anders uit je inbox. Geen scan van je hele mailbox en geen wachtwoord delen.',
        },
        {
          title: 'Je gegevens blijven van jou',
          body: 'Exporteer of verwijder alles wanneer je wilt. Je account verwijderen is één klik en het is definitief — geen dark patterns, geen hordes.',
        },
        {
          title: 'Geen advertenties, je aandacht is niet te koop',
          body: 'Nevarro draait op abonnementen, niet op adverteerders. Je leesgewoontes helpen jou beter te lezen — ze worden nooit verkocht of doorgegeven.',
        },
      ],
      footPre: 'De details staan in gewone taal — ',
      footLink: 'lees het volledige privacybeleid',
    },
  },

  pl: {
    compare: {
      h2: 'Folder w poczcie nie znajdzie ci niczego nowego.',
      sub: 'Rozsypane skrzynki, filtr ustawiony raz i to, co kolega przypadkiem wspomniał — taki jest stan rzeczy. Oto luka, którą Nevarro zamyka za ciebie.',
      colStatusQuo: 'Status quo',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'Widzieć dokładnie, ile miesięcznie płacisz za newslettery',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Znać realny koszt jednego faktycznie przeczytanego wydania',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'Dowiedzieć się, które subskrypcje anulować', statusQuo: false, nevarro: true },
        {
          label: 'Czytać wszystkie newslettery w jednym spokojnym miejscu bez reklam',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Odkrywać newslettery warte czytania',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Wypisać się bez przekopywania skrzynki',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Sam się aktualizuje — bez ręcznej roboty',
          statusQuo: false,
          nevarro: true,
        },
      ],
      cta: 'Weź Nevarro za darmo',
      yes: 'Tak',
      limited: 'Ograniczone',
      no: 'Nie',
    },
    who: {
      h2: 'Dla każdego, kto tonie w subskrypcjach.',
      sub: 'Jeśli któryś z tych opisów to ty, Nevarro zmienia sposób, w jaki czytasz.',
      personas: [
        {
          title: 'Zapisany na wszystko',
          body: 'Zapisany na kilkanaście newsletterów, czytane trzy. Nevarro pokazuje, które trzy — i znajduje te, które spodobałyby ci się bardziej.',
        },
        {
          title: 'Tropiciel tematu',
          body: 'Wgryzasz się w jeden temat naraz. Nevarro znajduje newslettery o nim, których jeszcze nie znasz, i trzyma je razem jako Stack.',
        },
        {
          title: 'Czytelnik na serio',
          body: 'Chcesz czytać, nie segregować. Jeden spokojny czytnik bez reklam dla wszystkich subskrypcji, z zapamiętanym miejscem na każdym urządzeniu.',
        },
        {
          title: 'Archiwista',
          body: 'Newslettery, które chcesz zachować, a nie tylko przejrzeć. Zaznaczaj to, do czego warto wrócić, przeszukuj każde otrzymane wydanie i twórz Stacks, które zamieniają rok czytania w coś, do czego da się wrócić.',
        },
      ],
    },
    trust: {
      h2: 'Twoje newslettery. Nie cała twoja skrzynka.',
      sub: 'Nevarro jest zbudowany tak, by zasłużyć na zaufanie. Oto dokładnie, jak traktujemy twoje czytanie i twoje dane.',
      points: [
        {
          title: 'Nigdy nie czytamy twojej prywatnej poczty',
          body: 'Nevarro obsługuje tylko newslettery do niego kierowane — nic więcej ze skrzynki. Żadnego skanowania całej poczty ani udostępniania haseł.',
        },
        {
          title: 'Twoje dane pozostają twoje',
          body: 'Wyeksportuj lub usuń wszystko, kiedy chcesz. Usunięcie konta to jedno kliknięcie i jest trwałe — bez ciemnych wzorców i bez przeszkód.',
        },
        {
          title: 'Bez reklam, bez handlu twoją uwagą',
          body: 'Nevarro finansują subskrypcje, nie reklamodawcy. Twoje nawyki czytelnicze pomagają ci lepiej czytać — nigdy nie są sprzedawane ani przekazywane dalej.',
        },
      ],
      footPre: 'Szczegóły są napisane prostym językiem — ',
      footLink: 'przeczytaj pełną politykę prywatności',
    },
  },

  cs: {
    compare: {
      h2: 'Složka v mailu ti nic nového nenajde.',
      sub: 'Rozsypané schránky, filtr nastavený jednou a to, co někdo náhodou zmínil — takový je současný stav. Tuhle mezeru Nevarro zavírá sám.',
      colStatusQuo: 'Současný stav',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'Vidět přesně, kolik měsíčně platíte za newslettery',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Znát skutečnou cenu za číslo, které opravdu přečtete',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'Dozvědět se, které předplatné zrušit', statusQuo: false, nevarro: true },
        {
          label: 'Číst všechny newslettery na jednom klidném místě bez reklam',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Objevovat newslettery, které stojí za čtení',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Odhlásit se bez prohrabávání schránky',
          statusQuo: 'partial',
          nevarro: true,
        },
        { label: 'Udržuje se aktuální sám — bez údržby', statusQuo: false, nevarro: true },
      ],
      cta: 'Získat Nevarro zdarma',
      yes: 'Ano',
      limited: 'Omezeně',
      no: 'Ne',
    },
    who: {
      h2: 'Pro každého, kdo se topí v předplatných.',
      sub: 'Pokud se v některém poznáváte, Nevarro změní to, jak čtete.',
      personas: [
        {
          title: 'Přeodebíraný',
          body: 'Přihlášen k desítce newsletterů, opravdu čteš tři. Nevarro ti ukáže které tři — a najde ty, které by se ti líbily víc.',
        },
        {
          title: 'Ten, kdo jde po tématu',
          body: 'Jdeš do hloubky po jednom tématu. Nevarro najde newslettery, které ho pokrývají a které ještě neznáš, a drží je pohromadě jako Stack.',
        },
        {
          title: 'Hloubkový čtenář',
          body: 'Chcete číst, ne třídit. Jedna klidná čtečka bez reklam pro všechna předplatná, se zapamatovaným místem na všech zařízeních.',
        },
        {
          title: 'Archivář',
          body: 'Newslettery, které si chceš nechat, ne jen prolétnout. Zvýrazni, k čemu se vyplatí vrátit, prohledej každé přijaté číslo a postav Stacks, díky nimž se dá k roku čtení vrátit.',
        },
      ],
    },
    trust: {
      h2: 'Vaše newslettery. Ne celá vaše schránka.',
      sub: 'Nevarro je postavený tak, aby si důvěru zasloužil. Takhle přesně nakládáme s vaším čtením a vašimi daty.',
      points: [
        {
          title: 'Vaši osobní poštu nikdy nečteme',
          body: 'Nevarro zpracovává jen newslettery, které k němu směřují — nic dalšího ze schránky. Žádné skenování celé pošty, žádné sdílení hesel.',
        },
        {
          title: 'Vaše data zůstávají vaše',
          body: 'Kdykoli všechno exportujte nebo smažte. Smazání účtu je na jedno kliknutí a je trvalé — žádné temné vzorce, žádné překážky.',
        },
        {
          title: 'Žádné reklamy, vaši pozornost neprodáváme',
          body: 'Nevarro financují předplatná, ne inzerenti. Vaše čtenářské návyky slouží vám k lepšímu čtení — nikdy se neprodávají ani nepředávají třetím stranám.',
        },
      ],
      footPre: 'Podrobnosti jsou srozumitelnou řečí — ',
      footLink: 'přečtěte si celé zásady ochrany soukromí',
    },
  },

  el: {
    compare: {
      h2: 'Ένας φάκελος στο email δεν θα σου βρει κάτι νέο.',
      sub: 'Διάσπαρτα εισερχόμενα, ένα φίλτρο που έστησες μια φορά και ό,τι ανέφερε τυχαία ένας φίλος — αυτό είναι το δεδομένο. Αυτό είναι το κενό που κλείνει αυτόματα το Nevarro.',
      colStatusQuo: 'Το ισχύον',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'Να βλέπετε ακριβώς τι πληρώνετε κάθε μήνα για newsletter',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Να ξέρετε το πραγματικό κόστος ανά τεύχος που όντως διαβάζετε',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'Να σας λένε ποιες συνδρομές να ακυρώσετε', statusQuo: false, nevarro: true },
        {
          label: 'Να διαβάζετε κάθε newsletter σε ένα ήρεμο μέρος χωρίς διαφημίσεις',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Να ανακαλύπτετε newsletter που αξίζει να διαβάσετε',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Να διαγράφεστε χωρίς να ψάχνετε στα εισερχόμενα',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Ενημερώνεται μόνο του — χωρίς συντήρηση',
          statusQuo: false,
          nevarro: true,
        },
      ],
      cta: 'Αποκτήστε το Nevarro δωρεάν',
      yes: 'Ναι',
      limited: 'Περιορισμένο',
      no: 'Όχι',
    },
    who: {
      h2: 'Φτιαγμένο για όποιον πνίγεται στις συνδρομές.',
      sub: 'Αν αναγνωρίζετε τον εαυτό σας σε κάποιο, το Nevarro αλλάζει τον τρόπο που διαβάζετε.',
      personas: [
        {
          title: 'Ο υπερ-συνδρομητής',
          body: 'Γραμμένος σε καμιά δωδεκάδα newsletters, διαβάζεις τρία. Το Nevarro σου δείχνει ποια τρία — και βρίσκει εκείνα που θα σου άρεσαν περισσότερο.',
        },
        {
          title: 'Ο κυνηγός ενός θέματος',
          body: 'Μπαίνεις βαθιά σε ένα θέμα κάθε φορά. Το Nevarro βρίσκει τα newsletters που το καλύπτουν και δεν γνωρίζεις ακόμη, και τα κρατά μαζί ως Stack.',
        },
        {
          title: 'Ο βαθύς αναγνώστης',
          body: 'Θέλετε να διαβάζετε, όχι να ξεδιαλέγετε. Ένα ήσυχο πρόγραμμα ανάγνωσης χωρίς διαφημίσεις για κάθε συνδρομή, με το σημείο σας αποθηκευμένο σε όλες τις συσκευές.',
        },
        {
          title: 'Ο αρχειοθέτης',
          body: 'Newsletter που θέλετε να κρατήσετε, όχι απλώς να ξεφυλλίσετε. Επισημάνετε ό,τι αξίζει να ξαναδιαβάσετε, αναζητήστε σε κάθε τεύχος που λάβατε και φτιάξτε Stacks που κάνουν έναν χρόνο ανάγνωσης ξανά προσβάσιμο.',
        },
      ],
    },
    trust: {
      h2: 'Τα newsletter σας. Όχι όλο το γραμματοκιβώτιό σας.',
      sub: 'Το Nevarro είναι φτιαγμένο για να κερδίζει την εμπιστοσύνη. Δείτε ακριβώς πώς αντιμετωπίζονται η ανάγνωση και τα δεδομένα σας.',
      points: [
        {
          title: 'Δεν διαβάζουμε ποτέ το προσωπικό σας email',
          body: 'Το Nevarro χειρίζεται μόνο τα newsletter που δρομολογούνται σε αυτό — τίποτε άλλο από τα εισερχόμενά σας. Καμία σάρωση ολόκληρου του γραμματοκιβωτίου, κανένας κοινός κωδικός.',
        },
        {
          title: 'Τα δεδομένα σας παραμένουν δικά σας',
          body: 'Εξάγετε ή διαγράψτε τα πάντα όποτε θέλετε. Η διαγραφή λογαριασμού γίνεται με ένα κλικ και είναι οριστική — χωρίς παγίδες και χωρίς εμπόδια.',
        },
        {
          title: 'Χωρίς διαφημίσεις, χωρίς πώληση της προσοχής σας',
          body: 'Το Nevarro χρηματοδοτείται από συνδρομές, όχι από διαφημιστές. Οι αναγνωστικές σας συνήθειες σας βοηθούν να διαβάζετε καλύτερα — δεν πωλούνται ποτέ ούτε δίνονται σε τρίτους.',
        },
      ],
      footPre: 'Οι λεπτομέρειες είναι σε απλή γλώσσα — ',
      footLink: 'διαβάστε ολόκληρη την πολιτική απορρήτου',
    },
  },

  sv: {
    compare: {
      h2: 'En mapp i mejlen hittar inget nytt åt dig.',
      sub: 'Utspridda inkorgar, ett filter du satte upp en gång och det en kompis råkade nämna — det är utgångsläget. Här är luckan Nevarro stänger automatiskt.',
      colStatusQuo: 'Som det är idag',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'Se exakt vad du betalar för nyhetsbrev varje månad',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Veta din verkliga kostnad per nummer du faktiskt läser',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'Få veta vilka prenumerationer du bör säga upp', statusQuo: false, nevarro: true },
        {
          label: 'Läsa varje nyhetsbrev på ett lugnt, annonsfritt ställe',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Upptäcka nyhetsbrev som är värda att läsa',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Avprenumerera utan att gräva i inkorgen',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Håller sig aktuellt av sig självt — inget underhåll',
          statusQuo: false,
          nevarro: true,
        },
      ],
      cta: 'Skaffa Nevarro gratis',
      yes: 'Ja',
      limited: 'Begränsat',
      no: 'Nej',
    },
    who: {
      h2: 'Byggt för alla som drunknar i prenumerationer.',
      sub: 'Om någon av dem låter som du förändrar Nevarro hur du läser.',
      personas: [
        {
          title: 'Den överprenumererande',
          body: 'Prenumererar på ett dussin nyhetsbrev och läser tre. Nevarro visar vilka tre — och hittar dem du hade gillat bättre.',
        },
        {
          title: 'Ämnesjägaren',
          body: 'Du går på djupet i ett ämne i taget. Nevarro hittar nyhetsbreven om det som du inte känner till än, och håller dem samlade som en Stack.',
        },
        {
          title: 'Djupläsaren',
          body: 'Du vill läsa, inte sortera. En lugn, annonsfri läsare för varje prenumeration, med din plats sparad på alla enheter.',
        },
        {
          title: 'Arkivarien',
          body: 'Nyhetsbrev du vill spara, inte bara skumma. Markera det som är värt att läsa om, sök i varje utgåva du fått och bygg Stacks som gör ett år av läsning möjligt att gå tillbaka till.',
        },
      ],
    },
    trust: {
      h2: 'Dina nyhetsbrev. Inte hela din inkorg.',
      sub: 'Nevarro är byggt för att förtjäna förtroende. Så här hanteras ditt läsande och dina uppgifter, exakt.',
      points: [
        {
          title: 'Vi läser aldrig din privata e-post',
          body: 'Nevarro hanterar bara de nyhetsbrev som skickas dit — inget annat i din inkorg. Ingen genomsökning av hela brevlådan och inga delade lösenord.',
        },
        {
          title: 'Dina data förblir dina',
          body: 'Exportera eller radera allt när du vill. Att radera kontot är ett klick och det är permanent — inga mörka mönster, inga hinder.',
        },
        {
          title: 'Inga annonser, ingen försäljning av din uppmärksamhet',
          body: 'Nevarro finansieras av prenumerationer, inte av annonsörer. Dina lässvanor hjälper dig att läsa bättre — de säljs eller lämnas aldrig vidare.',
        },
      ],
      footPre: 'Detaljerna står på vanlig svenska — ',
      footLink: 'läs hela integritetspolicyn',
    },
  },

  tr: {
    compare: {
      h2: 'Bir posta klasörü sana yeni bir şey bulmaz.',
      sub: 'Dağınık gelen kutuları, bir kere kurduğun bir filtre ve bir arkadaşın laf arasında söylediği isim — mevcut durum bu. Nevarro bu boşluğu kendiliğinden kapatıyor.',
      colStatusQuo: 'Mevcut durum',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'Bültenlere her ay tam olarak ne ödediğinizi görmek',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Gerçekten okuduğunuz sayı başına gerçek maliyetinizi bilmek',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'Hangi abonelikleri iptal edeceğinizi öğrenmek', statusQuo: false, nevarro: true },
        {
          label: 'Her bülteni tek bir sakin, reklamsız yerde okumak',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Okumaya değer bültenler keşfetmek',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Gelen kutusunu eşelemeden abonelikten çıkmak',
          statusQuo: 'partial',
          nevarro: true,
        },
        { label: 'Kendi kendine güncel kalır — elle bakım yok', statusQuo: false, nevarro: true },
      ],
      cta: 'Nevarro’yu ücretsiz edinin',
      yes: 'Evet',
      limited: 'Sınırlı',
      no: 'Hayır',
    },
    who: {
      h2: 'Aboneliklerde boğulan herkes için.',
      sub: 'Bunlardan biri sizi anlatıyorsa, Nevarro okuma biçiminizi değiştirir.',
      personas: [
        {
          title: 'Fazla abone olan',
          body: 'Bir düzine bültene abone oldun, üçünü gerçekten okuyorsun. Nevarro hangi üçü olduğunu gösterir — ve daha çok seveceğin olanları bulur.',
        },
        {
          title: 'Konu peşinde koşan',
          body: 'Bir seferde tek konuya dalarsın. Nevarro o konuyu işleyen, henüz tanışmadığın bültenleri bulur ve hepsini bir Stack olarak bir arada tutar.',
        },
        {
          title: 'Derin okuyan',
          body: 'Okumak istiyorsunuz, ayıklamak değil. Her abonelik için sakin ve reklamsız tek bir okuyucu; kaldığınız yer tüm cihazlarınızda saklı.',
        },
        {
          title: 'Arşivci',
          body: 'Göz gezdirip geçmek istemediğin bültenler için. Dönmeye değer yerleri işaretle, aldığın her sayıda arama yap ve bir yıllık okumayı yeniden bakılabilir hale getiren Stacks kur.',
        },
      ],
    },
    trust: {
      h2: 'Bültenleriniz. Tüm gelen kutunuz değil.',
      sub: 'Nevarro güveni kazanmak üzere kuruldu. Okumanızın ve verilerinizin nasıl ele alındığı tam olarak şöyle.',
      points: [
        {
          title: 'Kişisel e-postanızı asla okumayız',
          body: 'Nevarro yalnızca kendisine yönlendirilen bültenleri işler — gelen kutunuzdaki başka hiçbir şeyi değil. Posta kutusu geneli tarama yok, parola paylaşımı yok.',
        },
        {
          title: 'Verileriniz sizin kalır',
          body: 'İstediğiniz zaman her şeyi dışa aktarın ya da silin. Hesap silme tek tıklama ve kalıcıdır — karanlık desen yok, engel yok.',
        },
        {
          title: 'Reklam yok, dikkatinizi satmak yok',
          body: 'Nevarro reklamverenlerle değil aboneliklerle finanse edilir. Okuma alışkanlıklarınız daha iyi okumanıza yarar — asla satılmaz, üçüncü taraflara verilmez.',
        },
      ],
      footPre: 'Ayrıntılar sade bir dille yazıldı — ',
      footLink: 'gizlilik politikasının tamamını okuyun',
    },
  },

  ru: {
    compare: {
      h2: 'Папка в почте не найдёт вам ничего нового.',
      sub: 'Разрозненные ящики, однажды настроенный фильтр и то, что случайно упомянул знакомый — это нынешний порядок. Вот разрыв, который Nevarro закрывает сам.',
      colStatusQuo: 'Как есть сейчас',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'Видеть, сколько именно вы платите за рассылки каждый месяц',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Знать реальную стоимость выпуска, который вы правда прочли',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'Узнавать, какие подписки стоит отменить', statusQuo: false, nevarro: true },
        {
          label: 'Читать все рассылки в одном спокойном месте без рекламы',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Находить рассылки, которые стоит читать',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Отписываться, не раскапывая почту',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Обновляется сам — без ручной работы',
          statusQuo: false,
          nevarro: true,
        },
      ],
      cta: 'Получить Nevarro бесплатно',
      yes: 'Да',
      limited: 'Ограниченно',
      no: 'Нет',
    },
    who: {
      h2: 'Для всех, кто тонет в подписках.',
      sub: 'Если один из этих типов — про вас, Nevarro меняет то, как вы читаете.',
      personas: [
        {
          title: 'Подписан на всё',
          body: 'Подписались на дюжину рассылок, читаете три. Nevarro показывает, какие три — и находит те, что понравились бы больше.',
        },
        {
          title: 'Тот, кто копает тему',
          body: 'Вы уходите в одну тему за раз. Nevarro находит рассылки по ней, которых вы ещё не знаете, и держит их вместе в Stack.',
        },
        {
          title: 'Читает вглубь',
          body: 'Вы хотите читать, а не разбирать завалы. Одна спокойная читалка без рекламы для всех подписок, с сохранённым местом на всех устройствах.',
        },
        {
          title: 'Архивариус',
          body: 'Рассылки, которые хочется сохранить, а не пролистать. Выделяйте то, к чему стоит вернуться, ищите по всем полученным выпускам и собирайте Stacks, превращая год чтения в то, что можно перечитать.',
        },
      ],
    },
    trust: {
      h2: 'Ваши рассылки. Не весь ваш почтовый ящик.',
      sub: 'Nevarro построен так, чтобы заслужить доверие. Вот как именно обращаются с вашим чтением и вашими данными.',
      points: [
        {
          title: 'Мы никогда не читаем вашу личную почту',
          body: 'Nevarro работает только с рассылками, направленными в него, — ни с чем больше в вашем ящике. Никакого сканирования всей почты и никакой передачи паролей.',
        },
        {
          title: 'Ваши данные остаются вашими',
          body: 'Выгружайте или удаляйте всё когда угодно. Удаление аккаунта — один клик, и оно необратимо: без тёмных паттернов и без препятствий.',
        },
        {
          title: 'Без рекламы и без торговли вашим вниманием',
          body: 'Nevarro живёт на подписки, а не на рекламодателей. Ваши читательские привычки помогают вам читать лучше — их никогда не продают и не передают третьим лицам.',
        },
      ],
      footPre: 'Подробности изложены простым языком — ',
      footLink: 'прочитать полную политику конфиденциальности',
    },
  },

  uk: {
    compare: {
      h2: 'Тека в пошті не знайде вам нічого нового.',
      sub: 'Розкидані скриньки, фільтр, налаштований одного разу, і те, що знайомий випадково згадав — це поточний стан. Ось розрив, який Nevarro закриває сам.',
      colStatusQuo: 'Як є зараз',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'Бачити, скільки саме ви платите за розсилки щомісяця',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Знати справжню вартість випуску, який ви таки прочитали',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'Дізнаватися, які підписки варто скасувати', statusQuo: false, nevarro: true },
        {
          label: 'Читати всі розсилки в одному спокійному місці без реклами',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Знаходити розсилки, які варто читати',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Відписуватися, не розкопуючи пошту',
          statusQuo: 'partial',
          nevarro: true,
        },
        { label: 'Оновлюється сам — без ручної роботи', statusQuo: false, nevarro: true },
      ],
      cta: 'Отримати Nevarro безкоштовно',
      yes: 'Так',
      limited: 'Обмежено',
      no: 'Ні',
    },
    who: {
      h2: 'Для кожного, хто тоне в підписках.',
      sub: 'Якщо один з цих типів — про вас, Nevarro змінює те, як ви читаєте.',
      personas: [
        {
          title: 'Підписаний на все',
          body: 'Підписані на десяток розсилок, читаєте три. Nevarro показує, які три — і знаходить ті, що сподобалися б більше.',
        },
        {
          title: 'Той, хто копає тему',
          body: 'Ви занурюєтеся в одну тему за раз. Nevarro знаходить розсилки про неї, яких ви ще не знаєте, і тримає їх разом як Stack.',
        },
        {
          title: 'Той, хто читає вглиб',
          body: 'Ви хочете читати, а не розбирати завали. Одна спокійна читалка без реклами для всіх підписок, із збереженим місцем на всіх пристроях.',
        },
        {
          title: 'Архіваріус',
          body: 'Розсилки, які хочеться зберегти, а не гортати. Виділяйте те, до чого варто повернутися, шукайте в усіх отриманих випусках і збирайте Stacks, що перетворюють рік читання на щось, до чого можна повернутися.',
        },
      ],
    },
    trust: {
      h2: 'Ваші розсилки. Не вся ваша пошта.',
      sub: 'Nevarro побудований так, щоб заслужити довіру. Ось як саме поводяться з вашим читанням і вашими даними.',
      points: [
        {
          title: 'Ми ніколи не читаємо вашу особисту пошту',
          body: 'Nevarro працює лише з розсилками, спрямованими до нього, — ні з чим іншим у вашій скриньці. Жодного сканування всієї пошти й жодних спільних паролів.',
        },
        {
          title: 'Ваші дані лишаються вашими',
          body: 'Вивантажуйте або видаляйте все будь-коли. Видалення акаунта — один клік, і воно остаточне: без темних патернів і без перешкод.',
        },
        {
          title: 'Без реклами й без торгівлі вашою увагою',
          body: 'Nevarro живе з підписок, а не з рекламодавців. Ваші читацькі звички допомагають вам читати краще — їх ніколи не продають і не передають третім сторонам.',
        },
      ],
      footPre: 'Подробиці викладені простою мовою — ',
      footLink: 'прочитати повну політику конфіденційності',
    },
  },

  vi: {
    compare: {
      h2: 'Một thư mục email sẽ không tìm ra điều gì mới cho bạn.',
      sub: 'Hộp thư rải rác, một bộ lọc đặt một lần, và thứ một người bạn tình cờ nhắc đến — đó là hiện trạng. Đây là khoảng trống Nevarro tự lấp.',
      colStatusQuo: 'Hiện trạng',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'Thấy chính xác mỗi tháng bạn trả bao nhiêu cho bản tin',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Biết chi phí thực cho mỗi số bạn thật sự đọc',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'Được chỉ ra nên hủy những đăng ký nào', statusQuo: false, nevarro: true },
        {
          label: 'Đọc mọi bản tin ở một nơi yên tĩnh, không quảng cáo',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Khám phá những bản tin đáng đọc',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Hủy đăng ký mà không phải lục hộp thư',
          statusQuo: 'partial',
          nevarro: true,
        },
        { label: 'Tự cập nhật — không cần bảo trì thủ công', statusQuo: false, nevarro: true },
      ],
      cta: 'Dùng Nevarro miễn phí',
      yes: 'Có',
      limited: 'Hạn chế',
      no: 'Không',
    },
    who: {
      h2: 'Dành cho bất kỳ ai đang chìm trong các gói đăng ký.',
      sub: 'Nếu một trong số này nghe giống bạn, Nevarro thay đổi cách bạn đọc.',
      personas: [
        {
          title: 'Người đăng ký quá đà',
          body: 'Đăng ký cả chục bản tin, thực sự đọc ba. Nevarro cho bạn thấy ba cái nào — và tìm ra những cái bạn sẽ thích hơn.',
        },
        {
          title: 'Người theo đuổi một chủ đề',
          body: 'Bạn đào sâu một chủ đề mỗi lần. Nevarro tìm những bản tin về nó mà bạn chưa biết, và giữ chúng chung trong một Stack.',
        },
        {
          title: 'Người đọc sâu',
          body: 'Bạn muốn đọc, không phải phân loại. Một trình đọc yên tĩnh, không quảng cáo cho mọi đăng ký, lưu đúng chỗ bạn đang đọc trên mọi thiết bị.',
        },
        {
          title: 'Người lưu trữ',
          body: 'Những bản tin bạn muốn giữ lại, không chỉ lướt qua. Đánh dấu phần đáng đọc lại, tìm trong mọi số bạn từng nhận, và dựng Stacks biến một năm đọc thành thứ có thể xem lại.',
        },
      ],
    },
    trust: {
      h2: 'Bản tin của bạn. Không phải cả hộp thư của bạn.',
      sub: 'Nevarro được xây dựng để xứng đáng với niềm tin. Đây chính xác là cách việc đọc và dữ liệu của bạn được xử lý.',
      points: [
        {
          title: 'Chúng tôi không bao giờ đọc email cá nhân của bạn',
          body: 'Nevarro chỉ xử lý những bản tin được chuyển tới nó — không gì khác trong hộp thư của bạn. Không quét toàn bộ hòm thư, không chia sẻ mật khẩu.',
        },
        {
          title: 'Dữ liệu của bạn vẫn là của bạn',
          body: 'Xuất hoặc xóa mọi thứ bất cứ lúc nào. Xóa tài khoản chỉ một cú nhấp và là vĩnh viễn — không mẫu thiết kế đánh lừa, không rào cản.',
        },
        {
          title: 'Không quảng cáo, không bán sự chú ý của bạn',
          body: 'Nevarro sống bằng phí đăng ký, không phải nhà quảng cáo. Thói quen đọc giúp bạn đọc tốt hơn — chúng không bao giờ bị bán hay chuyển cho bên thứ ba.',
        },
      ],
      footPre: 'Chi tiết được viết bằng ngôn ngữ dễ hiểu — ',
      footLink: 'đọc toàn bộ chính sách quyền riêng tư',
    },
  },

  id: {
    compare: {
      h2: 'Folder email tidak akan menemukan apa pun yang baru untukmu.',
      sub: 'Kotak masuk berserakan, satu filter yang kamu atur sekali, dan apa pun yang kebetulan disebut seorang teman — itulah keadaan sekarang. Ini celah yang ditutup Nevarro secara otomatis.',
      colStatusQuo: 'Keadaan sekarang',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'Melihat persis berapa yang Anda bayar untuk newsletter tiap bulan',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Tahu biaya nyata per edisi yang benar-benar Anda baca',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Diberi tahu langganan mana yang sebaiknya dibatalkan',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Membaca semua newsletter di satu tempat tenang tanpa iklan',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Menemukan buletin yang layak dibaca',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'Berhenti berlangganan tanpa mengaduk kotak masuk',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'Tetap mutakhir dengan sendirinya — tanpa perawatan',
          statusQuo: false,
          nevarro: true,
        },
      ],
      cta: 'Dapatkan Nevarro gratis',
      yes: 'Ya',
      limited: 'Terbatas',
      no: 'Tidak',
    },
    who: {
      h2: 'Dibuat untuk siapa pun yang tenggelam dalam langganan.',
      sub: 'Kalau salah satu terdengar seperti Anda, Nevarro mengubah cara Anda membaca.',
      personas: [
        {
          title: 'Si kelebihan langganan',
          body: 'Berlangganan selusin buletin, yang benar-benar dibaca tiga. Nevarro menunjukkan yang tiga itu — dan menemukan yang akan lebih kamu sukai.',
        },
        {
          title: 'Si pengejar topik',
          body: 'Kamu menyelami satu topik sekaligus. Nevarro menemukan buletin tentang topik itu yang belum kamu kenal, dan menjaganya tetap bersama sebagai Stack.',
        },
        {
          title: 'Si pembaca serius',
          body: 'Anda ingin membaca, bukan menyortir. Satu pembaca tenang tanpa iklan untuk tiap langganan, dengan posisi baca tersimpan di semua perangkat.',
        },
        {
          title: 'Sang pengarsip',
          body: 'Buletin yang ingin kamu simpan, bukan sekadar dilihat sekilas. Soroti bagian yang layak dibaca ulang, cari di setiap edisi yang pernah kamu terima, dan susun Stacks yang membuat setahun bacaan bisa ditengok lagi.',
        },
      ],
    },
    trust: {
      h2: 'Newsletter Anda. Bukan seluruh kotak masuk Anda.',
      sub: 'Nevarro dibangun untuk memperoleh kepercayaan. Beginilah persisnya bacaan dan data Anda diperlakukan.',
      points: [
        {
          title: 'Kami tidak pernah membaca email pribadi Anda',
          body: 'Nevarro hanya menangani newsletter yang diarahkan kepadanya — tidak ada yang lain dari kotak masuk Anda. Tidak ada pemindaian seluruh kotak surat dan tidak ada berbagi kata sandi.',
        },
        {
          title: 'Data Anda tetap milik Anda',
          body: 'Ekspor atau hapus semuanya kapan pun. Menghapus akun cukup satu klik dan bersifat permanen — tanpa pola gelap, tanpa berbelit.',
        },
        {
          title: 'Tanpa iklan, tanpa menjual perhatian Anda',
          body: 'Nevarro dibiayai langganan, bukan pengiklan. Kebiasaan membaca Anda membantu Anda membaca lebih baik — tidak pernah dijual atau diserahkan ke pihak ketiga.',
        },
      ],
      footPre: 'Detailnya ditulis dengan bahasa sederhana — ',
      footLink: 'baca kebijakan privasi selengkapnya',
    },
  },

  th: {
    compare: {
      h2: 'โฟลเดอร์ในอีเมลจะไม่ช่วยคุณค้นพบอะไรใหม่',
      sub: 'กล่องจดหมายที่กระจัดกระจาย ตัวกรองที่ตั้งไว้ครั้งเดียว และชื่อที่เพื่อนเอ่ยถึงโดยบังเอิญ — นั่นคือสภาพปัจจุบัน นี่คือช่องว่างที่ Nevarro ปิดให้คุณเอง',
      colStatusQuo: 'สภาพปัจจุบัน',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: 'เห็นชัดว่าคุณจ่ายค่าจดหมายข่าวเดือนละเท่าไร',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: 'รู้ต้นทุนจริงต่อฉบับที่คุณได้อ่านจริง ๆ',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'มีคนบอกว่าควรยกเลิกการสมัครไหนบ้าง', statusQuo: false, nevarro: true },
        {
          label: 'อ่านจดหมายข่าวทุกฉบับในที่เงียบ ๆ ที่เดียว ไม่มีโฆษณา',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'ค้นพบจดหมายข่าวที่ควรอ่าน',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: 'ยกเลิกรับได้โดยไม่ต้องรื้อกล่องจดหมาย',
          statusQuo: 'partial',
          nevarro: true,
        },
        { label: 'อัปเดตตัวเองได้ — ไม่ต้องคอยดูแล', statusQuo: false, nevarro: true },
      ],
      cta: 'รับ Nevarro ฟรี',
      yes: 'ใช่',
      limited: 'จำกัด',
      no: 'ไม่',
    },
    who: {
      h2: 'สร้างมาเพื่อทุกคนที่กำลังจมอยู่กับการสมัครสมาชิก',
      sub: 'ถ้าข้อไหนฟังดูเหมือนคุณ Nevarro จะเปลี่ยนวิธีที่คุณอ่าน',
      personas: [
        {
          title: 'คนที่สมัครไว้เยอะเกิน',
          body: 'สมัครไว้สิบกว่าฉบับ แต่อ่านจริงสามฉบับ Nevarro บอกคุณว่าสามฉบับไหน — และหาฉบับที่คุณน่าจะชอบมากกว่า',
        },
        {
          title: 'คนที่ตามหัวข้อ',
          body: 'คุณเจาะลึกทีละหัวข้อ Nevarro หาจดหมายข่าวในหัวข้อนั้นที่คุณยังไม่รู้จัก และเก็บรวมไว้เป็น Stack',
        },
        {
          title: 'คนที่อ่านลึก',
          body: 'คุณอยากอ่าน ไม่ใช่มานั่งคัดแยก โปรแกรมอ่านที่เงียบและไร้โฆษณาสำหรับทุกการสมัคร พร้อมจำตำแหน่งที่อ่านค้างไว้ทุกอุปกรณ์',
        },
        {
          title: 'นักเก็บสะสม',
          body: 'จดหมายข่าวที่คุณอยากเก็บไว้ ไม่ใช่แค่กวาดตาผ่าน ไฮไลต์สิ่งที่ควรกลับมาอ่าน ค้นทุกฉบับที่เคยได้รับ และสร้าง Stacks ที่เปลี่ยนการอ่านทั้งปีให้กลับมาดูได้',
        },
      ],
    },
    trust: {
      h2: 'จดหมายข่าวของคุณ ไม่ใช่ทั้งกล่องจดหมายของคุณ',
      sub: 'Nevarro สร้างขึ้นเพื่อให้ได้รับความไว้วางใจ นี่คือวิธีที่การอ่านและข้อมูลของคุณถูกจัดการ อย่างตรงไปตรงมา',
      points: [
        {
          title: 'เราไม่เคยอ่านอีเมลส่วนตัวของคุณ',
          body: 'Nevarro จัดการเฉพาะจดหมายข่าวที่ถูกส่งต่อมาเท่านั้น — ไม่แตะอย่างอื่นในกล่องจดหมายของคุณ ไม่มีการสแกนทั้งกล่อง และไม่มีการขอรหัสผ่าน',
        },
        {
          title: 'ข้อมูลของคุณยังเป็นของคุณ',
          body: 'ส่งออกหรือลบทุกอย่างเมื่อไรก็ได้ การลบบัญชีทำได้ในคลิกเดียวและเป็นการถาวร — ไม่มีลูกเล่นหน่วงเหนี่ยว ไม่มีขั้นตอนกวนใจ',
        },
        {
          title: 'ไม่มีโฆษณา ไม่ขายความสนใจของคุณ',
          body: 'Nevarro อยู่ได้ด้วยค่าสมาชิก ไม่ใช่ผู้ลงโฆษณา พฤติกรรมการอ่านของคุณมีไว้ช่วยให้คุณอ่านได้ดีขึ้น — ไม่เคยถูกขายหรือส่งต่อให้บุคคลที่สาม',
        },
      ],
      footPre: 'รายละเอียดเขียนไว้ด้วยภาษาที่เข้าใจง่าย — ',
      footLink: 'อ่านนโยบายความเป็นส่วนตัวฉบับเต็ม',
    },
  },

  zh: {
    compare: {
      h2: '邮箱里的文件夹不会帮你发现任何新东西。',
      sub: '分散的收件箱、一次设好的过滤规则、朋友偶然提过的名字——这就是现状。Nevarro 会自动把这个缺口补上。',
      colStatusQuo: '现状',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: '清楚看到你每月在新闻通讯上花了多少钱',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: '知道你真正读完的每一期，实际成本是多少',
          statusQuo: false,
          nevarro: true,
        },
        { label: '有人告诉你该取消哪些订阅', statusQuo: false, nevarro: true },
        {
          label: '在一个安静无广告的地方读完所有新闻通讯',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: '发现值得读的电子报',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: '不必翻遍收件箱就能退订',
          statusQuo: 'partial',
          nevarro: true,
        },
        { label: '自动保持最新——无需手动维护', statusQuo: false, nevarro: true },
      ],
      cta: '免费获取 Nevarro',
      yes: '是',
      limited: '有限',
      no: '否',
    },
    who: {
      h2: '为每一个被订阅淹没的人而做。',
      sub: '如果其中一条说的就是你，Nevarro 会改变你阅读的样子。',
      personas: [
        {
          title: '订阅过量的人',
          body: '订了十几份，真正读的只有三份。Nevarro 会告诉你是哪三份——并找出你本来会更喜欢的那些。',
        },
        {
          title: '追一个主题的人',
          body: '你一次只深挖一个主题。Nevarro 会找出这个主题里你还没遇到的电子报，并把它们作为一个 Stack 收在一起。',
        },
        {
          title: '深度阅读的人',
          body: '你想读，而不是分拣。为每份订阅提供一个安静、无广告的阅读器，并在你所有设备上记住读到哪里。',
        },
        {
          title: '收藏型读者',
          body: '有些电子报值得留下，而不只是扫一眼。把值得回看的段落高亮，检索你收到过的每一期，用 Stacks 把一年的阅读变成可以再翻阅的东西。',
        },
      ],
    },
    trust: {
      h2: '你的新闻通讯。而不是你的整个收件箱。',
      sub: 'Nevarro 的设计就是为了赢得信任。你的阅读和数据究竟如何被处理，说明如下。',
      points: [
        {
          title: '我们从不读你的私人邮件',
          body: 'Nevarro 只处理路由到它的新闻通讯——你收件箱里的其他内容一概不碰。不会扫描整个邮箱，也不需要共享密码。',
        },
        {
          title: '你的数据仍归你所有',
          body: '随时导出或删除全部内容。删除账号只需一次点击，且不可撤销——没有套路挽留，也没有繁琐关卡。',
        },
        {
          title: '没有广告，不出售你的注意力',
          body: 'Nevarro 靠订阅费维持，而不是广告主。你的阅读习惯只用于帮助你读得更好——绝不出售，也不交给第三方。',
        },
      ],
      footPre: '细节都用平实的语言写明了——',
      footLink: '阅读完整隐私政策',
    },
  },

  ja: {
    compare: {
      h2: 'メールのフォルダは、新しい書き手を見つけてはくれません。',
      sub: 'ばらばらの受信箱、一度だけ設定したフィルタ、友人がたまたま教えてくれたもの。それが今のやり方です。Nevarro はその差を自動で埋めます。',
      colStatusQuo: '現状',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: '毎月ニュースレターにいくら払っているかを正確に把握する',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: '実際に読んだ1号あたりの本当のコストを知る',
          statusQuo: false,
          nevarro: true,
        },
        { label: 'どの購読を解約すべきか教えてもらう', statusQuo: false, nevarro: true },
        {
          label: 'すべてのニュースレターを広告のない静かな場所で読む',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: '読む価値のあるニュースレターを見つける',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: '受信箱を掘り返さずに購読解除する',
          statusQuo: 'partial',
          nevarro: true,
        },
        { label: '自動で最新に保たれる——手作業のメンテ不要', statusQuo: false, nevarro: true },
      ],
      cta: 'Nevarro を無料で使う',
      yes: 'はい',
      limited: '一部のみ',
      no: 'いいえ',
    },
    who: {
      h2: '購読に溺れているすべての人へ。',
      sub: 'どれかが自分のことだと感じたら、Nevarro は読み方そのものを変えます。',
      personas: [
        {
          title: '購読しすぎる人',
          body: '十数誌を購読して、実際に読むのは3誌。Nevarro はその3誌を示し、もっと好みに合うものを見つけます。',
        },
        {
          title: 'ひとつのテーマを追う人',
          body: '一度にひとつの分野を深く掘ります。Nevarro はまだ出会っていない同じ分野のニュースレターを見つけ、Stack としてまとめて保ちます。',
        },
        {
          title: 'じっくり読む人',
          body: '読みたいのであって、仕分けたいのではない。すべての購読に静かで広告のないリーダーを。読みかけの位置はすべての端末で保たれます。',
        },
        {
          title: 'アーカイブ派',
          body: '流し読みで終わらせたくないニュースレターに。読み返す価値のある部分をハイライトし、受け取ったすべての号を検索し、1年分の読書を見返せる Stacks にまとめられます。',
        },
      ],
    },
    trust: {
      h2: 'あなたのニュースレター。受信箱まるごとではありません。',
      sub: 'Nevarro は信頼を得るために作られています。あなたの読書とデータの扱いは、正確に次のとおりです。',
      points: [
        {
          title: '個人のメールは決して読みません',
          body: 'Nevarro が扱うのは、そこへ配送されたニュースレターだけ——受信箱のほかの中身には触れません。メールボックス全体のスキャンも、パスワードの共有もありません。',
        },
        {
          title: 'データはあなたのものです',
          body: 'いつでもすべてを書き出す、または削除できます。アカウント削除はワンクリックで、取り消しはできません——引き留めの仕掛けも、面倒な手続きもなし。',
        },
        {
          title: '広告なし、あなたの注意を売りません',
          body: 'Nevarro を支えるのは購読料であり、広告主ではありません。読書習慣はあなたがより良く読むために使われ、売られることも第三者に渡ることもありません。',
        },
      ],
      footPre: '詳細は平易な言葉で書いています — ',
      footLink: 'プライバシーポリシー全文を読む',
    },
  },

  ko: {
    compare: {
      h2: '메일 폴더는 새로운 글을 찾아주지 않습니다.',
      sub: '흩어진 받은편지함, 한 번 만들어 둔 필터, 친구가 우연히 알려준 것. 그게 지금의 방식입니다. Nevarro는 그 간격을 알아서 메웁니다.',
      colStatusQuo: '지금의 방식',
      colNevarro: 'Nevarro',
      rows: [
        {
          label: '매달 뉴스레터에 얼마를 쓰는지 정확히 보기',
          statusQuo: 'partial',
          nevarro: true,
        },
        {
          label: '실제로 읽은 한 호당 진짜 비용 알기',
          statusQuo: false,
          nevarro: true,
        },
        { label: '어떤 구독을 해지해야 하는지 알려받기', statusQuo: false, nevarro: true },
        {
          label: '모든 뉴스레터를 광고 없는 조용한 곳에서 읽기',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: '읽을 만한 뉴스레터 발견하기',
          statusQuo: false,
          nevarro: true,
        },
        {
          label: '받은편지함을 뒤지지 않고 구독 해지하기',
          statusQuo: 'partial',
          nevarro: true,
        },
        { label: '알아서 최신 상태로 유지 — 손댈 일 없음', statusQuo: false, nevarro: true },
      ],
      cta: 'Nevarro 무료로 시작',
      yes: '예',
      limited: '제한적',
      no: '아니오',
    },
    who: {
      h2: '구독에 파묻힌 모든 사람을 위해.',
      sub: '이 중 하나가 당신 이야기라면, Nevarro는 읽는 방식을 바꿉니다.',
      personas: [
        {
          title: '너무 많이 구독한 사람',
          body: '열두 개를 구독했지만 실제로 읽는 건 세 개. Nevarro는 그 세 개를 알려주고, 더 마음에 들었을 것들을 찾아냅니다.',
        },
        {
          title: '한 주제를 파는 사람',
          body: '한 번에 한 분야를 깊이 봅니다. Nevarro는 그 분야를 다루는, 아직 못 만난 뉴스레터를 찾아 Stack으로 함께 모아 둡니다.',
        },
        {
          title: '깊이 읽는 사람',
          body: '분류가 아니라 읽기를 원합니다. 모든 구독을 담는 조용하고 광고 없는 리더, 읽던 위치는 모든 기기에서 그대로.',
        },
        {
          title: '아카이브형 독자',
          body: '훑고 넘기기 아까운 뉴스레터를 위해. 다시 볼 만한 부분을 하이라이트하고, 받은 모든 호를 검색하고, 1년치 읽기를 다시 찾아볼 수 있는 Stacks로 묶으세요.',
        },
      ],
    },
    trust: {
      h2: '당신의 뉴스레터. 받은편지함 전체가 아니라.',
      sub: 'Nevarro는 신뢰를 얻기 위해 만들어졌습니다. 당신의 읽기와 데이터가 어떻게 다뤄지는지 정확히 알려드립니다.',
      points: [
        {
          title: '개인 이메일은 절대 읽지 않습니다',
          body: 'Nevarro는 그리로 전달된 뉴스레터만 처리합니다 — 받은편지함의 다른 것은 건드리지 않습니다. 메일함 전체 스캔도, 비밀번호 공유도 없습니다.',
        },
        {
          title: '당신의 데이터는 당신 것입니다',
          body: '언제든 전부 내보내거나 삭제하세요. 계정 삭제는 한 번의 클릭이며 되돌릴 수 없습니다 — 붙잡는 장치도, 번거로운 절차도 없습니다.',
        },
        {
          title: '광고 없음, 당신의 주의를 팔지 않음',
          body: 'Nevarro는 광고주가 아니라 구독료로 운영됩니다. 읽기 습관은 당신이 더 잘 읽도록 돕는 데 쓰이며, 판매되거나 제3자에게 넘어가지 않습니다.',
        },
      ],
      footPre: '자세한 내용은 쉬운 말로 적어두었습니다 — ',
      footLink: '개인정보처리방침 전문 읽기',
    },
  },
};
