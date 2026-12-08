import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ErrorState,
  LoadingState,
  SettingsRow,
  SettingsSection,
  Skeleton,
} from '@nevarro/ui';
import { useAuth, useDigestPreference, useUpdateDigestPreference } from '@nevarro/hooks';
import type { DigestPreference, DigestPreferencePatch } from '@nevarro/api-client';
import { ThemeToggle } from '../../components/ThemeToggle';
import { Switch } from '../../components/Switch';
import { DigestPreview } from '../../components/settings/DigestPreview';
import { detectTimezone } from '../../lib/timezone';
import { useDocumentTitle } from '../../lib/page-meta';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatNextSendAt(iso: string | null, tz: string): string {
  if (!iso) return 'Digests are paused';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toISOString();
  }
}

function toTimeString(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function parseTimeString(value: string): { sendHour: number; sendMinute: number } | null {
  const m = value.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const sendHour = Number(m[1]);
  const sendMinute = Number(m[2]);
  if (sendHour < 0 || sendHour > 23 || sendMinute < 0 || sendMinute > 59) return null;
  return { sendHour, sendMinute };
}

export function DigestSettingsPage() {
  useDocumentTitle('Digest settings');
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const detectedTz = useMemo(() => detectTimezone(), []);
  const prefQuery = useDigestPreference();
  const mutation = useUpdateDigestPreference();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (mutation.isSuccess) setErrorMsg(null);
    if (mutation.isError) {
      const err = mutation.error;
      const msg =
        typeof err === 'object' && err && 'message' in err
          ? String((err as { message: string }).message)
          : 'Failed to save';
      setErrorMsg(msg);
    }
  }, [mutation.isSuccess, mutation.isError, mutation.error]);

  // Auto-adopt the detected timezone for new users still on UTC default.
  useEffect(() => {
    if (
      prefQuery.data &&
      prefQuery.data.timezone === 'UTC' &&
      detectedTz !== 'UTC' &&
      !mutation.isPending
    ) {
      mutation.mutate({ timezone: detectedTz });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefQuery.data?.timezone]);

  if (!user) return null;

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const save = (patch: DigestPreferencePatch) => mutation.mutate(patch);

  return (
    <main className="mx-auto flex h-full max-w-3xl flex-col gap-6 p-6">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link
            to="/settings"
            aria-label="Back to settings"
            className="inline-flex items-center gap-1 rounded border border-[color:var(--n-300)] px-2 py-1 text-xs hover:bg-[color:var(--n-100)]"
          >
            <ArrowLeft size={14} /> Settings
          </Link>
          <h1 className="text-xl font-semibold">Email digests</h1>
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <button
            type="button"
            onClick={handleLogout}
            className="rounded border border-[color:var(--n-300)] px-2 py-1 text-xs hover:bg-[color:var(--n-100)]"
          >
            Sign out
          </button>
        </div>
      </header>

      {prefQuery.isLoading ? (
        <LoadingState ariaLabel="Loading digest settings">
          <Skeleton height={20} width="40%" />
          <Skeleton height={48} className="mt-3" />
          <Skeleton height={48} className="mt-2" />
          <Skeleton height={48} className="mt-2" />
        </LoadingState>
      ) : prefQuery.error || !prefQuery.data ? (
        <ErrorState
          title="Couldn't load digest settings."
          cta={
            <button
              type="button"
              onClick={() => prefQuery.refetch()}
              className="rounded border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)]"
            >
              Try again
            </button>
          }
        />
      ) : (
        <div className="flex flex-col gap-6 lg:grid lg:grid-cols-2 lg:items-start">
          <div className="flex flex-col gap-6">
            <ScheduleSection
              prefs={prefQuery.data}
              detectedTz={detectedTz}
              onSave={save}
              isSaving={mutation.isPending}
            />
            <DaysSection prefs={prefQuery.data} onSave={save} />
            <ContentSection prefs={prefQuery.data} onSave={save} />
            <SavedReadsSection prefs={prefQuery.data} onSave={save} />
            {errorMsg ? (
              <p role="alert" className="text-xs text-[color:var(--danger)]">
                {errorMsg}
              </p>
            ) : null}
          </div>
          <div className="flex flex-col gap-6">
            <DigestPreview />
            {prefQuery.data.savedWeeklyEnabled ? <DigestPreview variant="saved" /> : null}
          </div>
        </div>
      )}
    </main>
  );
}

interface SectionProps {
  prefs: DigestPreference;
  onSave: (patch: DigestPreferencePatch) => void;
}

function ScheduleSection({
  prefs,
  detectedTz,
  onSave,
  isSaving,
}: SectionProps & { detectedTz: string; isSaving: boolean }) {
  return (
    <SettingsSection
      id="schedule"
      title="Schedule"
      description={`Next send: ${formatNextSendAt(prefs.nextSendAt, prefs.timezone)}`}
    >
      <SettingsRow label="Status" {...(isSaving ? { description: 'Saving…' } : {})}>
        <div className="inline-flex items-center gap-2 text-sm">
          <span className="text-[color:var(--text-muted)]">
            {prefs.enabled ? 'Enabled' : 'Paused'}
          </span>
          <Switch
            checked={prefs.enabled}
            onChange={(next) => onSave({ enabled: next })}
            ariaLabel="Enable digest"
          />
        </div>
      </SettingsRow>
      <SettingsRow label="Send time">
        <input
          type="time"
          value={toTimeString(prefs.sendHour, prefs.sendMinute)}
          onChange={(e) => {
            const parsed = parseTimeString(e.target.value);
            if (parsed) onSave(parsed);
          }}
          aria-label="Send time"
          className="rounded-md border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-2.5 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-[color:var(--accent)]"
        />
      </SettingsRow>
      <SettingsRow label="Time zone" description="IANA name (e.g. America/Los_Angeles).">
        <input
          type="text"
          value={prefs.timezone}
          onChange={(e) => onSave({ timezone: e.target.value })}
          aria-label="Time zone"
          className="w-48 rounded-md border border-[color:var(--n-300)] bg-[color:var(--n-50)] px-2.5 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-[color:var(--accent)]"
        />
        {prefs.timezone !== detectedTz ? (
          <button
            type="button"
            onClick={() => onSave({ timezone: detectedTz })}
            className="rounded border border-[color:var(--n-300)] px-2 py-0.5 text-[11px] text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
          >
            use {detectedTz}
          </button>
        ) : null}
      </SettingsRow>
    </SettingsSection>
  );
}

