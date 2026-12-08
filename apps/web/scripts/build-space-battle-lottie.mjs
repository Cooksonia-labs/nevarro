/**
 * Generates the pixel-art "space battle" Lottie used by the security-check
 * gate (apps/web/src/components/security/). Hand-authoring raw Lottie JSON is
 * miserable, so the scene is described here as ASCII sprites + a small set of
 * keyframe helpers and emitted to:
 *
 *   apps/web/src/assets/space-battle.lottie.json
 *
 * Run:  node apps/web/scripts/build-space-battle-lottie.mjs
 *
 * The component imports the JSON as a plain asset, so this file is a build-time
 * tool, not shipped code. To swap in a fancier animation, just replace the JSON
 * with any Lottie file that exposes "loop" and "victory" markers (see MARKERS).
 *
 * Timeline (30fps):
 *   frames   0–120  "loop"     — endless battle: hero fires, robots advance + die
 *   frames 120–195  "victory"  — robots gone, hero leaps + celebrates with sparks
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const FR = 30;
const W = 640;
const H = 360;
const LOOP_END = 120;
const OP = 195; // end of victory segment

// ---- palette (Lottie fills are linear RGBA, 0–1) -------------------------
const C = {
  space: [0.04, 0.05, 0.12, 1],
  star: [0.9, 0.93, 1.0, 1],
  armor: [0.23, 0.36, 0.96, 1], // brand blue
  armorLite: [0.55, 0.66, 1.0, 1],
  visor: [0.4, 0.95, 0.9, 1],
  blaster: [0.85, 0.87, 0.9, 1],
  laser: [0.13, 0.84, 0.55, 1], // brand green
  robot: [0.62, 0.64, 0.7, 1],
  robotDark: [0.3, 0.32, 0.4, 1],
  eye: [0.96, 0.3, 0.3, 1],
  fire: [1.0, 0.82, 0.25, 1],
  fireHot: [0.97, 0.46, 0.12, 1],
  spark: [1.0, 0.95, 0.6, 1],
};

// ---- sprites (equal-length rows; '.' = empty) ----------------------------
const HERO = [
  '...HHHH....',
  '..HHHHHH...',
  '..HVVVVH...',
  '..HVVVVH...',
  '...AAAA....',
  '..AAAAAA...',
  '.AAAAAAABBB',
  '.AAAAAAAB..',
  '..AAAAAA...',
  '...AA.AA...',
  '..AA..AA...',
  '.AAA..AAA..',
];
const HERO_MAP = { H: C.armorLite, V: C.visor, A: C.armor, B: C.blaster };

const ROBOT = [
  '.DDDDDD.',
  'DDDDDDDD',
  'DRBBBBRD',
  'DDBBBBDD',
  '.DDDDDD.',
  '.D.DD.D.',
  '.D....D.',
  'DD....DD',
];
const ROBOT_MAP = { D: C.robotDark, B: C.robot, R: C.eye };

const BOOM = [
  '....Y....',
  '...YOY...',
  '..YOOOY..',
  '.YOOOOOY.',
  'YOOOOOOOY',
  '.YOOOOOY.',
  '..YOOOY..',
  '...YOY...',
  '....Y....',
];
const BOOM_MAP = { Y: C.fire, O: C.fireHot };

// ---- low-level Lottie builders ------------------------------------------
const fill = (c) => ({ ty: 'fl', c: { a: 0, k: c }, o: { a: 0, k: 100 }, r: 1, bm: 0 });
const rect = (w, h, cx, cy) => ({
  ty: 'rc',
  d: 1,
  s: { a: 0, k: [w, h] },
  p: { a: 0, k: [cx, cy] },
  r: { a: 0, k: 0 },
});
const grTr = () => ({
  ty: 'tr',
  p: { a: 0, k: [0, 0] },
  a: { a: 0, k: [0, 0] },
  s: { a: 0, k: [100, 100] },
  r: { a: 0, k: 0 },
  o: { a: 0, k: 100 },
});
const pixel = (cx, cy, size, color) => ({
  ty: 'gr',
  it: [rect(size, size, cx, cy), fill(color), grTr()],
});

/** Turn an ASCII sprite into pixel groups centered on the layer anchor (0,0). */
function spriteShapes(rows, map, px) {
  const h = rows.length;
  const w = rows[0].length;
  for (const r of rows) if (r.length !== w) throw new Error(`ragged sprite row: "${r}"`);
  const out = [];
  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) {
      const ch = rows[row][col];
      if (ch === '.') continue;
      const color = map[ch];
      if (!color) throw new Error(`no palette entry for "${ch}"`);
      const cx = (col - w / 2 + 0.5) * px;
      const cy = (row - h / 2 + 0.5) * px;
      out.push(pixel(cx, cy, px, color));
    }
  }
  return out;
}

