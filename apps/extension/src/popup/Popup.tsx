import { useEffect, useState } from 'react';
import { buildClient, loginAndIssueExtensionToken } from '../lib/api.js';
import { clearAuth, getAuth, getSettings, setAuth, type StoredAuth } from '../lib/storage.js';

interface ExtractedArticle {
  url: string;
  title: string;
  html: string;
  snippet: string | null;
  author: string | null;
  publishedAt: string | null;
  readTimeSeconds: number | null;
}

type ExtractResult = ExtractedArticle | { error: string };

type Status =
  | { kind: 'idle' }
  | { kind: 'clipping' }
  | { kind: 'success'; title: string; href: string }
  | { kind: 'error'; message: string };

export function Popup() {
  const [auth, setAuthState] = useState<StoredAuth | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void getAuth().then((a) => {
      setAuthState(a);
      setLoading(false);
    });
  }, []);

  if (loading) {
    return <p style={{ color: '#64748b' }}>Loading…</p>;
  }

  if (!auth) {
    return <LoginView onSignedIn={setAuthState} />;
  }

  return (
    <ClipView
      auth={auth}
      onSignOut={async () => {
        await clearAuth();
        setAuthState(null);
      }}
    />
  );
}

function LoginView({ onSignedIn }: { onSignedIn: (a: StoredAuth) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        setBusy(true);
        try {
          const result = await loginAndIssueExtensionToken(email, password);
          const stored: StoredAuth = {
            token: result.token,
            expiresAt: result.expiresAt,
            userEmail: result.userEmail,
          };
          await setAuth(stored);
          onSignedIn(stored);
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Sign-in failed');
        } finally {
          setBusy(false);
        }
      }}
      style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      <h1 style={{ margin: 0, fontSize: 16 }}>Sign in to Nevarro</h1>
      <input
        type="email"
        required
        placeholder="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        style={inputStyle}
      />
      <input
        type="password"
        required
        placeholder="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        style={inputStyle}
      />
      {error ? <p style={{ color: '#dc2626', margin: 0 }}>{error}</p> : null}
      <button type="submit" disabled={busy} style={primaryButtonStyle}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
      <p style={{ margin: 0, fontSize: 12, color: '#64748b' }}>
        Set the API URL in <a onClick={() => chrome.runtime.openOptionsPage()}>options</a> if you
        run a non-default backend.
      </p>
    </form>
  );
}

function ClipView({ auth, onSignOut }: { auth: StoredAuth; onSignOut: () => void }) {
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  async function clipCurrentTab() {
    setStatus({ kind: 'clipping' });
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) throw new Error('No active tab');

      const extracted = (await chrome.tabs.sendMessage(tab.id, {
        type: 'nevarro:extract',
      })) as ExtractResult;
      if ('error' in extracted) throw new Error(extracted.error);

      const client = await buildClient();
      const clip = await client.createClip({
        url: extracted.url,
        title: extracted.title,
        html: extracted.html,
        ...(extracted.snippet ? { snippet: extracted.snippet } : {}),
        ...(extracted.author ? { author: extracted.author } : {}),
        ...(extracted.publishedAt ? { publishedAt: extracted.publishedAt } : {}),
        ...(extracted.readTimeSeconds !== null
          ? { readTimeSeconds: extracted.readTimeSeconds }
          : {}),
      });

      const settings = await getSettings();
      // Human-facing link, so `webBaseUrl` — see the note in `background.ts`.
      const href = `${settings.webBaseUrl.replace(/\/$/, '')}/issue/${encodeURIComponent(clip.id)}`;
      setStatus({ kind: 'success', title: clip.title, href });
      void chrome.tabs.sendMessage(tab.id, {
        type: 'nevarro:toast',
        text: 'Saved to Nevarro',
        href,
      });
    } catch (err) {
      setStatus({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Clip failed',
      });
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong>Nevarro Clipper</strong>
        <button type="button" onClick={onSignOut} style={textButtonStyle}>
          sign out
        </button>
      </header>
      <p style={{ margin: 0, fontSize: 12, color: '#64748b' }}>Signed in as {auth.userEmail}</p>
      <button
        type="button"
        onClick={clipCurrentTab}
        disabled={status.kind === 'clipping'}
        style={primaryButtonStyle}
      >
        {status.kind === 'clipping' ? 'Saving…' : 'Clip this page'}
      </button>
      {status.kind === 'success' ? (
        <p style={{ margin: 0, color: '#059669' }}>
          Saved “{status.title}”.{' '}
          <a href={status.href} target="_blank" rel="noreferrer">
            Open
          </a>
        </p>
      ) : null}
      {status.kind === 'error' ? (
        <p style={{ margin: 0, color: '#dc2626' }}>{status.message}</p>
      ) : null}
    </div>
  );
}

const inputStyle: React.CSSProperties = {
  border: '1px solid #cbd5e1',
  borderRadius: 6,
  padding: '8px 10px',
  fontSize: 14,
};
const primaryButtonStyle: React.CSSProperties = {
  background: '#0ea5e9',
  color: 'white',
  border: 0,
  borderRadius: 6,
  padding: '8px 12px',
  fontWeight: 600,
  cursor: 'pointer',
};
const textButtonStyle: React.CSSProperties = {
  background: 'transparent',
  color: '#64748b',
  border: 0,
  cursor: 'pointer',
  fontSize: 12,
};
