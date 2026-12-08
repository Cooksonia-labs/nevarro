/**
 * The worker's readiness gate.
 *
 * Written from the symptom: on 2026-10-09 a worker whose boot threw was
 * restarted by `restartPolicyType: ON_FAILURE` until Railway reported the
 * deployment SUCCESS, while not a single queue was being consumed. Outbound
 * mail — including password resets — stopped for five hours and the deployment
 * looked fine. There was no healthcheck, so Railway had nothing to ask.
 *
 * Retries make that WORSE rather than better: they turn a hard crash into an
 * intermittent one, and the deployment's verdict becomes whichever attempt
 * happened not to crash. The only claim worth gating a promotion on is "the
 * process reached the point where it is doing its job", which is what
 * `markReady` means and what these pin.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { startWorkerHealthServer } from '../src/workers/health-server.js';

const logger = {
  info: () => {},
  error: () => {},
} as any;

const started: { close(): Promise<void> }[] = [];
afterEach(async () => {
  for (const s of started.splice(0)) await s.close();
});

/** Boot a health server on an ephemeral port and return its base URL. */
async function boot(): Promise<{
  url: string;
  health: ReturnType<typeof startWorkerHealthServer>;
}> {
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, () => r()));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((r) => probe.close(() => r()));

  const health = startWorkerHealthServer({ port, logger });
  started.push(health);
  // Wait for listen to settle.
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`http://127.0.0.1:${port}/ready`);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 20));
    }
  }
  return { url: `http://127.0.0.1:${port}`, health };
}

describe('worker readiness gate', () => {
  it('answers 503 before the consumers are armed', async () => {
    const { url } = await boot();
    const res = await fetch(`${url}/ready`);
    // This is the case that matters. A boot that starts the process but never
    // finishes arming must NOT be promoted — and before this endpoint existed
    // it was, because "the container is running" was the only signal.
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.status).toBe('starting');
    expect(body.armed).toEqual([]);
  });

  it('answers 200 only after markReady, and names what armed', async () => {
    const { url, health } = await boot();
    expect((await fetch(`${url}/ready`)).status).toBe(503);

    health.markReady(['email.send', 'email.ingest', 'digest.send', 'issue.hydrate']);

    const res = await fetch(`${url}/ready`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('ready');
    // Named rather than a bare boolean: "ready" with an empty list would be the
    // same lie the old deploy told.
    expect(body.armed).toContain('email.send');
  });

  it('answers on any path, so a mistyped healthcheckPath cannot pass by accident', async () => {
    const { url, health } = await boot();
    health.markReady(['email.send']);
    for (const path of ['/ready', '/healthz', '/']) {
      const res = await fetch(`${url}${path}`);
      expect(res.status, `${path} should answer`).toBe(200);
    }
  });

  it('never goes back to 503 once ready', async () => {
    const { url, health } = await boot();
    health.markReady(['email.send']);
    expect((await fetch(`${url}/ready`)).status).toBe(200);
    expect((await fetch(`${url}/ready`)).status).toBe(200);
  });
});
