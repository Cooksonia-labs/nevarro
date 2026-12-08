import { popFireworks } from './confetti';
import { playPing } from './sound';

/**
 * The subscribe moment — a celebratory ping + a small fireworks burst when a
 * user adds a newsletter from discovery. Louder than the save tock: subscribing
 * is a bigger, rarer commitment than saving an issue.
 *
 * Each half is independently gated — the ping on the interface-sound pref +
 * window focus, the fireworks on motion (OS `prefers-reduced-motion` + the
 * in-app switch) — so a user who quiets one still gets the other, and a user who
 * quiets both gets a silent, still subscribe. Fire once per subscribe.
 *
 * @param origin optional screen point to launch the fireworks from (the clicked
 *   Subscribe button's centre); falls back to screen centre.
 */
export function triggerSubscribeDelight(origin?: { x: number; y: number }): void {
  playPing();
  void popFireworks(origin);
}
