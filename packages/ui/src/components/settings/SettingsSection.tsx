import type { ReactNode } from 'react';

interface Props {
  /** Section title — rendered as an h2. */
  title: string;
  /** Optional sentence under the title. Keep it explanatory, not marketing. */
  description?: string;
  /** Slug used as the `id` so the section can be deep-linked (`/settings#digest`). */
  id?: string;
  /**
   * Restrained variant for the Danger Zone — single bordered card with
   * a hairline of `--danger` on the left edge. **No red walls**.
   */
  variant?: 'default' | 'danger';
  children: ReactNode;
}

/**
 * One layout primitive for every settings surface. Locks down column
 * width, padding, header tone, and the rule beneath the heading so
 * every page reads as if it was drawn by the same hand.
 *
 * **No bespoke forms**: compose rows with `SettingsRow`, never reach
 * for a one-off layout. If a control needs more affordances than a
 * row provides, drop the row layout entirely for that control —
 * don't grow the row API.
 */
export function SettingsSection({ title, description, id, variant = 'default', children }: Props) {
  return (
    <section
      id={id}
      data-testid="settings-section"
      data-variant={variant}
      aria-labelledby={id ? `${id}-heading` : undefined}
      className={[
        // The reading-Home card look: soft 2xl radius on a raised n-100 surface
        // so settings read like the rest of the new UI (see SettingsSpace/MoneySpace).
        'rounded-2xl border bg-[color:var(--n-100)] px-5 py-5 sm:px-6',
        variant === 'danger'
          ? 'border-[color:var(--n-200)] border-l-[3px] border-l-[color:var(--danger)]'
          : 'border-[color:var(--n-200)]',
      ].join(' ')}
    >
      <header className="mb-3 flex flex-col gap-1 border-b border-[color:var(--n-200)] pb-3">
        <h2
          {...(id ? { id: `${id}-heading` } : {})}
          className="text-base font-semibold text-[color:var(--n-900)]"
        >
          {title}
        </h2>
        {description ? (
          <p className="text-xs text-[color:var(--text-muted)]">{description}</p>
        ) : null}
      </header>
      <div className="flex flex-col">{children}</div>
    </section>
  );
}
