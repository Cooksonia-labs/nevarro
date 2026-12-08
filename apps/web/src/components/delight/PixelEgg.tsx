import { useEffect } from 'react';

import { popPixelBurst } from '../../lib/delight/confetti';
import { clearPixelFavicon, setPixelFavicon } from '../../lib/delight/pixel-favicon';
import { isPixelEggOn, setPixelEgg, usePixelEgg } from '../../lib/delight/pixel-egg';
import { playPixelBlip, playPixelDown } from '../../lib/delight/sound';
import { useTypedWord } from '../../lib/delight/use-typed-word';
import { PixelModeToast } from './PixelModeToast';

/**
 * Easter egg: type `pixel` anywhere outside a text field and the app de-rezzes —
 * every newsletter mark and the Nevarro mark itself crunch down into chunky
 * pixel art, the favicon goes blocky, and a faint scanline wash settles over the
 * page. Type it again — or press Escape — to turn it back off.
 *
 * `pixle` fires it too. It's a common enough spelling of the word that gating
 * the joke on getting it "right" would just make the egg harder to find.
 *
 * This component owns the *moment* of the toggle (the burst, the chiptune, the
 * banner) and the app-wide state that isn't a React tree (the `data-pixel-mode`
 * attribute driving the scanlines, and the favicon). The marks themselves
 * subscribe to the store directly.
 */
export function PixelEgg() {
  const on = usePixelEgg();

  function fireToggle() {
    const turningOn = !isPixelEggOn();
    setPixelEgg(turningOn, { animate: true });
    // Both of these ride a keydown, so they always follow a real user gesture
    // and autoplay policy is satisfied.
    if (turningOn) {
      void popPixelBurst();
      playPixelBlip();
    } else {
      playPixelDown();
    }
  }

  useTypedWord('pixel', fireToggle);
  useTypedWord('pixle', fireToggle);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      // Only swallow nothing — other Escape handlers (inbox selection, dialogs)
      // still run; we just add "and turn the egg off" when it's on.
      if (e.key === 'Escape' && isPixelEggOn()) {
        setPixelEgg(false);
        playPixelDown();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // Driven off the flag rather than off the toggle handler, so *every* exit path
  // — the word, Escape, a programmatic reset in a test — puts the page and the
  // tab icon back.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.toggleAttribute('data-pixel-mode', on);
    if (on) setPixelFavicon();
    else clearPixelFavicon();

    return () => {
      document.documentElement.removeAttribute('data-pixel-mode');
      clearPixelFavicon();
    };
  }, [on]);

  return <PixelModeToast />;
}
