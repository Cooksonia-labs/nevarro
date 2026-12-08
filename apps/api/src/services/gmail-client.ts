/**
 * Gmail API client for the one-shot import. Read-only scope; we never modify or
 * delete the user's mail. The auth-URL builder and the message parser are pure
 * (unit-tested); the live list/get calls take an injectable fetch.
 */
import type { GmailMessage } from './gmail-import.js';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me/messages';

export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

/** Build the Google consent URL for the read-only Gmail import. */
export function buildGmailAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', GMAIL_SCOPE);
  url.searchParams.set('state', params.state);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  return url.toString();
}

interface GmailApiMessage {
  payload?: { headers?: { name: string; value: string }[] };
}

/** Convert a Gmail `messages.get` payload into our header-map message (pure). */
export function parseGmailMessage(raw: GmailApiMessage): GmailMessage {
  const headers: Record<string, string> = {};
  for (const h of raw.payload?.headers ?? []) {
    if (h?.name) headers[h.name.toLowerCase()] = h.value ?? '';
  }
  return { headers };
}

const METADATA_HEADERS = ['From', 'List-Unsubscribe', 'List-Id', 'List-Post', 'Precedence'];

/** List recent messages and fetch the headers we need to detect newsletters. */
export async function listNewsletterMessages(
  accessToken: string,
  opts: { fetchImpl?: typeof fetch; maxResults?: number } = {},
): Promise<GmailMessage[]> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const auth = { authorization: `Bearer ${accessToken}` };
  const max = opts.maxResults ?? 200;

  const listUrl = `${GMAIL_API}?maxResults=${max}&q=${encodeURIComponent('newer_than:180d')}`;
  const listRes = await fetchImpl(listUrl, { headers: auth });
  if (!listRes.ok) throw new Error(`gmail list failed: ${listRes.status}`);
  const listData = (await listRes.json()) as { messages?: { id: string }[] };
  const ids = (listData.messages ?? []).map((m) => m.id);

  const metaQuery = METADATA_HEADERS.map((h) => `metadataHeaders=${encodeURIComponent(h)}`).join(
    '&',
  );
  const messages: GmailMessage[] = [];
  for (const id of ids) {
    const res = await fetchImpl(`${GMAIL_API}/${id}?format=metadata&${metaQuery}`, {
      headers: auth,
    });
    if (!res.ok) continue; // skip individual failures; import is best-effort
    messages.push(parseGmailMessage((await res.json()) as GmailApiMessage));
  }
  return messages;
}
