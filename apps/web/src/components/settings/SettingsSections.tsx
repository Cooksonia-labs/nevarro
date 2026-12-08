import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { InlineEdit, KeyCaptureInput, SettingsRow, SettingsSection } from '@nevarro/ui';
import { ApiError } from '@nevarro/api-client';
import {
  useAuth,
  useDigestPreference,
  useNotificationPreference,
  useReferralCount,
  useUpdateNotificationPreference,
  useUpdateUsername,
} from '@nevarro/hooks';
import { InterestsSection } from './InterestsSection';
import { AskMemoriesRows } from './AskMemoriesRows.js';
import { FeedbackSection } from './FeedbackSection';
import { SharedLinksSection } from './SharedLinksSection';
import { DeleteAccountDialog } from './DeleteAccountDialog';
import { ConfirmButton } from '../common/ConfirmButton';
import { DisconnectExtensionButton } from './DisconnectExtensionButton';
import { useAsk } from '../ask/ask-context';
import { AvatarPickerDialog } from '../avatar/AvatarPickerDialog';
import { ExtensionInstructionsDialog } from '../ExtensionInstructionsDialog';
import { Switch } from '../Switch';
import { useInboxDensity } from '../../lib/inbox/use-density';
import { notificationReenableSteps } from '../../lib/push/notification-help';
import { useReaderPrefs } from '../../lib/reader/prefs';
import { setDelightPrefs, useDelightPrefs } from '../../lib/delight/prefs';
import { resolveChord, SHORTCUTS, useShortcutBindings } from '../../lib/shortcuts';
import { shareIssue } from '../../lib/reader/share';
import { USERNAME_RULES, usernameError as validateUsername } from '../../lib/username';
import { useToast } from '../../lib/toast';
import { useWebPush } from '../../lib/push/use-web-push';
import { API_BASE, PUBLIC_APP_ORIGIN } from '../../lib/config';
import { PAYWALL } from '../../lib/paywall';

/**
 * The full stack of settings sections, rendered identically on the standalone
 * `/settings` page and inside the reading-Home Settings space (`?space=settings`).
 * Each section owns its own data via the shared hooks; the parent supplies only
 * the page/space chrome (header + width). Keeping the sections here — one source
 * of truth — is what lets both surfaces wear the new-Home look without drift.
 */
