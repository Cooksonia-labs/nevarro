import { createServer, type Server } from 'node:http';
import type { Logger } from 'pino';

/**
 * A readiness endpoint for the worker, so a broken boot cannot be promoted.
 *
 * The worker had no healthcheck at all (`railway.worker.json` set none), which
 * is how a boot failure became a five-hour outage on 2026-10-09 rather than a
 * failed rollout. The mechanism is worth stating precisely, because
 * `restartPolicyType: ON_FAILURE` looks like it covers this and does the
 * opposite:
 *
 *   * With NO healthcheck, Railway has nothing to ask. It starts the container,
 *     the old deployment is torn down, and the new one is "live". `ON_FAILURE`
 *     with `restartPolicyMaxRetries: 10` then restarts the crashing process up
 *     to ten times. If any attempt survives long enough, the deployment reports
 *     SUCCESS — for a process that is not consuming a single queue. Retries make
 *     a broken deploy look *more* healthy, not less: they convert a hard crash
 *     into an intermittent one, and the last word is whichever attempt did not
 *     crash fastest.
 *   * With a healthcheck, Railway polls this endpoint BEFORE promoting the new
 *     deployment and keeps serving the previous one until it passes. A boot that
 *     throws never answers; a boot that starts but arms nothing answers 503. In
 *     both cases the deployment fails and the working one stays up.
 *
 * So the guarantee is not "the process started" — that is what `ON_FAILURE`
 * already (mis)measures. It is "the process reached the point where it is doing
 * its job", which is the only claim worth gating a promotion on.
 *
 * `ready` is flipped by the caller AFTER every consumer is armed, at the end of
 * `main()`. The server is started early and deliberately answers 503 until then:
 * a listening port that says "not yet" is distinguishable from a hung boot in
 * the logs, where a connection refused is not.
 */
export interface WorkerHealthServer {
  /** Mark the worker ready. Called once, after all consumers are armed. */
  markReady(armed: string[]): void;
  close(): Promise<void>;
}

export function startWorkerHealthServer(opts: {
  port: number;
  logger: Logger;
  /** Injected in tests; defaults to the real listener. */
  server?: Server;
}): WorkerHealthServer {
  let armedQueues: string[] | null = null;

  const server =
    opts.server ??
    createServer((req, res) => {
      // Any path answers, so a misconfigured `healthcheckPath` cannot silently
      // pass by hitting a 404 that some probes treat as "responded".
      const ready = armedQueues !== null;
      const body = JSON.stringify(
        ready
          ? { status: 'ready', armed: armedQueues }
          : { status: 'starting', armed: [], reason: 'consumers not armed yet' },
      );
      res.writeHead(ready ? 200 : 503, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      });
      res.end(body);
    });

  server.listen(opts.port, () => {
    opts.logger.info({ port: opts.port }, 'worker health server listening (503 until armed)');
  });
  // A port collision must not take the worker down — the queues matter more than
  // the probe. It will fail the healthcheck, which is the correct outcome: a
  // worker whose readiness cannot be established should not be promoted.
  server.on('error', (err) => {
    opts.logger.error({ err, port: opts.port }, 'worker health server failed to listen');
  });

  return {
    markReady(armed: string[]) {
      armedQueues = armed;
      opts.logger.info({ armed }, 'worker ready — health endpoint now returns 200');
    },
    close() {
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
