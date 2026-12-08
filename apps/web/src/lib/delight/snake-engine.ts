/**
 * Pure logic for the hidden Snake.io mini-game (slither-style). No canvas,
 * DOM, React, or timers live here — `step()` advances the world one frame
 * given the player's input and a delta time, so the whole thing is
 * deterministic and unit-testable. Rendering + the rAF loop live in
 * `components/delight/SnakeGame.tsx`.
 *
 * `step()` mutates the passed state in place (and returns it) — the render
 * loop wants one long-lived object, not a new allocation each frame.
 */

export interface Point {
  x: number;
  y: number;
}

export interface Worm {
  id: string;
  isPlayer: boolean;
  /** Body points, head first, spaced ~a few world units apart. */
  segments: Point[];
  /** Current heading in radians. */
  angle: number;
  /** Target length in world units; trimmed to this each frame. */
  length: number;
  radius: number;
  score: number;
  alive: boolean;
  colorIndex: number;
  /** Bot-only wander heading, nudged each frame. */
  wanderAngle: number;
}

export interface Orb {
  x: number;
  y: number;
  r: number;
  value: number;
  colorIndex: number;
}

export interface PlayerInput {
  /** Desired heading (radians) from the pointer, or null to hold course. */
  targetAngle: number | null;
  boosting: boolean;
}

export interface GameState {
  size: number; // square arena side, world units
  worms: Worm[];
  orbs: Orb[];
  status: 'playing' | 'gameover';
  score: number;
  botCount: number;
  rng: () => number;
}

export interface CreateGameOptions {
  size?: number;
  botCount?: number;
  rng?: () => number;
}

const SPEED = 230; // world units / second
const BOOST_MULT = 1.85;
const MAX_TURN = 4.6; // radians / second
const BASE_LENGTH = 260;
const MIN_LENGTH = 180;
const GROWTH_PER_ORB = 22;
const BOOST_SHED_PER_SEC = 70; // length lost while boosting
const HEAD_R = 9;
const ORB_R = 7;
const SEGMENT_SPACING = 6;
const COLLISION_SKIP = 3; // sample every Nth body point for collisions
const MIN_ORBS = 90;
const BOT_VISION = 620;
const WALL_MARGIN = 160;
export const PALETTE_SIZE = 8;