export function SettingsSections() {
  const { user, logout, logoutEverywhere } = useAuth();
  const navigate = useNavigate();
  const { showToast } = useToast();

  if (!user) return null;

  const handleSignOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const handleSignOutEverywhere = async () => {
    try {
      await logoutEverywhere();
      navigate('/login', { replace: true });
    } catch {
      // Nothing was revoked, so say so rather than leaving them on a page
      // that looks as if it worked.
      showToast({
        variant: 'error',
        message: 'Couldn’t sign out other devices. Try again.',
      });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <ProfileSection
        email={user.email}
        username={user.username}
        timezone={user.timezone}
        avatarUrl={user.avatarUrl}
      />
      <InboxSection />
      <ReadingSection />
      <InterestsSection interests={user.interests} />
      <AskSection />
      <SoundMotionSection />
      <DigestSection />
      <NotificationsSection />
      <ReferralSection />
      <ShortcutsSection />
      <SharedLinksSection />
      <ConnectionsSection isAdmin={user.isAdmin} />
      <FeedbackSection />
      <DangerZoneSection
        onSignOut={handleSignOut}
        onSignOutEverywhere={handleSignOutEverywhere}
        email={user.email}
        hasPassword={user.hasPassword}
      />
    </div>
  );
}

function ProfileSection({
  email,
  username,
  timezone,
  avatarUrl,
}: {
  email: string;
  username: string | null;
  timezone: string;
  avatarUrl: string | null;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const updateUsername = useUpdateUsername();

  const onSaveUsername = (next: string) => {
    const trimmed = next.trim();
    setUsernameError(null);
    if (trimmed === (username ?? '')) return;
    const ruleError = validateUsername(trimmed);
    if (ruleError) {
      setUsernameError(ruleError);
      return;
    }
    updateUsername.mutate(trimmed, {
      onError: (err) => {
        if (err instanceof ApiError && err.status === 409) {
          setUsernameError('That username is taken.');
        } else if (err instanceof ApiError && err.status === 400) {
          setUsernameError('That username is reserved — please pick another.');
        } else {
          setUsernameError('Couldn’t save your username — please try again.');
        }
      },
    });
  };
  return (
    <SettingsSection id="profile" title="Profile" description="Your account identity.">
      <SettingsRow
        label="Profile picture"
        description="Pick a Nevarro original or upload your own."
      >
        <div className="flex items-center gap-3">
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt="Your profile picture"
              data-testid="profile-avatar-preview"
              className="h-10 w-10 rounded-full border border-[color:var(--n-200)] object-cover"
            />
          ) : (
            <span
              aria-hidden
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[color:var(--n-100)] text-xs font-semibold text-[color:var(--n-700)]"
            >
              {email.slice(0, 2).toUpperCase()}
            </span>
          )}
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            data-testid="profile-change-photo"
            className="rounded border border-[color:var(--n-300)] px-2 py-1 text-xs text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
          >
            {avatarUrl ? 'Change picture' : 'Choose a picture'}
          </button>
        </div>
      </SettingsRow>
      <SettingsRow label="Email" description="Used for sign-in and digests." inert>
        <span className="text-sm text-[color:var(--n-700)]">{email}</span>
      </SettingsRow>
      <SettingsRow
        label="Username"
        description={`A unique handle for your account — ${USERNAME_RULES} Your email stays your login.`}
      >
        <div className="flex flex-col items-end gap-1">
          <InlineEdit
            kind="text"
            value={username ?? ''}
            onSave={onSaveUsername}
            maxLength={20}
            placeholder="username"
            ariaLabel="Edit your username"
            disabled={updateUsername.isPending}
            formatDisplay={(v) => (v ? `@${v}` : 'Choose a username')}
          />
          {usernameError ? (
            <p role="alert" className="text-xs text-[color:var(--danger)]">
              {usernameError}
            </p>
          ) : null}
        </div>
      </SettingsRow>
      <SettingsRow label="Time zone" inert>
        <span className="text-sm text-[color:var(--n-700)]">{timezone}</span>
      </SettingsRow>
      <AvatarPickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        avatarUrl={avatarUrl}
      />
    </SettingsSection>
  );
}

function InboxSection() {
  const { density, setDensity } = useInboxDensity();
  return (
    <SettingsSection id="inbox" title="Inbox" description="How issues are laid out and grouped.">
      <SettingsRow label="Row density" description="Comfortable is the default.">
        <InlineEdit
          kind="select"
          value={density}
          onSave={(next) => setDensity(next as typeof density)}
          options={[
            { value: 'comfortable', label: 'Comfortable' },
            { value: 'cozy', label: 'Cozy' },
            { value: 'compact', label: 'Compact' },
          ]}
        />
      </SettingsRow>
    </SettingsSection>
  );
}

function AskSection() {
  const { openAsk } = useAsk();
  return (
    <SettingsSection
      id="ask"
      title="Ask"
      description="A grounded assistant for your newsletters — every answer cites the issues it drew from, and it never answers from outside your library."
    >
      <SettingsRow
        label="Ask your library"
        description="Ask across your subscriptions, the issue you're reading, or the catalog to discover something new."
      >
        <button
          type="button"
          onClick={() => openAsk({ mode: 'library' })}
          className="rounded-lg bg-[color:var(--accent)] px-3 py-1.5 text-sm font-semibold text-[color:var(--n-50)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]"
        >
          Open Ask
        </button>
      </SettingsRow>
      <AskMemoriesRows />
    </SettingsSection>
  );
}

