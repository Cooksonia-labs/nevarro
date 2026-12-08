import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureUtm, getStoredUtm } from '../src/lib/utm';

// jsdom updates window.location.search when history is replaced.
function setSearch(search: string) {
  window.history.replaceState({}, '', `/${search}`);
}

describe('utm', () => {
  beforeEach(() => {
    sessionStorage.clear();
    setSearch('');
  });
  afterEach(() => {
    sessionStorage.clear();
    setSearch('');
  });

  it('captures every known UTM param off the URL', () => {
    setSearch('?utm_source=newsletter&utm_medium=email&utm_campaign=launch&utm_content=hero');
    captureUtm();
    expect(getStoredUtm()).toEqual({
      utm_source: 'newsletter',
      utm_medium: 'email',
      utm_campaign: 'launch',
      utm_content: 'hero',
    });
  });

  it('ignores unknown params and omits ones that were never seen', () => {
    setSearch('?utm_source=twitter&ref=spam');
    captureUtm();
    expect(getStoredUtm()).toEqual({ utm_source: 'twitter' });
  });

  it('returns an empty object when nothing was captured', () => {
    expect(getStoredUtm()).toEqual({});
  });

  it('does not clobber stored params when a later page has no query string', () => {
    setSearch('?utm_source=podcast');
    captureUtm();
    setSearch(''); // user navigated deeper; the query string is gone
    captureUtm(); // no new params — must preserve the original attribution
    expect(getStoredUtm()).toEqual({ utm_source: 'podcast' });
  });
});