/** Animated multi-dim property from [{t, s:[...], h?}] keyframes. */
function anim(frames) {
  return {
    a: 1,
    k: frames.map((f, i) => {
      const k = { t: f.t, s: f.s };
      if (f.h) k.h = 1;
      if (i < frames.length - 1) {
        const d = f.s.length;
        k.i = { x: Array(d).fill(0.6), y: Array(d).fill(0.6) };
        k.o = { x: Array(d).fill(0.4), y: Array(d).fill(0.4) };
      }
      return k;
    }),
  };
}

const stat = (k) => ({ a: 0, k });

let IND = 0;
function layer({ nm, shapes, p, o, s, r }) {
  return {
    ddd: 0,
    ind: ++IND,
    ty: 4,
    nm,
    sr: 1,
    ks: {
      o: o ?? stat(100),
      r: r ?? stat(0),
      p: p ?? stat([W / 2, H / 2, 0]),
      a: stat([0, 0, 0]),
      s: s ?? stat([100, 100, 100]),
    },
    ao: 0,
    shapes,
    ip: 0,
    op: OP,
    st: 0,
    bm: 0,
  };
}

const spriteLayer = (nm, rows, map, px, ks) =>
  layer({ nm, shapes: spriteShapes(rows, map, px), ...ks });

// ---- scene ---------------------------------------------------------------
const layers = [];

// Victory sparks (front-most) — hidden until the win.
function sparkLayer(nm, x, y, appear) {
  const grids = BOOM;
  return spriteLayer(nm, grids, BOOM_MAP, 3, {
    p: stat([x, y, 0]),
    o: anim([
      { t: 0, s: [0], h: 1 },
      { t: appear, s: [0], h: 1 },
      { t: appear + 4, s: [100] },
      { t: appear + 18, s: [0] },
    ]),
    s: anim([
      { t: appear, s: [30, 30, 100] },
      { t: appear + 18, s: [150, 150, 100] },
    ]),
  });
}
layers.push(sparkLayer('spark-1', 120, 150, 132));
layers.push(sparkLayer('spark-2', 175, 130, 140));
layers.push(sparkLayer('spark-3', 95, 175, 148));

// Explosions — one per robot death, flashes at the death spot/time.
function boomLayer(nm, x, y, t) {
  return spriteLayer(nm, BOOM, BOOM_MAP, 4, {
    p: stat([x, y, 0]),
    o: anim([
      { t: 0, s: [0], h: 1 },
      { t, s: [0], h: 1 },
      { t: t + 2, s: [100] },
      { t: t + 10, s: [100] },
      { t: t + 13, s: [0] },
    ]),
    s: anim([
      { t, s: [40, 40, 100] },
      { t: t + 13, s: [135, 135, 100] },
    ]),
  });
}
layers.push(boomLayer('boom-a', 430, 150, 46));
layers.push(boomLayer('boom-b', 410, 215, 74));
layers.push(boomLayer('boom-c', 450, 110, 100));

