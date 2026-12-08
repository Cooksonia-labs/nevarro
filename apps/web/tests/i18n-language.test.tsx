import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { LanguageProvider, useCopy, type LocalizedCopy } from '../src/lib/i18n/language';

function Probe({ copy }: { copy: LocalizedCopy<string> }) {
  return <span data-testid="out">{useCopy(copy)}</span>;
}

function renderWithLang(lang: string, ui: React.ReactNode) {
  // A stored choice makes the active language deterministic and skips the /geo
  // network refinement (which only runs when no choice is stored).
  localStorage.setItem('nevarro:lang', lang);
  return render(<LanguageProvider>{ui}</LanguageProvider>);
}

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe('useCopy', () => {
  it('returns the active language when the dictionary has it', () => {
    renderWithLang('ja', <Probe copy={{ en: 'Hello', ja: 'こんにちは' }} />);
    expect(screen.getByTestId('out')).toHaveTextContent('こんにちは');
  });

  it('falls back to English when the active language is untranslated', () => {
    // Active language is Japanese, but this dictionary only has en + fr.
    renderWithLang('ja', <Probe copy={{ en: 'Hello', fr: 'Bonjour' }} />);
    expect(screen.getByTestId('out')).toHaveTextContent('Hello');
  });
});

describe('LanguageToggle', () => {
  it('offers every supported language and persists the choice', async () => {
    const { LanguageToggle } = await import('../src/components/public/LanguageToggle');
    renderWithLang('en', <LanguageToggle />);
    const select = screen.getByRole('combobox', { name: 'Language' }) as HTMLSelectElement;

    for (const name of [
      'English',
      'Français',
      'Español',
      'Deutsch',
      'Português',
      'Italiano',
      'Nederlands',
      'Polski',
      'Čeština',
      'Ελληνικά',
      'Svenska',
      'Türkçe',
      'Русский',
      'Українська',
      'Tiếng Việt',
      'Bahasa Indonesia',
      'ไทย',
      '中文',
      '日本語',
      '한국어',
    ]) {
      expect(screen.getByRole('option', { name })).toBeInTheDocument();
    }

    fireEvent.change(select, { target: { value: 'ko' } });
    expect(select.value).toBe('ko');
    expect(localStorage.getItem('nevarro:lang')).toBe('ko');
  });
});
