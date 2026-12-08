import { useEffect, useState } from 'react';
import {
  DEFAULT_API_BASE_URL,
  DEFAULT_WEB_BASE_URL,
  getSettings,
  setSettings,
} from '../lib/storage.js';

export function Options() {
  const [apiBaseUrl, setApiBaseUrl] = useState(DEFAULT_API_BASE_URL);
  const [webBaseUrl, setWebBaseUrl] = useState(DEFAULT_WEB_BASE_URL);
  const [verdictEnabled, setVerdictEnabled] = useState(true);
  const [verdictSites, setVerdictSites] = useState(true);
  const [verdictWebmail, setVerdictWebmail] = useState(true);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  useEffect(() => {
    void getSettings().then((s) => {
      setApiBaseUrl(s.apiBaseUrl);
      setWebBaseUrl(s.webBaseUrl);
      setVerdictEnabled(s.verdictEnabled);
      setVerdictSites(s.verdictSites);
      setVerdictWebmail(s.verdictWebmail);
    });
  }, []);

  function toggleVerdict(patch: {
    verdictEnabled?: boolean;
    verdictSites?: boolean;
    verdictWebmail?: boolean;
  }): void {
    if (patch.verdictEnabled !== undefined) setVerdictEnabled(patch.verdictEnabled);
    if (patch.verdictSites !== undefined) setVerdictSites(patch.verdictSites);
    if (patch.verdictWebmail !== undefined) setVerdictWebmail(patch.verdictWebmail);
    void setSettings(patch);
  }

  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        await setSettings({
          apiBaseUrl: apiBaseUrl.trim().replace(/\/$/, ''),
          webBaseUrl: webBaseUrl.trim().replace(/\/$/, ''),
        });
        setSavedAt(Date.now());
      }}
      style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      <h1 style={{ margin: 0 }}>Nevarro Clipper — Options</h1>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span>API base URL</span>
        <input
          type="url"
          value={apiBaseUrl}
          onChange={(e) => setApiBaseUrl(e.target.value)}
          required
          style={{
            padding: '8px 10px',
            fontSize: 14,
            border: '1px solid #cbd5e1',
            borderRadius: 6,
          }}
        />
      </label>

      <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span>Web app URL</span>
        <input
          type="url"
          value={webBaseUrl}
          onChange={(e) => setWebBaseUrl(e.target.value)}
          required
          style={{
            padding: '8px 10px',
            fontSize: 14,
            border: '1px solid #cbd5e1',
            borderRadius: 6,
          }}
        />
        {/* Deliberately its own field rather than derived from the API URL.
            That production happens to be api.nevarroapp.com -> nevarroapp.com
            is a deployment fact, not a rule, and guessing it wrong is exactly
            the bug this pairs with: every "open in Nevarro" link is built from
            this value. */}
        <small style={{ color: '#64748b' }}>Where “open in Nevarro” links go.</small>
      </label>

      <fieldset
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          border: '1px solid #e2e8f0',
          borderRadius: 6,
          padding: 12,
        }}
      >
        <legend style={{ fontWeight: 600 }}>Newsletter value popup</legend>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            type="checkbox"
            checked={verdictEnabled}
            onChange={(e) => toggleVerdict({ verdictEnabled: e.target.checked })}
          />
          <span>Show value verdicts</span>
        </label>
        <label
          style={{
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            opacity: verdictEnabled ? 1 : 0.5,
          }}
        >
          <input
            type="checkbox"
            checked={verdictSites}
            disabled={!verdictEnabled}
            onChange={(e) => toggleVerdict({ verdictSites: e.target.checked })}
          />
          <span>On newsletter websites</span>
        </label>
        <label
          style={{
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            opacity: verdictEnabled ? 1 : 0.5,
          }}
        >
          <input
            type="checkbox"
            checked={verdictWebmail}
            disabled={!verdictEnabled}
            onChange={(e) => toggleVerdict({ verdictWebmail: e.target.checked })}
          />
          <span>In webmail (Gmail)</span>
        </label>
      </fieldset>

      <button
        type="submit"
        style={{
          background: '#0ea5e9',
          color: 'white',
          border: 0,
          borderRadius: 6,
          padding: '8px 12px',
          fontWeight: 600,
          cursor: 'pointer',
          alignSelf: 'flex-start',
        }}
      >
        Save
      </button>
      {savedAt ? <p style={{ color: '#059669', margin: 0 }}>Saved.</p> : null}
    </form>
  );
}
