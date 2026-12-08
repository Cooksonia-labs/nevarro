import type { ReactNode } from 'react';

interface Props {
  /** Left-side label — the setting's name. */
  label: string;
  /** Optional helper text below the label. */
  description?: string;
  /** Right-side control. Inline edit, toggle, button, badge — anything. */
  children: ReactNode;
  /**
   * Pass `true` when the row is purely informational (no interactive
   * control). Tightens the bottom padding so two info rows stack
   * cleanly without looking like form fields.
   */
  inert?: boolean;
}

/**
 * Single row inside a `SettingsSection`. Label + optional helper on
 * the left, control on the right. Always two-column on ≥sm; stacks
 * on mobile.
 *
 * Don't add a "destructive" variant — destructive actions sit inside
 * the Danger Zone `SettingsSection`, which already provides the
 * tonal cue.
 */
export function SettingsRow({ label, description, children, inert }: Props) {
  return (
    <div
      data-testid="settings-row"
      data-inert={inert ? '' : undefined}
      className="flex flex-col gap-2 border-t border-[color:var(--n-200)] py-3 first:border-t-0 first:pt-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
    >
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-[color:var(--n-900)]">{label}</div>
        {description ? (
          <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">{description}</p>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center justify-end gap-2">{children}</div>
    </div>
  );
}
