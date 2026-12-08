import { describe, expect, it } from 'vitest';
import { GMAIL_SCOPE, buildGmailAuthUrl, parseGmailMessage } from '../src/services/gmail-client.js';

describe('buildGmailAuthUrl', () => {
  it('requests read-only Gmail scope, offline access, and the state', () => {
    const url = new URL(
      buildGmailAuthUrl({
        clientId: 'cid',
        redirectUri: 'https://api.nevarroapp.com/auth/gmail/callback',
        state: 'st8',
      }),
    );
    expect(url.searchParams.get('scope')).toBe(GMAIL_SCOPE);
    expect(GMAIL_SCOPE).toContain('gmail.readonly');
    expect(url.searchParams.get('state')).toBe('st8');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('client_id')).toBe('cid');
  });
});

describe('parseGmailMessage', () => {
  it('lowercases header names into a map', () => {
    const msg = parseGmailMessage({
      payload: {
        headers: [
          { name: 'From', value: 'Ben <ben@stratechery.com>' },
          { name: 'List-Unsubscribe', value: '<https://x/u>' },
        ],
      },
    });
    expect(msg.headers.from).toBe('Ben <ben@stratechery.com>');
    expect(msg.headers['list-unsubscribe']).toBe('<https://x/u>');
  });

  it('handles a missing payload', () => {
    expect(parseGmailMessage({}).headers).toEqual({});
  });
});
