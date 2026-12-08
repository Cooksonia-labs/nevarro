import { describe, expect, it } from 'vitest';
import { createGame, step, type Worm } from '../src/lib/delight/snake-engine';

describe('snake-engine', () => {
  it('creates a player, the requested bots, and orbs', () => {
    const g = createGame({ botCount: 5 });
    expect(g.worms.filter((w) => w.isPlayer)).toHaveLength(1);
    expect(g.worms.filter((w) => !w.isPlayer)).toHaveLength(5);
    expect(g.orbs.length).toBeGreaterThan(0);
    expect(g.status).toBe('playing');
  });

  it('grows and scores when the head reaches an orb', () => {
    const g = createGame({ botCount: 0 });
    const player = g.worms[0]!;
    const len0 = player.length;
    const head = player.segments[0]!;
    g.orbs = [{ x: head.x, y: head.y, r: 7, value: 1, colorIndex: 0 }];

    step(g, { targetAngle: player.angle, boosting: false }, 0.016);

    expect(player.score).toBe(1);
    expect(g.score).toBe(1);
    expect(player.length).toBeGreaterThan(len0);
  });

  it('ends the game when the player runs into a wall', () => {
    const g = createGame({ botCount: 0 });
    const player = g.worms[0]!;
    player.segments = [
      { x: g.size - 1, y: g.size / 2 },
      { x: g.size - 7, y: g.size / 2 },
    ];
    player.angle = 0; // straight into the right wall

    step(g, { targetAngle: 0, boosting: false }, 0.05);

    expect(g.status).toBe('gameover');
  });

  it('ends the game when the player head hits another worm', () => {
    const g = createGame({ botCount: 0 });
    const player = g.worms[0]!;
    const head = player.segments[0]!;
    // A dense cluster of body points sitting on the player's current head, so
    // the sampled collision check lands on it after one step.
    const enemy: Worm = {
      id: 'enemy',
      isPlayer: false,
      segments: Array.from({ length: 12 }, () => ({ x: head.x, y: head.y })),
      angle: 0,
      length: 260,
      radius: 9,
      score: 0,
      alive: true,
      colorIndex: 1,
      wanderAngle: 0,
    };
    g.worms.push(enemy);

    step(g, { targetAngle: player.angle, boosting: false }, 0.016);

    expect(g.status).toBe('gameover');
  });

  it('sheds length while boosting (and stays alive)', () => {
    // step() refills orbs to MIN_ORBS every frame, so clearing g.orbs isn't
    // enough — with the default Math.random rng a refilled orb occasionally
    // spawns on the head and gets eaten (+22), pushing length back over 600.
    // Pin the rng so all orbs spawn in a corner, far from the centered player,
    // isolating the boost-shed behavior this test asserts.
    const g = createGame({ botCount: 0, rng: () => 0 });
    const player = g.worms[0]!;
    player.length = 600;
    g.orbs = [];

    for (let i = 0; i < 10; i++) {
      step(g, { targetAngle: player.angle, boosting: true }, 0.05);
    }

    expect(player.length).toBeLessThan(600);
    expect(g.status).toBe('playing');
  });

  it('moves bots over time', () => {
    const g = createGame({ botCount: 3 });
    const bot = g.worms.find((w) => !w.isPlayer)!;
    const x0 = bot.segments[0]!.x;
    const y0 = bot.segments[0]!.y;

    for (let i = 0; i < 5; i++) {
      step(g, { targetAngle: 0, boosting: false }, 0.05);
    }

    const moved = g.worms.some(
      (w) =>
        !w.isPlayer &&
        (Math.abs(w.segments[0]!.x - x0) > 0.1 || Math.abs(w.segments[0]!.y - y0) > 0.1),
    );
    expect(moved).toBe(true);
  });
});
