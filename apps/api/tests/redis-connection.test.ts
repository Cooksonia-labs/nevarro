import { describe, expect, it } from 'vitest';
import { redisConnectionOptions } from '../src/workers/redis-connection.js';

/**
 * A naive host/port parse silently dropped TLS on `rediss://` URLs and left
 * ioredis on its IPv4-only default, which cannot reach Railway's AAAA-only
 * private network.
 */
describe('redisConnectionOptions', () => {
  it('keeps a plain redis:// connection plaintext', () => {
    const opts = redisConnectionOptions('redis://localhost:6379') as Record<string, unknown>;
    expect(opts.host).toBe('localhost');
    expect(opts.port).toBe(6379);
    expect(opts.tls).toBeUndefined();
  });

  it('enables TLS for rediss://', () => {
    const opts = redisConnectionOptions('rediss://user:pw@redis.example.com:6380') as Record<
      string,
      unknown
    >;
    expect(opts.tls).toEqual({ servername: 'redis.example.com' });
    expect(opts.username).toBe('user');
    expect(opts.password).toBe('pw');
    expect(opts.port).toBe(6380);
  });

  // Railway private networking is IPv6-only; the ioredis default is IPv4.
  it('lets the resolver pick an address family', () => {
    const opts = redisConnectionOptions('redis://redis.railway.internal:6379') as Record<
      string,
      unknown
    >;
    expect(opts.family).toBe(0);
  });
});
