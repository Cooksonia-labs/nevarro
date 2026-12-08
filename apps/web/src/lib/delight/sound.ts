import { getDelightPrefs } from './prefs';

/**
 * A single soft "tock" for send / save (Task 4.13, step 4).
 *
 * Synthesised with the Web Audio API rather than shipping an audio asset:
 * it's one short programmatic blip, so a recorded file would be more
 * weight and one more thing to load for no real gain. Swap in a real
 * asset later by replacing the body of {@link playTock} — callers don't
 * change.
 *
 * Guards, in order:
 *   1. opt-in only — silent unless the user turned interface sound on;
 *   2. focus-gated — silent while the window is unfocused, so a
 *      background tab finishing a sync never tocks at you.
 *
 * The AudioContext is created lazily on the first real call (which always
 * follows a user gesture — a save or send — so autoplay policies are happy).
 */
type AudioContextCtor = typeof AudioContext;

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor: AudioContextCtor | undefined =
    window.AudioContext ??
    (window as Window & { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioContext) audioContext = new Ctor();
  return audioContext;
}

export function playTock(): void {
  if (!getDelightPrefs().sound) return;
  if (typeof document !== 'undefined' && !document.hasFocus()) return;

  const audio = getAudioContext();
  if (!audio) return;
  if (audio.state === 'suspended') void audio.resume();

  const now = audio.currentTime;
  const osc = audio.createOscillator();
  const gain = audio.createGain();

  // Quick downward blip — a wooden "tock", not a beep.
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(420, now);
  osc.frequency.exponentialRampToValueAtTime(180, now + 0.06);

  // Fast attack, short decay; peak kept low so it never startles.
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.09, now + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);

  osc.connect(gain).connect(audio.destination);
  osc.start(now);
  osc.stop(now + 0.14);
}

/**
 * A brighter, celebratory "ping" for subscribing to a newsletter — a quick
 * upward chime rather than the save tock's downward blip. Same guards as
 * {@link playTock}: opt-in interface sound + window focus only.
 */
export function playPing(): void {
  if (!getDelightPrefs().sound) return;
  if (typeof document !== 'undefined' && !document.hasFocus()) return;

  const audio = getAudioContext();
  if (!audio) return;
  if (audio.state === 'suspended') void audio.resume();

  const now = audio.currentTime;
  const osc = audio.createOscillator();
  const gain = audio.createGain();

  // Upward two-step chime — E5 → ~B5 — so it reads as celebratory, not a save.
  osc.type = 'sine';
  osc.frequency.setValueAtTime(660, now);
  osc.frequency.exponentialRampToValueAtTime(990, now + 0.12);

  // Gentle swell + longer tail than the tock; peak kept low so it never startles.
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.08, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

  osc.connect(gain).connect(audio.destination);
  osc.start(now);
  osc.stop(now + 0.3);
}

/**
 * The chiptune power-up for the `pixel` easter egg turning on — a four-note
 * arpeggio (C5 E5 G5 C6) on a square wave. Same guards as {@link playTock}:
 * opt-in interface sound + window focus only.
 *
 * Two things make this read as 8-bit rather than as a chime: a `square` wave
 * (the timbre a 1-bit sound chip could actually produce), and *stepped* notes —
 * each pitch is set flat with `setValueAtTime` instead of ramped between, since
 * a glide is exactly the thing period hardware couldn't do.
 */
export function playPixelBlip(): void {
  if (!getDelightPrefs().sound) return;
  if (typeof document !== 'undefined' && !document.hasFocus()) return;

  const audio = getAudioContext();
  if (!audio) return;
  if (audio.state === 'suspended') void audio.resume();

  const now = audio.currentTime;
  // C5 E5 G5 C6 — a major arpeggio, so it lands as "unlocked something".
  const notes = [523.25, 659.25, 783.99, 1046.5];

  notes.forEach((freq, i) => {
    const at = now + i * 0.055;
    const osc = audio.createOscillator();
    const gain = audio.createGain();

    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, at);

    // A square wave carries far more energy than the tock's triangle at the
    // same nominal gain, so the peak here is deliberately about half of it.
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.04, at + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);

    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + 0.06);
  });
}

/**
 * The counterpart for the egg turning off — two descending square notes
 * (G5 → C5), quieter than the way in. Leaving is not the celebration.
 */
export function playPixelDown(): void {
  if (!getDelightPrefs().sound) return;
  if (typeof document !== 'undefined' && !document.hasFocus()) return;

  const audio = getAudioContext();
  if (!audio) return;
  if (audio.state === 'suspended') void audio.resume();

  const now = audio.currentTime;
  [783.99, 523.25].forEach((freq, i) => {
    const at = now + i * 0.09;
    const osc = audio.createOscillator();
    const gain = audio.createGain();

    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, at);

    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.03, at + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);

    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + 0.08);
  });
}
