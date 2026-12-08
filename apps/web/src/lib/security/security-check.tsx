import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useMotionEnabled } from '../delight/motion';

/**
 * Security-check gate state (the "Cloudflare check" loading screen).
 *
 *   idle      → nothing showing
 *   checking  → the verification is in flight; the space battle loops
 *   victory   → the check passed; play the short "hero wins" beat, then idle
 *
 * The provider owns all timing so the visual layer (SecurityCheckGate) stays
 * dumb. When motion is disabled (OS `prefers-reduced-motion` or the in-app
 * switch) we skip the artificial minimum + victory beat entirely: the gate
 * shows only while a check is genuinely in flight and vanishes the instant it
 * resolves, so reduced-motion users (and CI) never eat a synthetic delay.
 *
 * A passed check is remembered for the browser session (session cookie —
 * shared across tabs, gone when the browser closes), so hard reloads and new
 * tabs go straight to content instead of replaying the theatrics. The real
 * work the gate covers (the auth bootstrap) still runs and still blocks
 * rendering; only the show is skipped.
 */
export type SecurityCheckPhase = 'idle' | 'checking' | 'victory';

/** Keep the battle on screen at least this long so it never just flashes. */
const MIN_VISIBLE_MS = 1400;
/** How long the victory beat plays before the gate clears. */
const VICTORY_MS = 2500;

/** Session cookie marking a passed check. No Max-Age → dies with the browser
 *  session; unlike sessionStorage it is shared across tabs. */
const PASS_COOKIE = 'flimsi_security_pass';

export function hasSessionPass(): boolean {
  try {
    return document.cookie.split('; ').some((c) => c.startsWith(`${PASS_COOKIE}=`));
  } catch {
    return false;
  }
}

function markSessionPass(): void {
  try {
    document.cookie = `${PASS_COOKIE}=1; path=/; SameSite=Lax`;
  } catch {
    // Cookies unavailable (rare) — worst case the gate replays next load.
  }
}

/** Forget the cached pass (dev harness / tests). */
export function clearSessionPass(): void {
  try {
    document.cookie = `${PASS_COOKIE}=; path=/; Max-Age=0; SameSite=Lax`;
  } catch {
    // ignore
  }
}

interface BeginOptions {
  /** Show the gate even when a session pass is cached (dev harness). */
  force?: boolean;
}

interface CompleteOptions {
  /** Play the win beat (default). Pass false to dismiss quietly, e.g. on a
   *  failed/redirected check where celebrating would be wrong. */
  victory?: boolean;
}

interface SecurityCheckValue {
  phase: SecurityCheckPhase;
  /** Enter the checking state (idempotent while already active). No-ops when
   *  this session already passed a check, unless forced. */
  begin: (opts?: BeginOptions) => void;
  /** Resolve the check: play the victory beat (or dismiss) then go idle. */
  complete: (opts?: CompleteOptions) => void;
  /** Wrap async work: begin → await → complete. Returns the work's result. */
  run: <T>(
    work: Promise<T> | (() => Promise<T>),
    opts?: CompleteOptions & BeginOptions,
  ) => Promise<T>;
}

const SecurityCheckContext = createContext<SecurityCheckValue | null>(null);

export function SecurityCheckProvider({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<SecurityCheckPhase>('idle');
  const phaseRef = useRef<SecurityCheckPhase>('idle');
  const startRef = useRef(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const motion = useMotionEnabled();
  const motionRef = useRef(motion);
  motionRef.current = motion;

  const setBoth = useCallback((p: SecurityCheckPhase) => {
    phaseRef.current = p;
    setPhase(p);
  }, []);

  const clearTimers = useCallback(() => {
    for (const t of timers.current) clearTimeout(t);
    timers.current = [];
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  const begin = useCallback(
    (opts?: BeginOptions) => {
      if (phaseRef.current !== 'idle') return;
      // Already verified this session: skip the show entirely. The caller's
      // real work (auth bootstrap) proceeds regardless.
      if (!opts?.force && hasSessionPass()) return;
      clearTimers();
      startRef.current = Date.now();
      setBoth('checking');
    },
    [clearTimers, setBoth],
  );

  const complete = useCallback(
    (opts?: CompleteOptions) => {
      if (phaseRef.current === 'idle') return;
      clearTimers();

      const victory = opts?.victory ?? true;
      // A passed check counts for the whole browser session, whatever the
      // motion setting — reloads and new tabs skip the gate from here on.
      if (victory) markSessionPass();

      // Reduced motion: no theatrics — clear as soon as the work is done.
      if (!motionRef.current) {
        setBoth('idle');
        return;
      }
      const wait = Math.max(0, MIN_VISIBLE_MS - (Date.now() - startRef.current));

      if (!victory) {
        timers.current.push(setTimeout(() => setBoth('idle'), wait));
        return;
      }

      timers.current.push(
        setTimeout(() => {
          setBoth('victory');
          timers.current.push(setTimeout(() => setBoth('idle'), VICTORY_MS));
        }, wait),
      );
    },
    [clearTimers, setBoth],
  );

  const run = useCallback(
    async <T,>(work: Promise<T> | (() => Promise<T>), opts?: CompleteOptions & BeginOptions) => {
      begin(opts);
      try {
        return await (typeof work === 'function' ? work() : work);
      } finally {
        complete(opts);
      }
    },
    [begin, complete],
  );

  const value = useMemo<SecurityCheckValue>(
    () => ({ phase, begin, complete, run }),
    [phase, begin, complete, run],
  );

  return <SecurityCheckContext.Provider value={value}>{children}</SecurityCheckContext.Provider>;
}

export function useSecurityCheck(): SecurityCheckValue {
  const ctx = useContext(SecurityCheckContext);
  if (!ctx) throw new Error('useSecurityCheck must be used inside <SecurityCheckProvider>');
  return ctx;
}
