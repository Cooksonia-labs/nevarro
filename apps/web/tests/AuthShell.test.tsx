import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { AuthShell } from '../src/components/public/AuthShell';

describe('AuthShell', () => {
  it('renders the feature demo alongside the form children', () => {
    render(
      <MemoryRouter>
        <AuthShell title="Log in to Nevarro" subtitle="Welcome back.">
          <input data-testid="email" type="email" />
        </AuthShell>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('auth-brand-panel')).toBeInTheDocument();
    expect(screen.getByTestId('auth-feature-demo')).toBeInTheDocument();
    expect(screen.getByTestId('auth-demo-eyebrow')).toBeInTheDocument();
    expect(screen.getByTestId('email')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Log in to Nevarro' }),
    ).toBeInTheDocument();
  });

  it('keeps the legal tagline in the panel foot', () => {
    render(
      <MemoryRouter>
        <AuthShell title="t">
          <div />
        </AuthShell>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('auth-panel-tagline')).toHaveTextContent('© 2026 Nevarro');
  });
});