function ReadingSection() {
  const { prefs, setWidth, setSize, setTheme } = useReaderPrefs();
  return (
    <SettingsSection
      id="reading"
      title="Reading"
      description="Defaults for /issue/:id. Per-issue tweaks live in the TypeControls."
    >
      <SettingsRow label="Width">
        <InlineEdit
          kind="select"
          value={prefs.width}
          onSave={(v) => setWidth(v as typeof prefs.width)}
          options={[
            { value: 'narrow', label: 'Narrow' },
            { value: 'medium', label: 'Medium' },
            { value: 'wide', label: 'Wide' },
          ]}
        />
      </SettingsRow>
      <SettingsRow label="Text size">
        <InlineEdit
          kind="select"
          value={prefs.size}
          onSave={(v) => setSize(v as typeof prefs.size)}
          options={[
            { value: 'cozy', label: 'Cozy' },
            { value: 'default', label: 'Default' },
            { value: 'large', label: 'Large' },
          ]}
        />
      </SettingsRow>
      <SettingsRow label="Reading theme">
        <InlineEdit
          kind="select"
          value={prefs.theme}
          onSave={(v) => setTheme(v as typeof prefs.theme)}
          options={[
            { value: 'system', label: 'System' },
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
            { value: 'sepia', label: 'Sepia' },
            { value: 'high-contrast', label: 'High contrast' },
            { value: 'true-black', label: 'True black' },
          ]}
        />
      </SettingsRow>
    </SettingsSection>
  );
}

function SoundMotionSection() {
  const { sound, reduceEffects } = useDelightPrefs();
  return (
    <SettingsSection
      id="feel"
      title="Sound & motion"
      description="Small flourishes around saving and sending. All optional, all off by default."
    >
      <SettingsRow
        label="Interface sound"
        description="A soft tock when you send or save. Stays quiet while this window isn't focused."
      >
        <Switch
          checked={sound}
          onChange={(next) => setDelightPrefs({ sound: next })}
          ariaLabel="Interface sound"
        />
      </SettingsRow>
      <SettingsRow
        label="Reduce motion & effects"
        description="Quiet the animations and confetti. Your system 'reduce motion' setting is always honoured on top of this."
      >
        <Switch
          checked={reduceEffects}
          onChange={(next) => setDelightPrefs({ reduceEffects: next })}
          ariaLabel="Reduce motion and effects"
        />
      </SettingsRow>
    </SettingsSection>
  );
}

function DigestSection() {
  const prefQuery = useDigestPreference();
  const summary = prefQuery.data
    ? prefQuery.data.enabled
      ? `On — next ${prefQuery.data.nextSendAt ? new Date(prefQuery.data.nextSendAt).toLocaleString() : 'soon'}`
      : 'Paused'
    : '—';
  return (
    <SettingsSection id="digest" title="Digest" description="Daily summary of what you missed.">
      <SettingsRow label="Status" description={summary} inert>
        <Link
          to="/settings/digest"
          className="rounded border border-[color:var(--n-300)] px-2.5 py-1 text-xs text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
        >
          Open digest settings
        </Link>
      </SettingsRow>
    </SettingsSection>
  );
}

const PUSH_BTN_PRIMARY =
  'rounded-md bg-[color:var(--accent)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-50)] hover:opacity-95 disabled:opacity-50';
const PUSH_BTN_SECONDARY =
  'rounded-md border border-[color:var(--n-300)] px-3 py-1.5 text-sm font-medium text-[color:var(--n-900)] hover:bg-[color:var(--n-100)] disabled:opacity-50';