function dist2(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

/** Shortest signed delta to rotate `from` toward `to`, in (-π, π]. */
function angleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function radiusForLength(length: number): number {
  return HEAD_R + Math.min(10, Math.sqrt(Math.max(0, length - BASE_LENGTH)) * 0.45);
}

function spawnWorm(
  state: GameState,
  opts: { id: string; isPlayer: boolean; colorIndex: number },
): Worm {
  const margin = WALL_MARGIN;
  const x = opts.isPlayer ? state.size / 2 : margin + state.rng() * (state.size - margin * 2);
  const y = opts.isPlayer ? state.size / 2 : margin + state.rng() * (state.size - margin * 2);
  const angle = state.rng() * Math.PI * 2;
  const segments: Point[] = [];
  for (let i = 0; i < BASE_LENGTH / SEGMENT_SPACING; i++) {
    segments.push({
      x: x - Math.cos(angle) * i * SEGMENT_SPACING,
      y: y - Math.sin(angle) * i * SEGMENT_SPACING,
    });
  }
  return {
    id: opts.id,
    isPlayer: opts.isPlayer,
    segments,
    angle,
    length: BASE_LENGTH,
    radius: HEAD_R,
    score: 0,
    alive: true,
    colorIndex: opts.colorIndex,
    wanderAngle: angle,
  };
}

function spawnOrb(state: GameState, at?: Point, colorIndex?: number): Orb {
  const margin = 40;
  return {
    x: at ? at.x : margin + state.rng() * (state.size - margin * 2),
    y: at ? at.y : margin + state.rng() * (state.size - margin * 2),
    r: ORB_R,
    value: 1,
    colorIndex: colorIndex ?? Math.floor(state.rng() * PALETTE_SIZE),
  };
}

export function createGame(options: CreateGameOptions = {}): GameState {
  const size = options.size ?? 2200;
  const botCount = options.botCount ?? 5;
  const rng = options.rng ?? Math.random;
  const state: GameState = {
    size,
    worms: [],
    orbs: [],
    status: 'playing',
    score: 0,
    botCount,
    rng,
  };

  state.worms.push(spawnWorm(state, { id: 'player', isPlayer: true, colorIndex: 0 }));
  for (let i = 0; i < botCount; i++) {
    state.worms.push(
      spawnWorm(state, {
        id: `bot-${i}`,
        isPlayer: false,
        colorIndex: 1 + (i % (PALETTE_SIZE - 1)),
      }),
    );
  }
  while (state.orbs.length < MIN_ORBS) state.orbs.push(spawnOrb(state));
  return state;
}

function nearestOrb(state: GameState, worm: Worm): Orb | null {
  const head = worm.segments[0]!;
  let best: Orb | null = null;
  let bestD = BOT_VISION * BOT_VISION;
  for (const orb of state.orbs) {
    const d = dist2(head.x, head.y, orb.x, orb.y);
    if (d < bestD) {
      bestD = d;
      best = orb;
    }
  }
  return best;
}

/** Decide a bot's desired heading: chase food, dodge walls, wander otherwise. */
function botTargetAngle(state: GameState, worm: Worm): number {
  const head = worm.segments[0]!;
  let target: number;

  const orb = nearestOrb(state, worm);
  if (orb) {
    target = Math.atan2(orb.y - head.y, orb.x - head.x);
  } else {
    worm.wanderAngle += (state.rng() - 0.5) * 0.6;
    target = worm.wanderAngle;
  }

  // Steer back toward center when close to a wall.
  const nearWall =
    head.x < WALL_MARGIN ||
    head.y < WALL_MARGIN ||
    head.x > state.size - WALL_MARGIN ||
    head.y > state.size - WALL_MARGIN;
  if (nearWall) {
    target = Math.atan2(state.size / 2 - head.y, state.size / 2 - head.x);
  }
  return target;
}

function advanceWorm(worm: Worm, targetAngle: number | null, boosting: boolean, dt: number): void {
  if (targetAngle !== null) {
    const delta = angleDelta(worm.angle, targetAngle);
    const maxStep = MAX_TURN * dt;
    worm.angle += Math.max(-maxStep, Math.min(maxStep, delta));
  }

  const canBoost = boosting && worm.length > MIN_LENGTH + 10;
  if (canBoost) worm.length = Math.max(MIN_LENGTH, worm.length - BOOST_SHED_PER_SEC * dt);

  const move = SPEED * (canBoost ? BOOST_MULT : 1) * dt;
  const head = worm.segments[0]!;
  const nx = head.x + Math.cos(worm.angle) * move;
  const ny = head.y + Math.sin(worm.angle) * move;
  worm.segments.unshift({ x: nx, y: ny });

  // Trim the tail so the body spans `length` world units.
  let acc = 0;
  let cut = worm.segments.length;
  for (let i = 1; i < worm.segments.length; i++) {
    const a = worm.segments[i - 1]!;
    const b = worm.segments[i]!;
    acc += Math.hypot(a.x - b.x, a.y - b.y);
    if (acc >= worm.length) {
      cut = i + 1;
      break;
    }
  }
  if (cut < worm.segments.length) worm.segments.length = cut;

  worm.radius = radiusForLength(worm.length);
}

function eatOrbs(state: GameState, worm: Worm): void {
  const head = worm.segments[0]!;
  const reach = worm.radius + ORB_R;
  for (let i = state.orbs.length - 1; i >= 0; i--) {
    const orb = state.orbs[i]!;
    if (dist2(head.x, head.y, orb.x, orb.y) <= reach * reach) {
      state.orbs.splice(i, 1);
      worm.length += GROWTH_PER_ORB * orb.value;
      worm.score += orb.value;
      if (worm.isPlayer) state.score += orb.value;
    }
  }
}

/** True if `worm`'s head is touching any other living worm's body. */
function headHitsAnyWorm(state: GameState, worm: Worm): boolean {
  const head = worm.segments[0]!;
  for (const other of state.worms) {
    if (other === worm || !other.alive) continue;
    const reach = worm.radius + other.radius;
    const reach2 = reach * reach;
    for (let i = 0; i < other.segments.length; i += COLLISION_SKIP) {
      const p = other.segments[i]!;
      if (dist2(head.x, head.y, p.x, p.y) <= reach2) return true;
    }
  }
  return false;
}

function hitsWall(state: GameState, worm: Worm): boolean {
  const head = worm.segments[0]!;
  return head.x < 0 || head.y < 0 || head.x > state.size || head.y > state.size;
}

function killWorm(state: GameState, worm: Worm): void {
  worm.alive = false;
  // Scatter a few orbs along the body so a kill is rewarding to clean up.
  for (let i = 0; i < worm.segments.length; i += 14) {
    state.orbs.push(spawnOrb(state, worm.segments[i], worm.colorIndex));
  }
}

export function step(state: GameState, input: PlayerInput, dt: number): GameState {
  if (state.status !== 'playing') return state;
  const clamped = Math.max(1 / 120, Math.min(1 / 30, dt));

  for (const worm of state.worms) {
    if (!worm.alive) continue;
    if (worm.isPlayer) {
      advanceWorm(worm, input.targetAngle, input.boosting, clamped);
    } else {
      advanceWorm(worm, botTargetAngle(state, worm), false, clamped);
    }
    eatOrbs(state, worm);
  }

  // Resolve deaths simultaneously (head-on collisions kill both worms).
  const dead = state.worms.filter(
    (w) => w.alive && (hitsWall(state, w) || headHitsAnyWorm(state, w)),
  );
  for (const worm of dead) {
    killWorm(state, worm);
    if (worm.isPlayer) state.status = 'gameover';
  }

  // Keep the arena lively: respawn bots and replenish food.
  state.worms = state.worms.filter((w) => w.alive || w.isPlayer);
  if (state.status === 'playing') {
    let botId = 0;
    while (state.worms.filter((w) => !w.isPlayer).length < state.botCount) {
      state.worms.push(
        spawnWorm(state, {
          id: `bot-r${state.score}-${botId++}`,
          isPlayer: false,
          colorIndex: 1 + Math.floor(state.rng() * (PALETTE_SIZE - 1)),
        }),
      );
    }
  }
  while (state.orbs.length < MIN_ORBS) state.orbs.push(spawnOrb(state));

  return state;
}
