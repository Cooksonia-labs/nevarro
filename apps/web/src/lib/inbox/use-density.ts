import { useEffect, useState } from 'react';
import { DENSITIES, type InboxDensity } from './density';

const KEY = 'nevarro:inbox:density';

function load(): InboxDensity {
  if (typeof window === 'undefined') return 'comfortable';
  const stored = window.localStorage.getItem(KEY);
  return stored && (DENSITIES as ReadonlyArray<string>).includes(stored)
    ? (stored as InboxDensity)
    : 'comfortable';
}

export function useInboxDensity(): {
  density: InboxDensity;
  setDensity: (d: InboxDensity) => void;
} {
  const [density, setDensity] = useState<InboxDensity>(() => load());
  useEffect(() => {
    window.localStorage.setItem(KEY, density);
  }, [density]);
  return { density, setDensity };
}
