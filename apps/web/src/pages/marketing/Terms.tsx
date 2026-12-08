import { Prose } from '@nevarro/ui';
import { PublicChrome } from '../../components/public/PublicChrome';
import { useLanguage } from '../../lib/i18n/language';
import { usePageMeta, type PageMeta } from '../../lib/page-meta';
import { PAYWALL } from '../../lib/paywall';

export const META: Record<'en' | 'fr', PageMeta> = {
  en: {
    title: 'Terms of service — Nevarro',
    description:
      'The plain-language terms for your Nevarro account: what you can expect from us, what we ask of you, and how the open-source licence relates to the hosted service.',
  },
  fr: {
    title: 'Conditions d’utilisation — Nevarro',
    description:
      'Les conditions en langage clair de votre compte Nevarro : ce que vous pouvez attendre de nous, ce que nous vous demandons, et le lien entre la licence libre et le service hébergé.',
  },
};

const LAST_UPDATED = '2026-12-08';

/**
 * Terms of service. As with Privacy, the French body is a courtesy
 * translation and says so — the English text is the binding one.
 *
 * Two things an external audit flagged, and what was done about each:
 *
 * - **No governing law.** There was no jurisdiction clause at all, which left
 *   the whole document without a forum or a body of law to read it under.
 *   Added: Ontario, plus the federal law applying there. The consumer carve-out
 *   at the end of that section is deliberate — a blanket forum clause does not
 *   actually displace a non-waivable consumer-protection right where the reader
 *   lives, so claiming otherwise would be a term we could not enforce.
 *
 * - **Billing described plans nobody can buy.** The section opened with "paid
 *   plans are billed in advance" and set out annual refund terms, while there
 *   is no checkout and `PLAN_ENFORCEMENT` is pinned false. With the open-source
 *   release it says what is true — free, nothing collected, nothing charged —
 *   and the paid terms only render if `PAYWALL` is ever switched on.
 *
 * - **Open-source software.** Added with the AGPL-3.0 release: these terms
 *   cover the hosted service, the licence covers the code, and instances run
 *   by others are not ours.
 *
 * **Still open, and a deliberate choice rather than an oversight:** these terms
 * name no contracting entity, and Privacy names no data controller. The audit
 * asked for one and it was declined for now. Governing law without a named
 * party is weaker than it looks, and PIPEDA-style transparency expects an
 * identifiable controller — see followups/legal-entity-unnamed.md.
 */
export function TermsPage() {
  usePageMeta(META, '/terms');
  const { lang } = useLanguage();
  return (
    <PublicChrome>
      <section className="mx-auto max-w-3xl px-6 py-12">
        <header className="mb-8">
          <h1 className="text-3xl font-semibold tracking-tight">
            {lang === 'fr' ? 'Conditions' : 'Terms'}
          </h1>
          <p className="mt-2 text-xs text-[color:var(--text-muted)]">
            {lang === 'fr'
              ? `Dernière mise à jour : ${LAST_UPDATED}.`
              : `Last updated ${LAST_UPDATED}.`}
          </p>
        </header>
        <Prose size="base">{lang === 'fr' ? <FrenchBody /> : <EnglishBody />}</Prose>
      </section>
    </PublicChrome>
  );
}

function EnglishBody() {
  return (
    <>
      <p>
        By using Nevarro you agree to a small handful of common-sense rules. We&apos;ll keep this
        plain.
      </p>

      <h2>Account</h2>
      <p>
        You&apos;re responsible for what happens under your account. Pick a strong password and
        don&apos;t share it.
      </p>

      <h2>Acceptable use</h2>
      <ul>
        <li>Don&apos;t use Nevarro to launder spam or relay unsolicited mail.</li>
        <li>
          Don&apos;t scrape or systematically copy the inboxes of other Nevarro users — Nevarro is a
          tool for you, not a feed for downstream services.
        </li>
      </ul>

      <h2>Billing</h2>
      {PAYWALL ? (
        <p>
          Paid plans are billed in advance. Cancel anytime; you keep paid features through the end
          of the current billing period. Annual plans are non-refundable after 14 days except where
          law requires otherwise.
        </p>
      ) : (
        <p>
          Nevarro is free. We collect no payment method and charge nothing. If we ever offer
          optional paid features on nevarroapp.com, we will announce them well in advance, and you
          will never be charged without opting in first.
        </p>
      )}

      <h2>Open-source software</h2>
      <p>
        Nevarro&apos;s source code is published under the GNU Affero General Public License, version
        3 (AGPL-3.0). These terms govern your use of the hosted service at nevarroapp.com; your
        rights to use, copy, modify and distribute the code are governed by that licence. Copies of
        Nevarro run by other people are not operated by us, and these terms do not cover them.
      </p>

      <h2>Termination</h2>
      <p>
        We may suspend or close accounts that violate these terms or that we reasonably believe are
        being used to harm other people. We&apos;ll tell you why.
      </p>

      <h2>Liability</h2>
      <p>
        Nevarro is provided as-is. We do our best to be reliable but we&apos;re not liable for
        indirect damages stemming from use of the service. Where law allows, our maximum aggregate
        liability is capped at the amount you paid us in the prior 12 months.
      </p>

      <h2>Governing law</h2>
      <p>
        These terms are governed by the laws of the Province of Ontario and the federal laws of
        Canada that apply there, without regard to conflict-of-laws rules. The courts of Ontario
        have exclusive jurisdiction over any dispute arising out of them. Nothing here removes a
        consumer-protection right you hold under the law of the place you live where that law says
        the right cannot be waived.
      </p>

      <h2>Changes</h2>
      <p>
        We&apos;ll post material changes here with a new last-updated date. Continuing to use
        Nevarro after a change means you accept the new terms.
      </p>

      <h2>Questions</h2>
      <p>
        Email <a href="mailto:hello@nevarroapp.com">hello@nevarroapp.com</a>.
      </p>
    </>
  );
}

