import { Link } from 'react-router-dom';
import { useAuth } from '@nevarro/hooks';
import { NotFound } from '@nevarro/ui';
import { PublicChrome } from '../components/public/PublicChrome';
import { useCopy } from '../lib/i18n/language';
import { usePageMeta, type PageMeta } from '../lib/page-meta';

/** No canonical path — a 404 renders for arbitrary URLs and must not claim one. */
export const META: Record<'en' | 'fr', PageMeta> = {
  en: {
    title: 'Page not found — Nevarro',
    description:
      'That page doesn’t exist or has moved. Head back to Nevarro to keep reading your newsletters.',
  },
  fr: {
    title: 'Page introuvable — Nevarro',
    description:
      'Cette page n’existe pas ou a été déplacée. Revenez sur Nevarro pour continuer à lire vos infolettres.',
  },
};

const COPY = {
  en: {
    title: 'Page not found.',
    description: "The link you followed doesn't lead anywhere we recognise.",
    backToApp: 'Back to Home',
    backToHome: 'Back to home',
  },
  fr: {
    title: 'Page introuvable.',
    description: 'Le lien que vous avez suivi ne mène nulle part que nous connaissions.',
    backToApp: "Retour à l'accueil",
    backToHome: "Retour à l'accueil",
  },
};

export function NotFoundPage() {
  usePageMeta(META);
  const { isAuthenticated } = useAuth();
  const t = useCopy(COPY);
  return (
    <PublicChrome>
      <div className="flex min-h-[60vh] items-center justify-center p-6">
        <NotFound
          title={t.title}
          description={t.description}
          cta={
            <Link
              to={isAuthenticated ? '/home' : '/'}
              className="rounded border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
            >
              {isAuthenticated ? t.backToApp : t.backToHome}
            </Link>
          }
        />
      </div>
    </PublicChrome>
  );
}
