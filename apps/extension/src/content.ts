import { Readability } from '@mozilla/readability';
import {
  registrableDomain,
  isKnownNewsletterSite,
  gmailSenderFromDoc,
  shouldQuery,
  pageHasNewsletterSignup,
  isFrequent,
} from './lib/detect.js';
import { getAuth, getSettings, recordVisit, dismissSite } from './lib/storage.js';

interface ExtractedArticle {
  url: string;
  title: string;
  html: string;
  snippet: string | null;
  author: string | null;
  publishedAt: string | null;
  readTimeSeconds: number | null;
}

interface ExtractMessage {
  type: 'nevarro:extract';
}

interface ShowToastMessage {
  type: 'nevarro:toast';
  text: string;
  href?: string;
}

interface VerdictToastMessage {
  type: 'nevarro:verdict-toast';
  title: string;
  body: string;
  href?: string;
}

type IncomingMessage = ExtractMessage | ShowToastMessage | VerdictToastMessage;

function extractArticle(): ExtractedArticle | { error: string } {
  const cloned = document.cloneNode(true) as Document;
  const reader = new Readability(cloned);
  const parsed = reader.parse();
  if (!parsed || !parsed.content) {
    return { error: 'Could not extract a readable article from this page.' };
  }

  const wordCount = parsed.textContent
    ? parsed.textContent.trim().split(/\s+/).filter(Boolean).length
    : 0;
  const readTimeSeconds = wordCount > 0 ? Math.max(30, Math.round((wordCount / 200) * 60)) : null;

  return {
    url: location.href,
    title: parsed.title || document.title || location.href,
    html: parsed.content,
    snippet: parsed.excerpt ?? null,
    author: parsed.byline ?? null,
    publishedAt: extractPublishedAt(),
    readTimeSeconds,
  };
}

