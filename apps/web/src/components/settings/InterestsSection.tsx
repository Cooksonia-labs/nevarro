import { useState } from 'react';
import { SettingsSection, Spinner } from '@nevarro/ui';
import { normaliseInterests } from '@nevarro/api-client';
import { useUpdateInterests } from '@nevarro/hooks';
import { InterestChips } from '../interests/InterestChips';
import { useToast } from '../../lib/toast';

function sameSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const v of a) if (!b.has(v)) return false;
  return true;
}

/**
 * Settings → Interests. Lets a returning user revise the topics they picked at
 * onboarding; saving re-ranks their recommendations (the mutation invalidates
 * `me` + `recommendations`). Dirty state is derived by comparing the working set
 * against the persisted `interests`, so a successful save (which refetches `me`)
 * clears the Save button on its own.
 */
export function InterestsSection({ interests }: { interests: string[] }) {
  const persisted = new Set(normaliseInterests(interests));
  const [selected, setSelected] = useState<Set<string>>(() => new Set(persisted));
  const updateInterests = useUpdateInterests();
  const { showToast } = useToast();

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const dirty = !sameSet(selected, persisted);

  const save = () => {
    updateInterests.mutate([...selected], {
      onSuccess: () => showToast({ variant: 'success', message: 'Interests saved' }),
      onError: () =>
        showToast({
          variant: 'error',
          message: 'Couldn’t save your interests — please try again.',
        }),
    });
  };

  return (
    <SettingsSection
      id="interests"
      title="Interests"
      description="Topics you care about. We use these to line up newsletters worth reading."
    >
      <InterestChips selected={selected} onToggle={toggle} />
      <div className="mt-5 flex items-center gap-3">
        <button
          type="button"
          disabled={!dirty || updateInterests.isPending}
          onClick={save}
          data-testid="interests-save"
          className="inline-flex items-center justify-center gap-2 rounded-md bg-[color:var(--accent)] px-4 py-2 text-sm font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          {updateInterests.isPending ? <Spinner /> : null}
          Save
        </button>
        {dirty ? (
          <span className="text-xs text-[color:var(--text-muted)]">Unsaved changes</span>
        ) : null}
      </div>
    </SettingsSection>
  );
}
