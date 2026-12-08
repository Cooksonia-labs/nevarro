import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { useOnlineStatus } from '../src/lib/use-online-status';

function Probe() {
  const online = useOnlineStatus();
  return <div data-testid="status">{online ? 'on' : 'off'}</div>;
}

describe('useOnlineStatus', () => {
  let originalOnLine: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalOnLine = Object.getOwnPropertyDescriptor(navigator, 'onLine');
  });

  afterEach(() => {
    if (originalOnLine) Object.defineProperty(navigator, 'onLine', originalOnLine);
    vi.restoreAllMocks();
  });

  it('reflects navigator.onLine on first render', () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    render(<Probe />);
    expect(screen.getByTestId('status')).toHaveTextContent('off');
  });

  it('updates synchronously when the browser fires online / offline', () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
    render(<Probe />);
    expect(screen.getByTestId('status')).toHaveTextContent('on');
    act(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
      window.dispatchEvent(new Event('offline'));
    });
    expect(screen.getByTestId('status')).toHaveTextContent('off');
    act(() => {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: true });
      window.dispatchEvent(new Event('online'));
    });
    expect(screen.getByTestId('status')).toHaveTextContent('on');
  });
});
