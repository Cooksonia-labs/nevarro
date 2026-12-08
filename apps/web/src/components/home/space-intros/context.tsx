import { createContext, useContext } from 'react';

export interface SpaceIntroContextValue {
  /** Replay the demo for whichever space the reader is currently in. */
  openIntro: () => void;
}

const SpaceIntroContext = createContext<SpaceIntroContextValue | null>(null);

export const SpaceIntroProvider = SpaceIntroContext.Provider;

/**
 * The replay handle, or **null when there is no provider**.
 *
 * Deliberately nullable rather than throwing: the space components are rendered
 * on their own by unit tests and dev fixture pages, outside `HomeShell`. A hook
 * that threw would turn "this space has no replay button here" into a crash in
 * half the existing suite. `SpaceIntroButton` renders nothing on null.
 */
export function useSpaceIntro(): SpaceIntroContextValue | null {
  return useContext(SpaceIntroContext);
}