function DaysSection({ prefs, onSave }: SectionProps) {
  return (
    <SettingsSection id="days" title="Days" description="Which days the digest is sent.">
      <SettingsRow label="Send on" inert>
        <div className="flex flex-wrap gap-1">
          {DAY_LABELS.map((label, idx) => {
            const checked = prefs.daysOfWeek.includes(idx);
            return (
              <label
                key={label}
                className={
                  'cursor-pointer rounded border px-2 py-1 text-xs ' +
                  (checked
                    ? 'border-[color:var(--accent)] bg-[color:var(--accent)] text-[color:var(--n-50)]'
                    : 'border-[color:var(--n-300)] text-[color:var(--n-700)]')
                }
              >
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={checked}
                  onChange={() => {
                    const next = checked
                      ? prefs.daysOfWeek.filter((d) => d !== idx)
                      : [...prefs.daysOfWeek, idx].sort();
                    onSave({ daysOfWeek: next });
                  }}
                  aria-label={`Send on ${label}`}
                />
                {label}
              </label>
            );
          })}
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}

function ContentSection({ prefs, onSave }: SectionProps) {
  return (
    <SettingsSection id="content" title="Content" description="What goes in the email body.">
      <SettingsRow label="Issues" description="Top 5 keeps the digest short.">
        <label className="inline-flex items-center gap-2 text-sm">
          <input
            type="radio"
            name="topFiveOnly"
            checked={prefs.topFiveOnly}
            onChange={() => onSave({ topFiveOnly: true })}
          />
          Top 5
        </label>
        <label className="inline-flex items-center gap-2 text-sm">
          <input
            type="radio"
            name="topFiveOnly"
            checked={!prefs.topFiveOnly}
            onChange={() => onSave({ topFiveOnly: false })}
          />
          All unread
        </label>
      </SettingsRow>
      <SettingsRow label="Show reading time">
        <input
          type="checkbox"
          checked={prefs.includeReadingTime}
          onChange={(e) => onSave({ includeReadingTime: e.target.checked })}
          aria-label="Include reading time"
        />
      </SettingsRow>
      <SettingsRow label="Show recommendations">
        <input
          type="checkbox"
          checked={prefs.includeRecommendations}
          onChange={(e) => onSave({ includeRecommendations: e.target.checked })}
          aria-label="Include recommendations"
        />
      </SettingsRow>
    </SettingsSection>
  );
}

/**
 * The weekly "what you saved" email.
 *
 * A separate switch from the daily digest, not a content checkbox on it, because
 * it is a separate send answering a different question — "what did you set aside
 * and never come back to". Deliberately reuses the send time above rather than
 * growing a second clock: a reader who has said "08:00, my time" once should not
 * have to say it again, so this section only owns the on/off and the weekday.
 */
function SavedReadsSection({ prefs, onSave }: SectionProps) {
  return (
    <SettingsSection
      id="saved-reads"
      title="Saved reads"
      description={
        prefs.savedWeeklyEnabled
          ? `Next send: ${formatNextSendAt(prefs.savedWeeklyNextSendAt, prefs.timezone)}`
          : 'A weekly email with only the editions you saved.'
      }
    >
      <SettingsRow
        label="Weekly saved-issues email"
        description="Everything you saved in the last 7 days, once a week. Sent at the same time of day as the digest above."
      >
        <div className="inline-flex items-center gap-2 text-sm">
          <span className="text-[color:var(--text-muted)]">
            {prefs.savedWeeklyEnabled ? 'Enabled' : 'Off'}
          </span>
          <Switch
            checked={prefs.savedWeeklyEnabled}
            onChange={(next) => onSave({ savedWeeklyEnabled: next })}
            ariaLabel="Enable weekly saved-issues email"
          />
        </div>
      </SettingsRow>
      {prefs.savedWeeklyEnabled ? (
        <SettingsRow label="Send on" inert>
          <div className="flex flex-wrap gap-1">
            {DAY_LABELS.map((label, idx) => {
              const checked = prefs.savedWeeklyDay === idx;
              return (
                <label
                  key={label}
                  className={
                    'cursor-pointer rounded border px-2 py-1 text-xs ' +
                    (checked
                      ? 'border-[color:var(--accent)] bg-[color:var(--accent)] text-[color:var(--n-50)]'
                      : 'border-[color:var(--n-300)] text-[color:var(--n-700)]')
                  }
                >
                  <input
                    type="radio"
                    name="savedWeeklyDay"
                    className="sr-only"
                    checked={checked}
                    onChange={() => onSave({ savedWeeklyDay: idx })}
                    aria-label={`Send saved reads on ${label}`}
                  />
                  {label}
                </label>
              );
            })}
          </div>
        </SettingsRow>
      ) : null}
    </SettingsSection>
  );
}