function FrenchBody() {
  return (
    <>
      <p>
        <em>
          Traduction fournie à titre informatif. En cas de divergence, la version anglaise prévaut.
        </em>
      </p>
      <p>
        En utilisant Nevarro, vous acceptez une petite poignée de règles de bon sens. Nous resterons
        simples.
      </p>

      <h2>Compte</h2>
      <p>
        Vous êtes responsable de ce qui se passe sous votre compte. Choisissez un mot de passe
        robuste et ne le partagez pas.
      </p>

      <h2>Utilisation acceptable</h2>
      <ul>
        <li>
          N&apos;utilisez pas Nevarro pour blanchir du pourriel ou relayer du courrier non
          sollicité.
        </li>
        <li>
          Ne moissonnez pas et ne copiez pas systématiquement les boîtes de réception d&apos;autres
          utilisateurs de Nevarro — Nevarro est un outil pour vous, pas un flux pour des services en
          aval.
        </li>
      </ul>

      <h2>Facturation</h2>
      {PAYWALL ? (
        <p>
          Les forfaits payants sont facturés d&apos;avance. Annulez en tout temps; vous conservez
          les fonctionnalités payantes jusqu&apos;à la fin de la période de facturation en cours.
          Les forfaits annuels ne sont pas remboursables après 14 jours, sauf lorsque la loi
          l&apos;exige.
        </p>
      ) : (
        <p>
          Nevarro est gratuit. Aucun moyen de paiement n&apos;est collecté et rien n&apos;est
          facturé. Si nous offrons un jour des fonctionnalités payantes facultatives sur
          nevarroapp.com, nous l&apos;annoncerons bien à l&apos;avance, et vous ne serez jamais
          débité sans avoir donné votre accord.
        </p>
      )}

      <h2>Logiciel libre</h2>
      <p>
        Le code source de Nevarro est publié sous la licence publique générale GNU Affero, version 3
        (AGPL-3.0). Les présentes conditions régissent votre utilisation du service hébergé à
        nevarroapp.com; vos droits d&apos;utiliser, de copier, de modifier et de distribuer le code
        sont régis par cette licence. Les copies de Nevarro exploitées par d&apos;autres personnes
        ne sont pas gérées par nous et ne sont pas couvertes par les présentes conditions.
      </p>

      <h2>Résiliation</h2>
      <p>
        Nous pouvons suspendre ou fermer les comptes qui enfreignent ces conditions ou dont nous
        croyons raisonnablement qu&apos;ils servent à nuire à autrui. Nous vous dirons pourquoi.
      </p>

      <h2>Responsabilité</h2>
      <p>
        Nevarro est fourni tel quel. Nous faisons de notre mieux pour être fiables, mais nous ne
        sommes pas responsables des dommages indirects découlant de l&apos;utilisation du service.
        Là où la loi le permet, notre responsabilité totale maximale est plafonnée au montant que
        vous nous avez payé au cours des 12 derniers mois.
      </p>

      <h2>Droit applicable</h2>
      <p>
        Les présentes conditions sont régies par les lois de la province d&apos;Ontario et par les
        lois fédérales du Canada qui y sont applicables, sans égard aux règles de conflit de lois.
        Les tribunaux de l&apos;Ontario ont compétence exclusive sur tout litige qui en découle.
        Rien ici ne supprime un droit de protection du consommateur que vous détenez en vertu du
        droit de votre lieu de résidence lorsque ce droit ne peut être écarté.
      </p>

      <h2>Modifications</h2>
      <p>
        Nous publierons les changements importants ici, avec une nouvelle date de mise à jour.
        Continuer d&apos;utiliser Nevarro après un changement signifie que vous acceptez les
        nouvelles conditions.
      </p>

      <h2>Questions</h2>
      <p>
        Écrivez à <a href="mailto:hello@nevarroapp.com">hello@nevarroapp.com</a>.
      </p>
    </>
  );
}
