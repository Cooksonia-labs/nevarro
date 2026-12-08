import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '@nevarro/api-client';
import { ApiProvider, AuthProvider, createQueryClient } from '@nevarro/hooks';
import { LanguageProvider } from '../src/lib/i18n/language';
import { SignupPage } from '../src/pages/Signup';

// `PAYWALL` is a module constant; a getter over hoisted state lets one file
// cover both the open-source default (off) and the dormant paid path (on).
const paywall = vi.hoisted(() => ({ on: false }));
vi.mock('../src/lib/paywall', () => ({
  get PAYWALL() {
    return paywall.on;
  },
  SOURCE_REPO_URL: 'https://github.com/Cooksonia-labs/nevarro',
}));

function renderSignup(path: string) {
  const queryClient = createQueryClient();
  const registerBodies: Array<Record<string, unknown>> = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/auth/me')) {
      return new Response(null, { status: 401 });
    }
    if (url.endsWith('/auth/register')) {
      registerBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response(
        JSON.stringify({ user: { id: 'u1', email: 'x@example.com', onboardingStep: 0 } }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 200 });
  });
  const client = createApiClient({ baseUrl: 'http://test', fetch: fetchMock as typeof fetch });
  const view = render(
    <LanguageProvider>
      <QueryClientProvider client={queryClient}>
        <ApiProvider client={client}>
          <AuthProvider>
            <MemoryRouter initialEntries={[path]}>
              <SignupPage />
            </MemoryRouter>
          </AuthProvider>
        </ApiProvider>
      </QueryClientProvider>
    </LanguageProvider>,
  );
  return { ...view, registerBodies };
}

afterEach(() => {
  window.localStorage.clear();
});

describe('SignupPage quiz-result banner', () => {
  it('shows the personalised banner when arriving from the quiz with valid figures', () => {
    renderSignup('/signup?from=quiz&spend=60&cpr=6.25');

    expect(screen.getByText(/based on your quiz/i)).toBeInTheDocument();
    expect(screen.getByText('$60')).toBeInTheDocument();
    expect(screen.getByText('$6.25')).toBeInTheDocument();
    expect(screen.getByText(/see your exact numbers/i)).toBeInTheDocument();
  });

  it('rounds spend to whole dollars and pads cost-per-read to two places', () => {
    renderSignup('/signup?from=quiz&spend=60.7&cpr=6.2');

    expect(screen.getByText('$61')).toBeInTheDocument();
    expect(screen.getByText('$6.20')).toBeInTheDocument();
  });

  it('does not show the banner without from=quiz, even with numbers present', () => {
    renderSignup('/signup?spend=60&cpr=6.25');
    expect(screen.queryByText(/based on your quiz/i)).not.toBeInTheDocument();
  });

  it('does not show the banner when a figure is missing, non-numeric, or not positive', () => {
    for (const path of [
      '/signup?from=quiz',
      '/signup?from=quiz&spend=abc&cpr=6.25',
      '/signup?from=quiz&spend=60&cpr=0',
      '/signup?from=quiz&spend=-5&cpr=6.25',
    ]) {
      const { unmount } = renderSignup(path);
      expect(screen.queryByText(/based on your quiz/i)).not.toBeInTheDocument();
      unmount();
    }
  });
});

describe('SignupPage locale persistence', () => {
  async function submitSignup(registerBodies: Array<Record<string, unknown>>) {
    fireEvent.change(screen.getByLabelText(/e-?mail|courriel/i), {
      target: { value: 'new@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/^password$|^mot de passe$/i), {
      target: { value: 'Abcdefghijk1' },
    });
    fireEvent.change(screen.getByLabelText(/confirm/i), {
      target: { value: 'Abcdefghijk1' },
    });
    fireEvent.submit(screen.getByRole('button', { name: /create|créer/i }));
    await waitFor(() => expect(registerBodies).toHaveLength(1));
  }

  it('sends the default language (en) with the register call', async () => {
    const { registerBodies } = renderSignup('/signup');
    await submitSignup(registerBodies);
    expect(registerBodies[0]?.locale).toBe('en');
  });

  it('sends fr when the visitor chose French on the marketing site', async () => {
    window.localStorage.setItem('nevarro:lang', 'fr');
    const { registerBodies } = renderSignup('/signup');
    await submitSignup(registerBodies);
    expect(registerBodies[0]?.locale).toBe('fr');
  });
});

describe('SignupPage password strength meter', () => {
  it('is hidden until the user types, then reflects the strength', () => {
    renderSignup('/signup');
    expect(screen.queryByText(/password strength/i)).not.toBeInTheDocument();

    const passwordInput = screen.getByLabelText('Password');
    fireEvent.change(passwordInput, { target: { value: 'weak' } });
    expect(screen.getByText('Weak')).toBeInTheDocument();

    fireEvent.change(passwordInput, { target: { value: 'abcdefg1' } });
    expect(screen.getByText('Fair')).toBeInTheDocument();

    fireEvent.change(passwordInput, { target: { value: 'Abcdefghijk1' } });
    expect(screen.getByText('Strong')).toBeInTheDocument();
  });

  // Without a paywall (the open-source default) an old `?plan=pro` link must not
  // tell a new reader they are signing up for a paid plan that does not exist.
  describe('plan intent without a paywall', () => {
    beforeEach(() => {
      window.sessionStorage.clear();
      paywall.on = false;
    });

    it('shows no plan banner and stashes nothing for ?plan=pro', () => {
      renderSignup('/signup?plan=pro');
      expect(screen.queryByText(/You're signing up for/i)).toBeNull();
      expect(screen.queryByText(/\$19\/month/)).toBeNull();
      expect(window.sessionStorage.getItem('nevarro:pending-plan')).toBeNull();
    });
  });

  // The plan hand-off from the pricing cards, with `PAYWALL` switched on. The
  // intent is carried, not acted on — auto-checkout after signup would be a
  // guaranteed 503 with no billing provider.
  describe('plan intent from the pricing cards', () => {
    beforeEach(() => {
      window.sessionStorage.clear();
      paywall.on = true;
    });
    afterEach(() => {
      paywall.on = false;
    });

    it('names the plan and its price when arriving from a Pro card', () => {
      renderSignup('/signup?plan=pro');
      expect(screen.getByText(/You're signing up for/i)).toBeInTheDocument();
      expect(screen.getByText(/\$19\/month/)).toBeInTheDocument();
      expect(screen.getByText(/\$16\/month billed yearly/)).toBeInTheDocument();
    });

    it('shows no plan banner on a plain signup', () => {
      renderSignup('/signup');
      expect(screen.queryByText(/You're signing up for/i)).toBeNull();
    });

    it('stashes the intent so Settings can offer to finish', () => {
      renderSignup('/signup?plan=pro');
      expect(window.sessionStorage.getItem('nevarro:pending-plan')).toBe('pro');
    });

    it('ignores an unknown plan param', () => {
      renderSignup('/signup?plan=enterprise');
      expect(screen.queryByText(/You're signing up for/i)).toBeNull();
      expect(window.sessionStorage.getItem('nevarro:pending-plan')).toBeNull();
    });
  });
});