function NotificationsSection() {
  const prefQuery = useNotificationPreference();
  const mutation = useUpdateNotificationPreference();
  const webPush = useWebPush();
  const { showToast } = useToast();
  const checked = prefQuery.data?.notifyOnNewIssues ?? false;

  const handleEnable = async () => {
    const ok = await webPush.enable();
    // Enabling browser notifications implies you want them — flip the pref on.
    if (ok && !checked) mutation.mutate({ notifyOnNewIssues: true });
  };

  const handleTest = async () => {
    try {
      const sent = await webPush.sendTest();
      showToast({
        message:
          sent > 0
            ? 'Test notification sent — check your desktop.'
            : 'No browsers are subscribed yet. Enable notifications first.',
        variant: sent > 0 ? 'success' : 'warning',
      });
    } catch {
      showToast({ message: 'Could not send the test notification.', variant: 'error' });
    }
  };

  return (
    <SettingsSection
      id="notifications"
      title="Notifications"
      description="Get pinged when a new edition arrives — even when Nevarro is closed."
    >
      <SettingsRow
        label="Notify on new editions"
        description="Push you a notification when a newsletter you follow publishes."
      >
        <label className="inline-flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={checked}
            disabled={prefQuery.isLoading || mutation.isPending}
            onChange={(e) => mutation.mutate({ notifyOnNewIssues: e.target.checked })}
            aria-label="Notify on new editions"
          />
          <span className="text-[color:var(--n-700)]">{checked ? 'On' : 'Off'}</span>
        </label>
      </SettingsRow>

      <SettingsRow
        label="This browser"
        description="Show desktop notifications on this device, even when the tab is closed."
      >
        <div className="flex flex-col items-end gap-2">
          {!webPush.supported ? (
            webPush.unsupportedReason === 'ios-needs-install' ? (
              // iPhone/iPad only expose Push to a site installed to the Home
              // Screen. The capability check fails, but this is a step the user
              // can take — saying "not supported" here would be a dead end for
              // the platform where it is most recoverable.
              <div
                data-testid="notification-ios-install-steps"
                className="max-w-sm rounded-md border border-[color:var(--n-200)] bg-[color:var(--n-100)] px-4 py-3 text-left"
              >
                <p className="text-sm font-medium text-[color:var(--n-900)]">
                  Add Nevarro to your Home Screen first
                </p>
                <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">
                  On iPhone and iPad, Apple only allows notifications for sites you&rsquo;ve
                  installed. It takes a few seconds:
                </p>
                <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs text-[color:var(--n-700)]">
                  <li>Tap the Share button in the browser toolbar.</li>
                  <li>Choose &ldquo;Add to Home Screen&rdquo;, then Add.</li>
                  <li>Open Nevarro from your Home Screen and come back here.</li>
                </ol>
              </div>
            ) : (
              <span className="text-sm text-[color:var(--text-muted)]">
                Not supported in this browser
              </span>
            )
          ) : webPush.permission === 'denied' ? (
            <div
              data-testid="notification-reenable-steps"
              className="max-w-sm rounded-md border border-[color:var(--n-200)] bg-[color:var(--n-100)] px-4 py-3 text-left"
            >
              <p className="text-sm font-medium text-[color:var(--n-900)]">
                Notifications are blocked for this site
              </p>
              <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">
                Your browser remembers the block, so Nevarro can&rsquo;t ask again. To turn them
                back on:
              </p>
              <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs text-[color:var(--n-700)]">
                {notificationReenableSteps().map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              {webPush.enabled ? (
                <>
                  <button
                    type="button"
                    className={PUSH_BTN_SECONDARY}
                    disabled={webPush.busy}
                    onClick={() => void handleTest()}
                  >
                    Send test
                  </button>
                  <button
                    type="button"
                    className={PUSH_BTN_SECONDARY}
                    disabled={webPush.busy}
                    onClick={() => void webPush.disable()}
                  >
                    Disable
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className={PUSH_BTN_PRIMARY}
                  disabled={webPush.busy}
                  onClick={() => void handleEnable()}
                >
                  {webPush.busy ? 'Enabling…' : 'Enable on this browser'}
                </button>
              )}
            </div>
          )}
          {webPush.error && (
            <span className="text-xs text-[color:var(--danger)]">{webPush.error}</span>
          )}
        </div>
      </SettingsRow>
    </SettingsSection>
  );
}

function ReferralSection() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const referralQuery = useReferralCount();
  if (!user) return null;

  const referralLink = `${PUBLIC_APP_ORIGIN}/signup?ref=${user.referralCode}`;
  const referralCount = referralQuery.data?.count ?? 0;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(referralLink);
      showToast({ message: 'Referral link copied', variant: 'success' });
    } catch {
      showToast({ message: 'Could not copy the link', variant: 'error' });
    }
  };

  const shareLink = async () => {
    const result = await shareIssue({
      title: 'Nevarro — your newsletters, focused',
      url: referralLink,
    });
    if (result === 'copied') {
      showToast({ message: 'Referral link copied', variant: 'success' });
    }
  };

  return (
    <SettingsSection
      id="referral"
      title="Refer a friend"
      description={
        // The Pro-month reward only means something behind a paywall. Without
        // one (the open-source default) the link is just an invitation, and the
        // copy must not promise a credit that unlocks nothing.
        PAYWALL
          ? 'Invite a friend and you both get a free month of Pro.'
          : 'Invite a friend to Nevarro with your own link.'
      }
    >
      <SettingsRow
        label="Referrals so far"
        description={
          PAYWALL
            ? 'Each successful referral = 1 free month for you.'
            : 'People who signed up with your link.'
        }
        inert
      >
        <span className="text-sm font-medium tabular-nums">{referralCount}</span>
      </SettingsRow>

      {/* The link needs the full card width to stay on one line, so it drops
          the row layout — sanctioned by the SettingsSection contract. */}
      <div className="border-t border-[color:var(--n-200)] pt-3">
        <div className="text-sm font-medium text-[color:var(--n-900)]">Your referral link</div>
        <p className="mt-0.5 text-xs text-[color:var(--text-muted)]">
          {PAYWALL
            ? 'When a friend signs up with it, you both get 1 free month of Pro.'
            : 'When a friend signs up with it, they count towards your referrals.'}
        </p>
        <div className="mt-2 flex items-center gap-2">
          <code
            title={referralLink}
            className="min-w-0 flex-1 truncate rounded-md border border-[color:var(--n-200)] bg-[color:var(--n-100)] px-3 py-1.5 text-sm"
          >
            {referralLink}
          </code>
          <button type="button" onClick={() => void copyLink()} className={PUSH_BTN_PRIMARY}>
            Copy
          </button>
          {typeof navigator !== 'undefined' && typeof navigator.share === 'function' ? (
            <button type="button" onClick={() => void shareLink()} className={PUSH_BTN_SECONDARY}>
              Share
            </button>
          ) : null}
        </div>
      </div>
    </SettingsSection>
  );
}

