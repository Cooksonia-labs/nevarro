import { describe, expect, it, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ReaderChrome } from '../src/components/issue/ReaderChrome';

function setScrollY(y: number) {
  Object.defineProperty(window, 'scrollY', { configurable: true, value: y, writable: true });
  window.dispatchEvent(new Event('scroll'));
}

function flushRAF() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

describe('ReaderChrome', () => {
  beforeEach(() => {
    setScrollY(0);
  });

  it('starts visible', () => {
    render(
      <MemoryRouter>
        <ReaderChrome senderLabel="Stratechery" />
      </MemoryRouter>,
    );
    const el = screen.getByTestId('reader-chrome');
    expect(el.getAttribute('data-visible')).toBe('true');
  });

  it('hides on scroll-down past the top threshold', async () => {
    render(
      <MemoryRouter>
        <ReaderChrome senderLabel="Stratechery" />
      </MemoryRouter>,
    );

    await act(async () => {
      setScrollY(300);
      await flushRAF();
    });

    const el = screen.getByTestId('reader-chrome');
    expect(el.getAttribute('data-visible')).toBe('false');
  });

  it('returns on scroll-up after being hidden', async () => {
    render(
      <MemoryRouter>
        <ReaderChrome senderLabel="Stratechery" />
      </MemoryRouter>,
    );

    await act(async () => {
      setScrollY(300);
      await flushRAF();
      setScrollY(220);
      await flushRAF();
    });

    const el = screen.getByTestId('reader-chrome');
    expect(el.getAttribute('data-visible')).toBe('true');
  });

  it('reveals when the mouse approaches the top edge', async () => {
    render(
      <MemoryRouter>
        <ReaderChrome senderLabel="Stratechery" />
      </MemoryRouter>,
    );

    await act(async () => {
      setScrollY(400);
      await flushRAF();
    });
    expect(screen.getByTestId('reader-chrome').getAttribute('data-visible')).toBe('false');

    await act(async () => {
      window.dispatchEvent(new MouseEvent('mousemove', { clientY: 8, bubbles: true }));
    });

    expect(screen.getByTestId('reader-chrome').getAttribute('data-visible')).toBe('true');
  });
});