// Laser bolts — staggered single shots; the loop turns them into a stream.
function laserLayer(nm, fireT, y) {
  const travel = 15;
  return layer({
    nm,
    shapes: [
      {
        ty: 'gr',
        it: [rect(16, 4, 0, 0), fill(C.laser), grTr()],
      },
    ],
    p: anim([
      { t: fireT, s: [185, y, 0] },
      { t: fireT + travel, s: [610, y, 0] },
    ]),
    o: anim([
      { t: 0, s: [0], h: 1 },
      { t: fireT, s: [100], h: 1 },
      { t: fireT + travel, s: [100], h: 1 },
      { t: fireT + travel + 1, s: [0], h: 1 },
    ]),
  });
}
layers.push(laserLayer('laser-1', 6, 188));
layers.push(laserLayer('laser-2', 40, 200));
layers.push(laserLayer('laser-3', 82, 176));

// Hero — bobs + fires through the loop, then leaps in victory.
layers.push(
  spriteLayer('hero', HERO, HERO_MAP, 5, {
    p: anim([
      { t: 0, s: [140, 200, 0] },
      { t: 30, s: [140, 196, 0] },
      { t: 60, s: [140, 200, 0] },
      { t: 90, s: [140, 196, 0] },
      { t: 120, s: [140, 200, 0] },
      { t: 132, s: [146, 172, 0] }, // victory leap
      { t: 150, s: [140, 200, 0] },
      { t: 168, s: [140, 188, 0] },
      { t: 195, s: [140, 200, 0] },
    ]),
  }),
);

// Robots — march in from the right, get destroyed (opacity 0), reset on loop.
function robotLayer(nm, y, deathT) {
  return spriteLayer(nm, ROBOT, ROBOT_MAP, 5, {
    p: anim([
      { t: 0, s: [665, y, 0] },
      { t: deathT, s: [y === 215 ? 410 : y === 110 ? 450 : 430, y, 0] },
    ]),
    o: anim([
      { t: 0, s: [100], h: 1 },
      { t: deathT, s: [100], h: 1 },
      { t: deathT + 2, s: [0], h: 1 },
    ]),
  });
}
layers.push(robotLayer('robot-a', 150, 46));
layers.push(robotLayer('robot-b', 215, 74));
layers.push(robotLayer('robot-c', 110, 100));

// Starfield — twinkling parallax dots (seeded so the asset is deterministic).
let seed = 1337;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 0xffffffff;
};
for (let i = 0; i < 30; i++) {
  const x = Math.round(rnd() * W);
  const y = Math.round(rnd() * H);
  const sz = rnd() < 0.25 ? 3 : 2;
  const phase = Math.round(rnd() * 120);
  layers.push(
    layer({
      nm: `star-${i}`,
      shapes: [{ ty: 'gr', it: [rect(sz, sz, 0, 0), fill(C.star), grTr()] }],
      p: stat([x, y, 0]),
      o: anim([
        { t: 0, s: [(phase % 60) + 25] },
        { t: 60, s: [90 - (phase % 50)] },
        { t: 120, s: [(phase % 60) + 25] },
        { t: 195, s: [(phase % 60) + 25] },
      ]),
    }),
  );
}

// Background — solid deep-space (rendered last = behind everything).
layers.push(
  layer({
    nm: 'bg',
    shapes: [{ ty: 'gr', it: [rect(W + 4, H + 4, 0, 0), fill(C.space), grTr()] }],
    p: stat([W / 2, H / 2, 0]),
  }),
);

const MARKERS = [
  { tm: 0, cm: 'loop', dr: LOOP_END },
  { tm: LOOP_END, cm: 'victory', dr: OP - LOOP_END },
];

const doc = {
  v: '5.7.4',
  fr: FR,
  ip: 0,
  op: OP,
  w: W,
  h: H,
  nm: 'space-battle',
  ddd: 0,
  assets: [],
  layers,
  markers: MARKERS,
};

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '../src/assets/space-battle.lottie.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(doc));
console.log(`wrote ${out} — ${layers.length} layers, ${OP} frames @ ${FR}fps`);