function ShortcutsSection() {
  const { bindings, setBinding, resetBinding, resetAll } = useShortcutBindings();
  return (
    <SettingsSection
      id="shortcuts"
      title="Keyboard shortcuts"
      description="Rebind any chord by pressing the pill, then your new key. Escape cancels."
    >
      {SHORTCUTS.map((s) => {
        const chord = resolveChord(s.id, bindings);
        const dirty = bindings[s.id] !== undefined;
        return (
          <SettingsRow key={s.id} label={s.description}>
            {s.rebindable ? (
              <KeyCaptureInput
                value={chord}
                onSave={(next) => setBinding(s.id, next)}
                {...(dirty ? { onReset: () => resetBinding(s.id) } : {})}
              />
            ) : (
              <kbd className="rounded border border-[color:var(--n-300)] bg-[color:var(--n-100)] px-1.5 py-0.5 font-mono text-xs">
                {chord}
              </kbd>
            )}
          </SettingsRow>
        );
      })}
      <SettingsRow label="Reset all to defaults" inert>
        <button
          type="button"
          onClick={resetAll}
          className="rounded border border-[color:var(--n-300)] px-2 py-0.5 text-[11px] text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
        >
          Reset all
        </button>
      </SettingsRow>
    </SettingsSection>
  );
}

function ConnectionsSection({ isAdmin }: { isAdmin: boolean }) {
  const [showExtensionInstructions, setShowExtensionInstructions] = useState(false);
  return (
    <SettingsSection
      id="connections"
      title="Connections"
      description="Other places Nevarro reaches into."
    >
      <SettingsRow
        label="Gmail"
        description="Scan your inbox (read-only) and add the newsletters you already get to Nevarro."
      >
        <a
          href={`${API_BASE}/auth/gmail/start`}
          data-testid="gmail-import"
          className="rounded border border-[color:var(--accent)] px-2.5 py-1 text-xs font-medium text-[color:var(--accent)] hover:bg-[color:var(--accent)] hover:text-[color:var(--n-50)]"
        >
          Import from Gmail
        </a>
      </SettingsRow>
      <SettingsRow
        label="Browser extension"
        description="One-tap save from any page. Disconnecting signs the extension out in every browser it’s installed in."
      >
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowExtensionInstructions(true)}
            className="rounded border border-[color:var(--n-300)] px-2.5 py-1 text-xs text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
          >
            Install instructions
          </button>
          <DisconnectExtensionButton />
        </div>
      </SettingsRow>
      <SettingsRow
        label="Plaid Link"
        description="Read-only access to your card transactions, so spend numbers come from real data rather than memory."
      >
        <button
          type="button"
          disabled
          title="Plaid Link is coming soon"
          className="rounded border border-[color:var(--n-300)] bg-[color:var(--n-100)] px-2.5 py-1 text-xs text-[color:var(--n-700)] disabled:cursor-not-allowed disabled:opacity-70"
        >
          Connect <span className="ml-1 text-[10px] uppercase">soon</span>
        </button>
      </SettingsRow>
      <ImportEmlRow />
      <ExtensionInstructionsDialog
        open={showExtensionInstructions}
        onClose={() => setShowExtensionInstructions(false)}
      />
      {isAdmin ? (
        <SettingsRow label="Editorial picks" description="Admin-only.">
          <Link
            to="/admin/editorial"
            className="rounded border border-[color:var(--n-300)] px-2.5 py-1 text-xs text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
          >
            Open admin
          </Link>
        </SettingsRow>
      ) : null}
    </SettingsSection>
  );
}

