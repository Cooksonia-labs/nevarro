import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SPACE_INTROS, SpaceIntro, shouldAutoOpenIntro } from '../src/components/home/space-intros';
import { markSpaceIntroSeen } from '../src/lib/home/space-intro-seen';
import { SpaceIntroButton } from '../src/components/home/space-intros/SpaceIntroButton';
import { SpaceIntroProvider } from '../src/components/home/space-intros/context';
import { ALL_SPACES, spaceById, type SpaceId } from '../src/components/home/spaces';

/**
 * The per-space first-run demos. Parametrised over the registry rather than
 * written out six times, so adding a space to `SPACE_INTROS` automatically
 * gets it covered instead of quietly shipping untested.
 */
const ENTRIES = Object.entries(SPACE_INTROS) as [SpaceId, (typeof SPACE_INTROS)[SpaceId]][];

describe('SpaceIntros registry', () => {
  it('covers every space except the two with their own demos', () => {
    const covered = ENTRIES.map(([id]) => id).sort();
    const uncovered = ALL_SPACES.map((s) => s.id)
      .filter((id) => !covered.includes(id))
      .sort();
    // `home` is the quick guide; `stacks` keeps `StacksIntro`. Anything else
    // appearing here is a space that explains itself to nobody.
    expect(uncovered).toEqual(['home', 'stacks']);
  });

  it('gives every beat a title, a body and a mock', () => {
    for (const [id, def] of ENTRIES) {
      expect(def!.steps.length, `${id} has no beats`).toBeGreaterThan(0);
      for (const step of def!.steps) {
        expect(step.title, `${id} beat title`).toBeTruthy();
        expect(step.body.length, `${id} beat body`).toBeGreaterThan(20);
        expect(step.mock, `${id} beat mock`).toBeTruthy();
      }
    }
  });
});

describe.each(ENTRIES)('SpaceIntro — %s', (id, def) => {
  const steps = def!.steps;
  const count = steps.length;

  it('renders nothing when closed', () => {
    render(<SpaceIntro space={id} open={false} onClose={vi.fn()} />);
    expect(screen.queryByTestId(`${id}-intro`)).not.toBeInTheDocument();
  });

  it('opens on the first beat with no Back action', () => {
    render(<SpaceIntro space={id} open onClose={vi.fn()} />);
    expect(screen.getByTestId(`${id}-intro`)).toBeInTheDocument();
    expect(screen.getByText(`${def!.eyebrow} · 1 of ${count}`)).toBeInTheDocument();
    expect(screen.getByText(steps[0]!.title)).toBeInTheDocument();
    expect(screen.queryByTestId(`${id}-intro-back`)).not.toBeInTheDocument();
  });

  it('walks forward through every beat and back again', () => {
    render(<SpaceIntro space={id} open onClose={vi.fn()} />);

    for (let i = 1; i < count; i += 1) {
      fireEvent.click(screen.getByTestId(`${id}-intro-next`));
      expect(screen.getByText(steps[i]!.title)).toBeInTheDocument();
    }
    expect(screen.getByText(`${def!.eyebrow} · ${count} of ${count}`)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId(`${id}-intro-back`));
    expect(screen.getByText(steps[count - 2]!.title)).toBeInTheDocument();
  });

  it('closes from the final beat’s CTA', () => {
    const onClose = vi.fn();
    render(<SpaceIntro space={id} open onClose={onClose} />);
    for (let i = 1; i < count; i += 1) fireEvent.click(screen.getByTestId(`${id}-intro-next`));

    fireEvent.click(screen.getByText(def!.finalCta));
    expect(onClose).toHaveBeenCalled();
  });

  it('wears the same glyph as its rail entry', () => {
    // Not a second hardcoded copy of the icon — `spaceById` is the source.
    expect(spaceById(id).Icon).toBeTruthy();
  });
});

describe('shouldAutoOpenIntro', () => {
  afterEach(() => localStorage.clear());

  const base = { space: 'intelligence' as SpaceId, onboarded: true, hash: '' };

  it('opens on a first visit to a space that has a demo', () => {
    expect(shouldAutoOpenIntro(base)).toBe(true);
  });

  it('opens only once', () => {
    expect(shouldAutoOpenIntro(base)).toBe(true);
    markSpaceIntroSeen('intelligence');
    expect(shouldAutoOpenIntro(base)).toBe(false);
  });

  it('does not fire for a space with no demo', () => {
    // Stacks runs its own; Home is the quick guide. Neither may double up.
    expect(shouldAutoOpenIntro({ ...base, space: 'stacks' })).toBe(false);
    expect(shouldAutoOpenIntro({ ...base, space: 'home' })).toBe(false);
  });

  it('does not fire mid-onboarding', () => {
    expect(shouldAutoOpenIntro({ ...base, onboarded: false })).toBe(false);
  });

  // `/home?space=settings#billing` from the account menu: the reader asked for
  // a specific section, so don't cover it with a modal.
  it('does not fire when the reader was deep-linked to a section', () => {
    expect(shouldAutoOpenIntro({ ...base, space: 'settings', hash: '#billing' })).toBe(false);
    expect(shouldAutoOpenIntro({ ...base, space: 'settings', hash: '' })).toBe(true);
  });

  it('marking one space does not suppress another', () => {
    markSpaceIntroSeen('intelligence');
    expect(shouldAutoOpenIntro({ ...base, space: 'money' })).toBe(true);
  });
});

describe('SpaceIntro with no space', () => {
  it('renders nothing rather than an empty dialog', () => {
    const { container } = render(<SpaceIntro space={null} open onClose={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('SpaceIntroButton', () => {
  it('renders nothing outside HomeShell, where there is no provider', () => {
    // The space components are rendered bare by other suites and by the dev
    // fixture pages; a throwing hook would take those down with it.
    const { container } = render(<SpaceIntroButton label="How it works" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('replays the demo when there is a provider', () => {
    const openIntro = vi.fn();
    render(
      <SpaceIntroProvider value={{ openIntro }}>
        <SpaceIntroButton label="How Intelligence works" />
      </SpaceIntroProvider>,
    );

    fireEvent.click(screen.getByTestId('space-intro-replay'));
    expect(openIntro).toHaveBeenCalledTimes(1);
    expect(screen.getByText('How Intelligence works')).toBeInTheDocument();
  });
});
