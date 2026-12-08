import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useSearchParams } from 'react-router-dom';

const authState = { isAuthenticated: false, isLoading: false };

vi.mock('@nevarro/hooks', () => ({
  useAuth: () => authState,
}));

vi.mock('../src/lib/security/security-check', () => ({
  useSecurityCheck: () => ({ begin: vi.fn(), complete: vi.fn() }),
}));

const { ProtectedRoute } = await import('../src/components/ProtectedRoute');

/** Surfaces whatever `?next=` the redirect produced. `MemoryRouter` never
 *  touches `window.location`, so this has to read the router's own params. */
function LoginProbe() {
  const [params] = useSearchParams();
  return <div data-testid="login" data-next={params.get('next') ?? ''} />;
}

const tree = () => (
  <MemoryRouter initialEntries={['/settings']}>
    <Routes>
      <Route
        path="/settings"
        element={
          <ProtectedRoute>
            <div data-testid="protected" />
          </ProtectedRoute>
        }
      />
      <Route path="/login" element={<LoginProbe />} />
    </Routes>
  </MemoryRouter>
);

describe('ProtectedRoute', () => {
  it('renders children when authenticated', () => {
    authState.isAuthenticated = true;
    authState.isLoading = false;
    render(tree());
    expect(screen.getByTestId('protected')).toBeInTheDocument();
  });

  it('renders nothing while the session is still being verified', () => {
    authState.isAuthenticated = false;
    authState.isLoading = true;
    const { container } = render(tree());
    expect(container).toBeEmptyDOMElement();
  });

  // Arriving cold at a protected URL — a digest link, the extension's save
  // toast, a shared reader link opened hours later. The destination has to
  // survive the login or the click is wasted.
  it('carries the destination when arriving without a session', () => {
    authState.isAuthenticated = false;
    authState.isLoading = false;
    render(tree());
    expect(screen.getByTestId('login')).toHaveAttribute('data-next', '/settings');
  });

  // The regression this test exists for. Signing out from a protected page
  // appended `?next=` pointing back at it, so the next sign-in bounced the
  // reader into the page they had just chosen to leave. The E2E suite caught it
  // by asserting an exact `/login` URL; this pins it closer to the code.
  //
  // `tree()` returns a fresh element of the *same* type each call, so React
  // reconciles rather than remounts — the router, and with it the
  // `wasAuthenticated` ref, survive. Two details this depends on: passing the
  // same element object twice makes React bail out of the re-render entirely
  // (the auth flip is never observed), and mounting a structurally different
  // tree resets the ref and makes the test pass for the wrong reason.
  it('does not carry a destination after a deliberate sign-out', () => {
    authState.isAuthenticated = true;
    authState.isLoading = false;
    const { rerender } = render(tree());
    expect(screen.getByTestId('protected')).toBeInTheDocument();

    authState.isAuthenticated = false;
    rerender(tree());

    expect(screen.queryByTestId('protected')).not.toBeInTheDocument();
    expect(screen.getByTestId('login')).toHaveAttribute('data-next', '');
  });
});
