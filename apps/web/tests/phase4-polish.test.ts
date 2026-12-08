import { describe, expect, it } from 'vitest';
import { isSyntheticSenderDomain, publicSenderDomain } from '../src/lib/cost/synthetic-sender';
import { greetingNameFor } from '../src/components/home/HomeShell';

describe('synthetic sender domains stay out of the UI', () => {
  it('recognises the hosts the API mints for itself', () => {
    // Seen in production: the Subscriptions list showed "welcome.flimsi.local"
    // as the domain of "The Nevarro Team".
    for (const host of [
      'welcome.flimsi.local',
      'web-clips.flimsi.local',
      'import.flimsi.local',
      'shared.flimsi.local',
      'discovered.flimsi.local',
      'flimsi.local',
      'WELCOME.FLIMSI.LOCAL',
    ]) {
      expect(isSyntheticSenderDomain(host), host).toBe(true);
    }
  });

  it('leaves real publisher domains alone', () => {
    for (const host of ['platformer.news', 'stratechery.com', 'notflimsi.localhost.com']) {
      expect(isSyntheticSenderDomain(host), host).toBe(false);
      expect(publicSenderDomain(host), host).toBe(host);
    }
  });

  it('returns null rather than a host nobody should see', () => {
    expect(publicSenderDomain('welcome.flimsi.local')).toBeNull();
    expect(publicSenderDomain(null)).toBeNull();
    expect(publicSenderDomain('')).toBeNull();
  });
});

describe('greeting name', () => {
  const u = (email: string, username: string | null = null) => ({ username, email });

  it('does not greet you by a mangled address', () => {
    // The production case — a plus-addressed signup greeted as "Admin+nv0901".
    expect(greetingNameFor(u('admin+nv0901@nevarroapp.com'))).toBe('Admin');
    expect(greetingNameFor(u('jane.doe@gmail.com'))).toBe('Jane');
    expect(greetingNameFor(u('JANE@gmail.com'))).toBe('Jane');
    // `j_smith` gives "j" as the first segment — a single letter is an initial,
    // not a name, so this correctly declines rather than greeting someone "J".
    expect(greetingNameFor(u('j_smith+news@x.co'))).toBeNull();
  });

  it('prefers a real username when there is one', () => {
    expect(greetingNameFor(u('anything@x.co', 'Jane'))).toBe('Jane');
  });

  it('returns null when the address yields nothing name-like', () => {
    // Better no name than a wrong one.
    expect(greetingNameFor(u('a1b2c3@x.co'))).toBeNull();
    expect(greetingNameFor(u('j@x.co'))).toBeNull();
    expect(greetingNameFor(u('123@x.co'))).toBeNull();
  });
});
