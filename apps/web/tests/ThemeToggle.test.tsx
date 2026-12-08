import { describe, expect, it, beforeEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeToggle } from '../src/components/ThemeToggle';

function mockMatchMedia(matches: boolean) {
  window.matchMedia = vi.fn().mockReturnValue({
    matches,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
  });
}

describe('ThemeToggle', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');
    mockMatchMedia(false); // OS prefers light by default
  });

  it('cycles System → Light → Dark → System and updates the dark class', async () => {
    const user = userEvent.setup();
    render(<ThemeToggle />);
    const button = screen.getByRole('button');

    // default is system; OS is light → no dark class
    expect(button).toHaveTextContent('System');
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    await user.click(button); // → light
    expect(button).toHaveTextContent('Light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);

    await user.click(button); // → dark
    expect(button).toHaveTextContent('Dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    await user.click(button); // → back to system (OS light)
    expect(button).toHaveTextContent('System');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });

  it('persists explicit choices and clears the key for system', async () => {
    const user = userEvent.setup();
    render(<ThemeToggle />);
    const button = screen.getByRole('button');

    await user.click(button); // light
    expect(localStorage.getItem('nevarro:theme')).toBe('light');
    await user.click(button); // dark
    expect(localStorage.getItem('nevarro:theme')).toBe('dark');
    await user.click(button); // system → key removed
    expect(localStorage.getItem('nevarro:theme')).toBe(null);
  });

  it('system mode follows the OS prefers-color-scheme (tracks the computer)', () => {
    mockMatchMedia(true); // OS prefers dark
    render(<ThemeToggle />); // default system
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(screen.getByRole('button')).toHaveTextContent('System');
  });

  it('an explicit light choice overrides system dark', () => {
    localStorage.setItem('nevarro:theme', 'light');
    mockMatchMedia(true); // OS prefers dark
    render(<ThemeToggle />);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(screen.getByRole('button')).toHaveTextContent('Light');
  });
});
