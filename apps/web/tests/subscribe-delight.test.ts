import { beforeEach, describe, expect, it, vi } from 'vitest';

const { playPing, popFireworks } = vi.hoisted(() => ({
  playPing: vi.fn(),
  popFireworks: vi.fn(),
}));

vi.mock('../src/lib/delight/sound', () => ({ playPing }));
vi.mock('../src/lib/delight/confetti', () => ({ popFireworks }));

import { triggerSubscribeDelight } from '../src/lib/delight/subscribe-delight';

describe('triggerSubscribeDelight', () => {
  beforeEach(() => {
    playPing.mockClear();
    popFireworks.mockClear();
  });

  it('plays the ping and launches the fireworks', () => {
    triggerSubscribeDelight();
    expect(playPing).toHaveBeenCalledTimes(1);
    expect(popFireworks).toHaveBeenCalledTimes(1);
  });

  it('passes the origin point through to the fireworks', () => {
    const origin = { x: 120, y: 240 };
    triggerSubscribeDelight(origin);
    expect(popFireworks).toHaveBeenCalledWith(origin);
  });
});
