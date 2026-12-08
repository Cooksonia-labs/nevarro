import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from '@nevarro/ui';
import { createGame, step, type GameState, type Worm } from '../../lib/delight/snake-engine';
import { useTypedWord } from '../../lib/delight/use-typed-word';

/**
 * Hidden Snake.io mini-game — type "snake" anywhere to play. A slither-style
 * worm you steer with the mouse against AI bots; eat orbs to grow, hold to
 * boost, don't run your head into anyone. The game logic is the pure engine in
 * `lib/delight/snake-engine.ts`; this component is the canvas + loop + chrome.
 */
export function SnakeGame() {
  const [open, setOpen] = useState(false);
  useTypedWord('snake', () => setOpen(true));
  if (!open) return null;
  return createPortal(<SnakeOverlay onExit={() => setOpen(false)} />, document.body);
}

interface Colors {
  palette: string[];
  bg: string;
  wall: string;
}

function resolveColors(): Colors {
  let accent = '#6366f1';
  if (typeof document !== 'undefined') {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    if (v) accent = v;
  }
  return {
    palette: [accent, '#34d399', '#f472b6', '#fbbf24', '#22d3ee', '#a78bfa', '#fb7185', '#4ade80'],
    bg: '#0b1020',
    wall: 'rgba(255,255,255,0.14)',
  };
}

function drawWorm(ctx: CanvasRenderingContext2D, worm: Worm, color: string): void {
  if (worm.segments.length === 0) return;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.lineWidth = worm.radius * 2;
  ctx.beginPath();
  worm.segments.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.stroke();

  const head = worm.segments[0]!;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(head.x, head.y, worm.radius, 0, Math.PI * 2);
  ctx.fill();
  if (worm.isPlayer) {
    ctx.fillStyle = '#fff';
    const ex = Math.cos(worm.angle + 0.5) * worm.radius * 0.5;
    const ey = Math.sin(worm.angle + 0.5) * worm.radius * 0.5;
    const fx = Math.cos(worm.angle - 0.5) * worm.radius * 0.5;
    const fy = Math.sin(worm.angle - 0.5) * worm.radius * 0.5;
    ctx.beginPath();
    ctx.arc(head.x + ex, head.y + ey, worm.radius * 0.28, 0, Math.PI * 2);
    ctx.arc(head.x + fx, head.y + fy, worm.radius * 0.28, 0, Math.PI * 2);
    ctx.fill();
  }
}

function draw(
  ctx: CanvasRenderingContext2D,
  game: GameState,
  colors: Colors,
  w: number,
  h: number,
): void {
  const player = game.worms.find((wm) => wm.isPlayer);
  const head = player?.segments[0] ?? { x: game.size / 2, y: game.size / 2 };

  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(w / 2 - head.x, h / 2 - head.y);

  ctx.strokeStyle = colors.wall;
  ctx.lineWidth = 4;
  ctx.strokeRect(0, 0, game.size, game.size);

  for (const orb of game.orbs) {
    ctx.fillStyle = colors.palette[orb.colorIndex % colors.palette.length]!;
    ctx.beginPath();
    ctx.arc(orb.x, orb.y, orb.r, 0, Math.PI * 2);
    ctx.fill();
  }

  for (const worm of game.worms) {
    if (!worm.alive) continue;
    drawWorm(ctx, worm, colors.palette[worm.colorIndex % colors.palette.length]!);
  }

  ctx.restore();
}

function SnakeOverlay({ onExit }: { onExit: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pointerRef = useRef({ x: 1, y: 0 });
  const boostRef = useRef(false);
  const [score, setScore] = useState(0);
  const [over, setOver] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onExit();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onExit]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined; // jsdom / unsupported — overlay still renders

    const colors = resolveColors();
    const game = createGame({});
    setOver(false);
    setScore(0);

    let dpr = 1;
    function resize() {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas!.width = Math.floor(window.innerWidth * dpr);
      canvas!.height = Math.floor(window.innerHeight * dpr);
    }
    resize();
    window.addEventListener('resize', resize);

    let raf = 0;
    let last = performance.now();
    let running = true;

    function frame(now: number) {
      if (!running) return;
      const dt = (now - last) / 1000;
      last = now;
      ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);

      const targetAngle = Math.atan2(pointerRef.current.y, pointerRef.current.x);
      step(game, { targetAngle, boosting: boostRef.current }, dt);
      draw(ctx!, game, colors, window.innerWidth, window.innerHeight);
      setScore(game.score);

      if (game.status === 'gameover') {
        setOver(true);
        running = false;
        return;
      }
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, [round]);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    pointerRef.current = {
      x: e.clientX - window.innerWidth / 2,
      y: e.clientY - window.innerHeight / 2,
    };
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Snake mini-game"
      data-testid="snake-game"
      className="fixed inset-0 z-[70] select-none"
      style={{ background: '#0b1020', touchAction: 'none' }}
      onPointerMove={onPointerMove}
      onPointerDown={() => (boostRef.current = true)}
      onPointerUp={() => (boostRef.current = false)}
      onPointerLeave={() => (boostRef.current = false)}
    >
      <canvas ref={canvasRef} aria-label="Snake arena" className="block h-full w-full" />

      <div className="pointer-events-none absolute left-4 top-4 font-mono text-sm text-white/90">
        Score <span className="font-bold">{score}</span>
      </div>

      <button
        type="button"
        aria-label="Quit game"
        onClick={onExit}
        className="absolute right-4 top-4 rounded-md bg-neutral-50/10 p-2 text-white/80 hover:bg-neutral-50/20 hover:text-white"
      >
        <X size={16} />
      </button>

      <div className="pointer-events-none absolute inset-x-0 bottom-5 text-center font-mono text-xs text-white/50">
        move with your mouse &middot; hold to boost &middot; Esc to quit
      </div>

      {over && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/50">
          <div className="w-full max-w-xs rounded-xl border border-white/15 bg-[#11162a] p-6 text-center shadow-xl">
            <p className="font-mono text-xs text-white/50">game over</p>
            <p className="mt-1 text-3xl font-bold text-white">{score}</p>
            <p className="text-xs text-white/50">orbs eaten</p>
            <div className="mt-5 flex justify-center gap-2">
              <button
                type="button"
                onClick={() => setRound((r) => r + 1)}
                className="rounded-md px-4 py-2 text-sm font-semibold text-[color:var(--n-50)]"
                style={{ background: 'var(--accent)' }}
              >
                Play again
              </button>
              <button
                type="button"
                onClick={onExit}
                className="rounded-md bg-neutral-50/10 px-4 py-2 text-sm font-semibold text-white/80 hover:bg-neutral-50/20"
              >
                Quit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
