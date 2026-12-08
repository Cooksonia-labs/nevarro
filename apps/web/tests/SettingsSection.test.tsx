import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SettingsSection, SettingsRow } from '@nevarro/ui';

describe('SettingsSection', () => {
  it('wires aria-labelledby to the heading id when id is set', () => {
    render(
      <SettingsSection id="profile" title="Profile" description="Identity">
        <div />
      </SettingsSection>,
    );
    const section = screen.getByTestId('settings-section');
    expect(section).toHaveAttribute('aria-labelledby', 'profile-heading');
    expect(screen.getByRole('heading', { name: 'Profile' })).toHaveAttribute(
      'id',
      'profile-heading',
    );
    expect(screen.getByText('Identity')).toBeInTheDocument();
  });

  it('marks variant=danger with a data attribute (no red wall)', () => {
    render(
      <SettingsSection title="Danger Zone" variant="danger">
        <div />
      </SettingsSection>,
    );
    expect(screen.getByTestId('settings-section')).toHaveAttribute('data-variant', 'danger');
  });
});

describe('SettingsRow', () => {
  it('renders label, optional description, and the control children', () => {
    render(
      <SettingsRow label="Email" description="Used for sign-in.">
        <span data-testid="control">demo@nevarroapp.com</span>
      </SettingsRow>,
    );
    expect(screen.getByText('Email')).toBeInTheDocument();
    expect(screen.getByText('Used for sign-in.')).toBeInTheDocument();
    expect(screen.getByTestId('control')).toBeInTheDocument();
  });

  it('marks inert rows with a data attribute', () => {
    render(
      <SettingsRow label="Time zone" inert>
        <span>UTC</span>
      </SettingsRow>,
    );
    expect(screen.getByTestId('settings-row')).toHaveAttribute('data-inert', '');
  });
});
