import { Prose } from '@nevarro/ui';
import { PublicChrome } from '../../components/public/PublicChrome';
import { useLanguage } from '../../lib/i18n/language';
import { usePageMeta, type PageMeta } from '../../lib/page-meta';

export const META: Record<'en' | 'fr', PageMeta> = {
  en: {
    title: 'Privacy policy — Nevarro',
    description:
      'How Nevarro handles your data: what we collect, where newsletter content is stored, what we never see, and how to export or delete everything you own.',
  },
  fr: {
    title: 'Politique de confidentialité — Nevarro',
    description:
      'Comment Nevarro traite vos données : ce que nous collectons, où vit le contenu, ce que nous ne voyons jamais, et comment tout exporter ou supprimer.',
  },
};

const LAST_UPDATED = '2026-05-30';

/**
 * Privacy policy. The French body is a courtesy translation — the English text
 * is the binding one, and the FR page says so up front (standard practice for
 * translated legal text that hasn't had legal review).
 */
export function PrivacyPage() {
  usePageMeta(META, '/privacy');
  const { lang } = useLanguage();
  return (
    <PublicChrome>
      <section className="mx-auto max-w-3xl px-6 py-12">
        <header className="mb-8">
          <h1 className="text-3xl font-semibold tracking-tight">
            {lang === 'fr' ? 'Confidentialité' : 'Privacy'}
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
      <p>We collect the minimum we need to run Nevarro. Concretely:</p>
      <h2>What we store</h2>
      <ul>
        <li>
          <strong>Account.</strong> Email and a hashed password.
        </li>
        <li>
          <strong>Newsletter issues.</strong> The newsletters you subscribe to through Nevarro, kept
          on R2 storage we control.
        </li>
        <li>
          <strong>Reading signals.</strong> Open, read, save, snooze, and archive events tied to
          your account. These power your stats and the recommendation engine.
        </li>
        <li>
          <strong>Subscriptions you manage in-app.</strong> Sender, cost, status.
        </li>
      </ul>

      <h2>What we don&apos;t do</h2>
      <ul>
        <li>We don&apos;t sell or share reading data with advertisers.</li>
        <li>We don&apos;t mine the text of your newsletters to train external models.</li>
        <li>We don&apos;t SMS or call you. Email + in-app only.</li>
      </ul>

      <h2>Third-party processors</h2>
      <p>
        Postmark handles inbound email. Cloudflare R2 stores newsletter HTML. Hosting runs on
        Fly.io. If you connect a card statement (Plaid), Plaid is the processor for that connection
        — we receive only normalised transaction descriptions, not raw card numbers.
      </p>

      <h2>Your controls</h2>
      <p>
        Export your data or delete your account from Settings → Danger Zone. Account deletion
        removes your data within 30 days; anonymised aggregate stats may be retained.
      </p>

      <h2>Reach us</h2>
      <p>
        Email <a href="mailto:privacy@nevarroapp.com">privacy@nevarroapp.com</a> and a human will
        answer.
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
      <p>Nous recueillons le minimum nécessaire pour faire fonctionner Nevarro. Concrètement :</p>
      <h2>Ce que nous conservons</h2>
      <ul>
        <li>
          <strong>Compte.</strong> Votre courriel et un mot de passe haché.
        </li>
        <li>
          <strong>Numéros d&apos;infolettres.</strong> Les infolettres auxquelles vous vous abonnez
          via Nevarro, conservées sur un stockage R2 que nous contrôlons.
        </li>
        <li>
          <strong>Signaux de lecture.</strong> Les événements d&apos;ouverture, de lecture, de
          sauvegarde, de report et d&apos;archivage liés à votre compte. Ils alimentent vos
          statistiques et le moteur de recommandations.
        </li>
        <li>
          <strong>Abonnements gérés dans l&apos;appli.</strong> Expéditeur, coût, statut.
        </li>
      </ul>

      <h2>Ce que nous ne faisons pas</h2>
      <ul>
        <li>Nous ne vendons ni ne partageons vos données de lecture avec des annonceurs.</li>
        <li>
          Nous n&apos;exploitons pas le texte de vos infolettres pour entraîner des modèles
          externes.
        </li>
        <li>
          Nous ne vous envoyons pas de textos et ne vous appelons pas. Courriel et notifications
          dans l&apos;appli seulement.
        </li>
      </ul>

      <h2>Sous-traitants tiers</h2>
      <p>
        Postmark gère le courriel entrant. Cloudflare R2 stocke le HTML des infolettres.
        L&apos;hébergement tourne sur Fly.io. Si vous connectez un relevé de carte (Plaid), Plaid
        est le sous-traitant de cette connexion — nous ne recevons que des descriptions de
        transactions normalisées, jamais les numéros de carte.
      </p>

      <h2>Vos contrôles</h2>
      <p>
        Exportez vos données ou supprimez votre compte depuis Réglages → Zone de danger. La
        suppression du compte efface vos données dans les 30 jours; des statistiques agrégées
        anonymisées peuvent être conservées.
      </p>

      <h2>Nous joindre</h2>
      <p>
        Écrivez à <a href="mailto:privacy@nevarroapp.com">privacy@nevarroapp.com</a> et un humain
        vous répondra.
      </p>
    </>
  );
}
