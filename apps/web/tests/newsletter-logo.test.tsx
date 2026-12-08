import { describe, expect, it } from 'vitest';
import { fireEvent, render } from '@testing-library/react';

import { NewsletterLogo } from '../src/components/inbox/NewsletterLogo';
import { senderInitials } from '../src/lib/inbox/avatar';

/**
 * A newsletter always gets a logo: the site's real favicon served from our own
 * `/logo` proxy (which resolves each domain across several icon services
 * server-side, serves the sharpest mark, and 404s when none is usable), and a
 * deterministic branded monogram when there's no real icon (or no host). Never a
 * generic globe, and never a direct third-party request from the browser.
 */
describe('NewsletterLogo', () => {
  it('renders the real favicon via our /logo proxy, keyed on the host only', () => {
    const { container } = render(<NewsletterLogo domain="tldr.tech/ai" name="TLDR AI" />);
    const img = container.querySelector('img');
    expect(img?.getAttribute('src')).toBe('http://localhost:3000/logo?domain=tldr.tech&sz=128');
  });

  it('falls back to a branded initials chip (not a globe) when the favicon 404s', () => {
    const { container } = render(<NewsletterLogo domain="respwnz.beehiiv.com" name="Respwnz" />);
    // Simulate the icon service returning a miss (404 → img error).
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    const chip = container.querySelector('span[aria-hidden="true"]');
    expect(chip?.textContent).toBe(senderInitials('Respwnz'));
    // Deterministic tinted background — a real mark, never a blank/globe.
    expect((chip as HTMLElement).style.backgroundColor).not.toBe('');
  });

  it('renders the branded chip immediately when there is no host', () => {
    const { container } = render(<NewsletterLogo domain="" name="Orphan Letter" />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('span[aria-hidden="true"]')?.textContent).toBe(
      senderInitials('Orphan Letter'),
    );
  });
});