/**
 * TEMPORARY tester on-ramp: upload an .eml exported from a mail client and it
 * lands in your inbox via the real ingestion pipeline (recipient is rewritten
 * server-side to your own Nevarro address). Remove once inbound email is live —
 * see followups/temp-eml-import.md.
 */
function ImportEmlRow() {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const res = await fetch(`${API_BASE}/import/eml`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'message/rfc822' },
        body: file,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? `Import failed (${res.status})`);
      }
      showToast({
        variant: 'success',
        message: 'Importing — it will appear in your inbox in a few seconds.',
      });
    } catch (err) {
      showToast({
        variant: 'error',
        message: err instanceof Error ? err.message : 'Could not import that file.',
      });
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <SettingsRow
      label="Import an email (.eml)"
      description="Temporary while inbound mail is offline: download a newsletter from your mail client (Gmail: ⋮ → Download message) and upload it here — it lands in your Nevarro inbox."
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".eml,message/rfc822"
        className="hidden"
        data-testid="import-eml-input"
        onChange={(e) => void handleFile(e.target.files?.[0])}
      />
      <button
        type="button"
        disabled={busy}
        onClick={() => fileInputRef.current?.click()}
        className="rounded border border-[color:var(--n-300)] px-2.5 py-1 text-xs text-[color:var(--n-700)] hover:bg-[color:var(--n-100)] disabled:opacity-50"
      >
        {busy ? 'Uploading…' : 'Upload .eml'}
      </button>
    </SettingsRow>
  );
}

function DangerZoneSection({
  onSignOut,
  onSignOutEverywhere,
  email,
  hasPassword,
}: {
  onSignOut: () => void;
  onSignOutEverywhere: () => void;
  email: string;
  hasPassword: boolean;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  return (
    <SettingsSection
      id="danger"
      title="Danger Zone"
      description="Sign out and account-level destructive actions."
      variant="danger"
    >
      <SettingsRow label="Sign out" description="Signs you out on this device only.">
        <button
          type="button"
          onClick={onSignOut}
          data-testid="settings-sign-out"
          className="rounded border border-[color:var(--n-300)] px-2.5 py-1 text-xs text-[color:var(--n-700)] hover:bg-[color:var(--n-100)]"
        >
          Sign out
        </button>
      </SettingsRow>
      <SettingsRow
        label="Sign out everywhere"
        description="Signs you out on every device and in the browser extension, including any session you don’t recognise."
      >
        <ConfirmButton
          label="Sign out everywhere"
          confirmLabel="Click again to sign out everywhere"
          onConfirm={onSignOutEverywhere}
          data-testid="settings-sign-out-everywhere"
          className="rounded border px-2.5 py-1 text-xs"
        />
      </SettingsRow>
      <SettingsRow
        label="Delete account"
        description="Permanently removes your account and all its data. This can’t be undone."
      >
        <button
          type="button"
          onClick={() => setConfirmOpen(true)}
          className="rounded border border-[color:var(--danger)] bg-[color:var(--n-50)] px-2.5 py-1 text-xs font-medium text-[color:var(--danger)] hover:bg-[color:var(--danger)] hover:text-[color:var(--n-50)]"
        >
          Delete account
        </button>
      </SettingsRow>
      <DeleteAccountDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        hasPassword={hasPassword}
        email={email}
      />
    </SettingsSection>
  );
}
