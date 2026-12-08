import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { SettingsSections } from '../settings/SettingsSections';
import { SpaceIntroButton } from './space-intros/SpaceIntroButton';

/**
 * The Settings space — the full settings surface rendered inside the reading
 * Home, so browsing preferences never bounces you to a differently-styled page.
 * The sections come from the shared `SettingsSections` (the same ones the
 * standalone `/settings` page renders); this just wraps them in the Home
 * header + width and scrolls to a section when the account menu deep-links one
 * (`/home?space=settings#billing`).
 */
export function SettingsSpace() {
  const { hash } = useLocation();

  useEffect(() => {
    const id = hash.replace(/^#/, '');
    if (!id) return;
    // Defer past HomeShell's scroll-to-top on space change (parent passive
    // effects run after this child's), so the section actually wins.
    const raf = requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    return () => cancelAnimationFrame(raf);
  }, [hash]);

  return (
    <div className="mx-auto max-w-[860px] px-6 pb-24 pt-10 sm:px-10">
      <header className="mb-9">
        <div className="text-xs font-bold uppercase tracking-wider text-[color:var(--text-muted)]">
          Settings
        </div>
        <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-[color:var(--n-900)]">
          Preferences
        </h1>
        <div className="mt-3.5">
          <SpaceIntroButton label="What’s in Settings" />
        </div>
      </header>

      <SettingsSections />
    </div>
  );
}