function extractPublishedAt(): string | null {
  const selectors = [
    'meta[property="article:published_time"]',
    'meta[name="article:published_time"]',
    'meta[name="pubdate"]',
    'meta[name="date"]',
    'meta[itemprop="datePublished"]',
  ];
  for (const sel of selectors) {
    const el = document.querySelector(sel);
    const v = el?.getAttribute('content');
    if (v) {
      const d = new Date(v);
      if (!Number.isNaN(d.getTime())) return d.toISOString();
    }
  }
  const time = document.querySelector('time[datetime]');
  const dt = time?.getAttribute('datetime');
  if (dt) {
    const d = new Date(dt);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return null;
}

chrome.runtime.onMessage.addListener((message: IncomingMessage, _sender, sendResponse) => {
  if (message.type === 'nevarro:extract') {
    sendResponse(extractArticle());
    return false;
  }
  if (message.type === 'nevarro:toast') {
    showToast(message.text, message.href);
    sendResponse({ ok: true });
    return false;
  }
  if (message.type === 'nevarro:verdict-toast') {
    showVerdictToast(message);
    sendResponse({ ok: true });
    return false;
  }
  return false;
});

function showToast(text: string, href?: string): void {
  const existing = document.getElementById('nevarro-toast');
  if (existing) existing.remove();

  const el = document.createElement('div');
  el.id = 'nevarro-toast';
  el.style.cssText = [
    'position:fixed',
    'right:16px',
    'bottom:16px',
    'z-index:2147483647',
    'background:#0f172a',
    'color:#f8fafc',
    'padding:10px 14px',
    'border-radius:8px',
    'font:14px/1.4 -apple-system,Segoe UI,Roboto,sans-serif',
    'box-shadow:0 8px 24px rgba(0,0,0,0.25)',
    'display:flex',
    'gap:10px',
    'align-items:center',
  ].join(';');
  el.textContent = text;

  if (href) {
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noreferrer';
    a.textContent = 'open';
    a.style.cssText = 'color:#7dd3fc;text-decoration:underline;font-weight:600';
    el.append(' ', a);
  }

  document.body.appendChild(el);
  window.setTimeout(() => el.remove(), 5000);
}

function showVerdictToast(m: VerdictToastMessage): void {
  document.getElementById('nevarro-verdict')?.remove();

  const el = document.createElement('div');
  el.id = 'nevarro-verdict';
  el.style.cssText = [
    'position:fixed',
    'right:16px',
    'bottom:16px',
    'z-index:2147483647',
    'max-width:320px',
    'background:#0f172a',
    'color:#f8fafc',
    'padding:12px 32px 12px 14px',
    'border-radius:10px',
    'font:13px/1.45 -apple-system,Segoe UI,Roboto,sans-serif',
    'box-shadow:0 10px 30px rgba(0,0,0,0.3)',
  ].join(';');

  const title = document.createElement('div');
  title.textContent = m.title;
  title.style.cssText = 'font-weight:600;margin-bottom:2px';

  const body = document.createElement('div');
  body.textContent = m.body;
  body.style.cssText = 'color:#cbd5e1';

  el.append(title, body);

  if (m.href) {
    const a = document.createElement('a');
    a.href = m.href;
    a.target = '_blank';
    a.rel = 'noreferrer';
    a.textContent = 'Open in Nevarro';
    a.style.cssText =
      'display:inline-block;margin-top:8px;color:#6ea8ff;font-weight:600;text-decoration:underline';
    el.append(a);
  }

  const close = document.createElement('button');
  close.textContent = '×';
  close.setAttribute('aria-label', 'Dismiss');
  close.style.cssText =
    'position:absolute;top:6px;right:8px;background:none;border:0;color:#94a3b8;font-size:16px;line-height:1;cursor:pointer';
  close.addEventListener('click', () => el.remove());
  el.append(close);

  document.body.appendChild(el);
}

// Detect a newsletter context and ask the background worker for a verdict.
function detectNewsletter(): void {
  if (location.hostname === 'mail.google.com') {
    const sender = gmailSenderFromDoc(document);
    if (sender && shouldQuery(`mail:${sender}`)) {
      void chrome.runtime.sendMessage({
        type: 'nevarro:detect',
        kind: 'mail',
        senderEmail: sender,
      });
    }
    return;
  }
  const host = registrableDomain(location.href);
  if (host && isKnownNewsletterSite(host) && shouldQuery(`site:${host}`)) {
    void chrome.runtime.sendMessage({ type: 'nevarro:detect', kind: 'site', domain: host });
  }
}

/**
 * Frequency prompt: when the user is signed in and lands on a site that exposes
 * a newsletter signup but isn't a known platform, count distinct visit days; once
 * it's a place they return to often, offer to add it to Nevarro (once per page
 * session, suppressible per-site).
 */
async function detectFrequentSite(): Promise<void> {
  if (location.hostname === 'mail.google.com') return;
  const host = registrableDomain(location.href);
  if (!host || isKnownNewsletterSite(host)) return; // known platforms use the verdict flow
  if (!pageHasNewsletterSignup(document)) return;
  if (!shouldQuery(`freq:${host}`)) return;

  const auth = await getAuth();
  if (!auth) return;
  const settings = await getSettings();
  if (!settings.frequencyPromptEnabled) return;

  const today = new Date().toISOString().slice(0, 10);
  const visit = await recordVisit(host, today);
  if (visit.dismissed || !isFrequent(visit.days.length)) return;
  showFrequencyToast(host, settings.webBaseUrl);
}

function showFrequencyToast(domain: string, webBaseUrl: string): void {
  document.getElementById('nevarro-frequency')?.remove();

  const el = document.createElement('div');
  el.id = 'nevarro-frequency';
  el.style.cssText = [
    'position:fixed',
    'right:16px',
    'bottom:16px',
    'z-index:2147483647',
    'max-width:320px',
    'background:#0f172a',
    'color:#f8fafc',
    'padding:12px 32px 12px 14px',
    'border-radius:10px',
    'font:13px/1.45 -apple-system,Segoe UI,Roboto,sans-serif',
    'box-shadow:0 10px 30px rgba(0,0,0,0.3)',
  ].join(';');

  const title = document.createElement('div');
  title.textContent = `You're often on ${domain}`;
  title.style.cssText = 'font-weight:600;margin-bottom:2px';

  const body = document.createElement('div');
  body.textContent = 'It has a newsletter — add it to your Nevarro inbox?';
  body.style.cssText = 'color:#cbd5e1';
  el.append(title, body);

  const add = document.createElement('a');
  add.href = `${webBaseUrl.replace(/\/$/, '')}/inbox`;
  add.target = '_blank';
  add.rel = 'noreferrer';
  add.textContent = 'Add in Nevarro';
  add.style.cssText =
    'display:inline-block;margin-top:8px;color:#6ea8ff;font-weight:600;text-decoration:underline';
  el.append(add);

  const never = document.createElement('button');
  never.textContent = "Don't ask for this site";
  never.style.cssText =
    'display:block;margin-top:6px;background:none;border:0;color:#94a3b8;font-size:12px;cursor:pointer;padding:0';
  never.addEventListener('click', () => {
    void dismissSite(domain);
    el.remove();
  });
  el.append(never);

  const close = document.createElement('button');
  close.textContent = '×';
  close.setAttribute('aria-label', 'Dismiss');
  close.style.cssText =
    'position:absolute;top:6px;right:8px;background:none;border:0;color:#94a3b8;font-size:16px;line-height:1;cursor:pointer';
  close.addEventListener('click', () => el.remove());
  el.append(close);

  document.body.appendChild(el);
}

detectNewsletter();
void detectFrequentSite();
if (location.hostname === 'mail.google.com') {
  const observer = new MutationObserver(() => detectNewsletter());
  observer.observe(document.body, { subtree: true, childList: true });
}
