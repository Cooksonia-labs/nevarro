export type InboxDensity = 'comfortable' | 'cozy' | 'compact';

export const DENSITY_HEIGHT_PX: Record<InboxDensity, number> = {
  comfortable: 88,
  cozy: 64,
  compact: 40,
};

export const DENSITIES: ReadonlyArray<InboxDensity> = ['comfortable', 'cozy', 'compact'];
