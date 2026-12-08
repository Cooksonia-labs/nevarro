import type { Verdict } from '@nevarro/api-client';
import { buildClient } from './lib/api.js';
import { getAuth, getSettings } from './lib/storage.js';

const CONTEXT_MENU_ID = 'nevarro-clip-link';

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: CONTEXT_MENU_ID,
    title: 'Save link to Nevarro',
    contexts: ['link'],
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID) return;
  const url = info.linkUrl;
  if (!url) return;
  void clipLinkUrl(url, tab?.id);
});

async function clipLinkUrl(url: string, tabId: number | undefined): Promise<void> {
  const auth = await getAuth();
  if (!auth) {
    await notify('Sign in to Nevarro from the extension popup to save links.');
    return;
  }
  try {
    const client = await buildClient();
    const clip = await client.createClipByUrl(url);
    const settings = await getSettings();
    // `apiBaseUrl` is where the extension talks; `webBaseUrl` is where the user
    // goes. The defaults differ (:3000 vs :5173), so building a human-facing
    // link from the API origin only ever worked on a machine running neither.
    // `content.ts` already gets this right — match it.
    const clipUrl = `${settings.webBaseUrl.replace(/\/$/, '')}/issue/${encodeURIComponent(clip.id)}`;
    if (tabId !== undefined) {
      await sendToast(tabId, `Saved "${truncate(clip.title, 60)}" to Nevarro`, clipUrl);
    } else {
      await notify(`Saved "${truncate(clip.title, 60)}" to Nevarro`);
    }
  } catch (err) {
    await notify(`Failed to save link: ${err instanceof Error ? err.message : 'unknown error'}`);
  }
}

async function sendToast(tabId: number, text: string, href?: string): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'nevarro:toast', text, href });
  } catch {
    await notify(text);
  }
}

async function notify(text: string): Promise<void> {
  try {
    await chrome.notifications?.create?.({
      type: 'basic',
      iconUrl: 'icons/icon-48.png',
      title: 'Nevarro',
      message: text,
    });
  } catch {
    // ignore — notifications permission isn't requested by default
  }
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

interface DetectMessage {
  type: 'nevarro:detect';
  kind: 'site' | 'mail';
  domain?: string;
  senderEmail?: string;
}

chrome.runtime.onMessage.addListener((msg: DetectMessage, sender) => {
  if (msg?.type === 'nevarro:detect') {
    void handleDetect(msg, sender.tab?.id);
  }
  return false;
});

async function handleDetect(msg: DetectMessage, tabId: number | undefined): Promise<void> {
  const settings = await getSettings();
  if (!settings.verdictEnabled) return;
  if (msg.kind === 'site' && !settings.verdictSites) return;
  if (msg.kind === 'mail' && !settings.verdictWebmail) return;

  const auth = await getAuth();
  if (!auth) return;

  try {
    const client = await buildClient();
    const verdict = await client.getVerdict({
      kind: msg.kind,
      ...(msg.domain ? { domain: msg.domain } : {}),
      ...(msg.senderEmail ? { senderEmail: msg.senderEmail } : {}),
    });

    if (verdict.kind === 'none') return;
    if (verdict.kind === 'subscribed') {
      await setBadge(tabId, 'ON');
      return;
    }

    await setBadge(tabId, '•');
    if (tabId === undefined) return;
    const inboxUrl = `${settings.webBaseUrl.replace(/\/$/, '')}/inbox`;
    const { title, body } = renderVerdict(verdict);
    await chrome.tabs.sendMessage(tabId, {
      type: 'nevarro:verdict-toast',
      title,
      body,
      href: inboxUrl,
    });
  } catch {
    // Never interrupt the user on failure.
  }
}

function renderVerdict(v: Verdict): { title: string; body: string } {
  const dollars = (cents?: number) => `$${((cents ?? 0) / 100).toFixed(2)}`;
  if (v.kind === 'cheaper') {
    return {
      title: 'Cheaper option',
      body: `${v.alternative?.name} saves ${dollars(v.monthlySavingsCents)}/mo vs ${v.newsletter?.name}.`,
    };
  }
  if (v.kind === 'better-value') {
    return {
      title: 'Better value for you',
      body: `${v.alternative?.name} — ${v.alternative?.reason}.`,
    };
  }
  return { title: 'New to you', body: `${v.newsletter?.name} isn't in your Nevarro yet.` };
}

async function setBadge(tabId: number | undefined, text: string): Promise<void> {
  if (tabId === undefined) return;
  await chrome.action.setBadgeText({ tabId, text });
  await chrome.action.setBadgeBackgroundColor({ tabId, color: '#0052d9' });
}

export {};
