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

export interface TTSTrack {
  issueId: string;
  title: string;
  text: string;
}

interface TTSContextValue {
  current: TTSTrack | null;
  playing: boolean;
  durationSeconds: number;
  elapsedSeconds: number;
  start: (track: TTSTrack) => void;
  toggle: () => void;
  stop: () => void;
  isSupported: boolean;
}

const TTSContext = createContext<TTSContextValue | null>(null);

const WPM = 240;

function chunk(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n{2,}/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

export function TTSProvider({ children }: { children: ReactNode }) {
  const isSupported =
    typeof window !== 'undefined' && typeof window.speechSynthesis !== 'undefined';
  const [current, setCurrent] = useState<TTSTrack | null>(null);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const chunksRef = useRef<string[]>([]);
  const idxRef = useRef(0);
  const elapsedAtChunkStart = useRef(0);
  const tickRef = useRef<number | null>(null);

  const duration = current ? Math.max(1, Math.round((wordCount(current.text) / WPM) * 60)) : 0;

  const stop = useCallback(() => {
    if (isSupported) window.speechSynthesis.cancel();
    setPlaying(false);
    setCurrent(null);
    setElapsed(0);
    chunksRef.current = [];
    idxRef.current = 0;
    elapsedAtChunkStart.current = 0;
  }, [isSupported]);

  const speakFromIndex = useCallback(
    (i: number) => {
      if (!isSupported) return;
      const chunks = chunksRef.current;
      if (i >= chunks.length) {
        setPlaying(false);
        setElapsed(duration);
        return;
      }
      idxRef.current = i;
      elapsedAtChunkStart.current = chunks
        .slice(0, i)
        .reduce((s, c) => s + (wordCount(c) / WPM) * 60, 0);
      const utter = new SpeechSynthesisUtterance(chunks[i]);
      utter.rate = 1;
      utter.onend = () => speakFromIndex(i + 1);
      utter.onerror = () => setPlaying(false);
      window.speechSynthesis.speak(utter);
    },
    [isSupported, duration],
  );

  const start = useCallback(
    (track: TTSTrack) => {
      if (!isSupported) return;
      window.speechSynthesis.cancel();
      chunksRef.current = chunk(track.text);
      idxRef.current = 0;
      elapsedAtChunkStart.current = 0;
      setCurrent(track);
      setPlaying(true);
      setElapsed(0);
      speakFromIndex(0);
    },
    [isSupported, speakFromIndex],
  );

  const toggle = useCallback(() => {
    if (!isSupported || !current) return;
    if (playing) {
      window.speechSynthesis.pause();
      setPlaying(false);
    } else {
      window.speechSynthesis.resume();
      setPlaying(true);
    }
  }, [isSupported, current, playing]);

  useEffect(() => {
    if (!playing) {
      if (tickRef.current) window.clearInterval(tickRef.current);
      tickRef.current = null;
      return;
    }
    const startedAt = performance.now();
    const baseElapsed = elapsedAtChunkStart.current;
    tickRef.current = window.setInterval(() => {
      const dt = (performance.now() - startedAt) / 1000;
      setElapsed(Math.min(duration, baseElapsed + dt));
    }, 250);
    return () => {
      if (tickRef.current) window.clearInterval(tickRef.current);
      tickRef.current = null;
    };
  }, [playing, duration]);

  useEffect(() => () => stop(), [stop]);

  const value = useMemo<TTSContextValue>(
    () => ({
      current,
      playing,
      durationSeconds: duration,
      elapsedSeconds: elapsed,
      start,
      toggle,
      stop,
      isSupported,
    }),
    [current, playing, duration, elapsed, start, toggle, stop, isSupported],
  );

  return <TTSContext.Provider value={value}>{children}</TTSContext.Provider>;
}

export function useTTS(): TTSContextValue {
  const ctx = useContext(TTSContext);
  if (!ctx) throw new Error('useTTS must be used inside TTSProvider');
  return ctx;
}

export function htmlToReadableText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<\/?(p|div|li|h\d|br)[^>]*>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
