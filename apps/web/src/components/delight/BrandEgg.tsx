import { useBrandEgg } from '../../lib/delight/use-brand-egg';

/**
 * Mounts the hidden brand-gallery shortcut globally: type "nevarro" then
 * Ctrl+Shift+? to open `/dev/components`. Renders nothing.
 *
 * Uses a full navigation (not the router) because the global delight mounts
 * live outside the RouterProvider in main.tsx.
 *
 * Development-only, because its destination is: `/dev/components` is a
 * dev-gated route, so firing this in production would land the reader on a 404.
 * An egg that breaks the page is not an egg. The shortcut stays registered in
 * dev, so the four-eggs contract is unchanged where the gallery exists.
 */
export function BrandEgg() {
  useBrandEgg(() => {
    if (!import.meta.env.DEV) return;
    window.location.assign('/dev/components');
  });
  return null;
}
