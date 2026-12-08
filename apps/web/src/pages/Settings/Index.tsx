import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft } from '@nevarro/ui';
import { SettingsSections } from '../../components/settings/SettingsSections';
import { useDocumentTitle } from '../../lib/page-meta';

/**
 * Standalone `/settings` page. The sections themselves live in the shared
 * `SettingsSections` (rendered identically inside the reading-Home Settings
 * space); this page only supplies the reading-Home page chrome — a slim
 * back-to-Home link plus the eyebrow + title header — and the deep-link scroll
 * so `/settings#billing` still lands on its section.
 */
export function SettingsIndexPage() {
  useDocumentTitle('Settings');
  const { hash } = useLocation();

  // Deep-link to a section, e.g. /settings#billing from the account menu.
  useEffect(() => {
    const id = hash.replace(/^#/, '');
    if (!id) return;
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [hash]);

  return (
    <main className="mx-auto max-w-[860px] px-6 pb-24 pt-10 sm:px-10">
      <header className="mb-9">
        <Link
          to="/home?space=settings"
          className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-[color:var(--text-muted)] transition-colors hover:text-[color:var(--n-900)]"
        >
          <ArrowLeft size={16} /> Home
        </Link>
        <div className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
          Settings
        </div>
        <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-[color:var(--n-900)]">
          Preferences
        </h1>
      </header>

      <SettingsSections />
    </main>
  );
}
