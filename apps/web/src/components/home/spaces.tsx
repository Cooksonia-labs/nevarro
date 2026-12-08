import type { ComponentType } from 'react';
import { HomeIcons } from '@nevarro/ui';

/**
 * The reading Home is organised into "spaces" reached from the slim rail.
 * This is the single source of truth for the rail order, labels, tooltips and
 * glyphs — the rail renders it and the shell switches on `id`. Keep Home first
 * and Settings pinned to the foot of the rail (see `HomeRail`).
 */
export type SpaceId =
  | 'home'
  | 'intelligence'
  | 'assistant'
  | 'library'
  | 'stacks'
  | 'discover'
  | 'money'
  | 'settings';

type Glyph = ComponentType<{ size?: number | string; className?: string; strokeWidth?: number }>;

export interface SpaceDef {
  id: SpaceId;
  /** Rail aria-label + tooltip. */
  label: string;
  Icon: Glyph;
  /** One-line description of what the space is for (used by placeholders). */
  blurb: string;
}

/** Primary spaces — the top cluster of the rail. */
export const PRIMARY_SPACES: SpaceDef[] = [
  {
    id: 'home',
    label: 'Home',
    Icon: HomeIcons.BookOpen,
    blurb: 'Your reading home — the one pick to start with, what’s up next, and today at a glance.',
  },
  {
    id: 'intelligence',
    label: 'Intelligence',
    // `TrendingUp`, not `Sparkles` — the Assistant already owns Sparkles, and
    // two identical rail glyphs would be indistinguishable at 20px.
    Icon: HomeIcons.TrendingUp,
    blurb:
      'What today’s editions actually said — the news, the specifics, and what’s worth acting on, ranked by importance.',
  },
  {
    id: 'assistant',
    label: 'Assistant',
    Icon: HomeIcons.Sparkles,
    blurb: 'Ask across everything you read, get summaries, translate, and pull out to-dos.',
  },
  {
    id: 'library',
    label: 'Library',
    Icon: HomeIcons.LayoutGrid,
    blurb: 'Your second brain — saved reads, shelves, and your reading timeline.',
  },
  {
    id: 'stacks',
    label: 'Stacks',
    Icon: HomeIcons.Layers,
    blurb:
      'Collections you curate — build a stack, share it as a link, and explore what others made.',
  },
  {
    id: 'discover',
    label: 'Discover',
    Icon: HomeIcons.Compass,
    blurb: 'Find your next newsletter — picks for you, cheaper alternatives, and the marketplace.',
  },
  {
    id: 'money',
    label: 'Newsletters & spend',
    Icon: HomeIcons.CreditCard,
    blurb: 'What you pay, what each subscription is worth, and what’s worth pruning.',
  },
];

/** Settings sits alone at the foot of the rail. */
export const SETTINGS_SPACE: SpaceDef = {
  id: 'settings',
  label: 'Settings',
  Icon: HomeIcons.SlidersHorizontal,
  blurb: 'Connected sources, digest schedule, snooze rules, and account.',
};

export const ALL_SPACES: SpaceDef[] = [...PRIMARY_SPACES, SETTINGS_SPACE];

export function spaceById(id: SpaceId): SpaceDef {
  return ALL_SPACES.find((s) => s.id === id) ?? PRIMARY_SPACES[0]!;
}
