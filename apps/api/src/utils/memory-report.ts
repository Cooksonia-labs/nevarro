/**
 * Periodic heap reporting.
 *
 * A leak is only visible against a trend line, and until now neither the API nor
 * the worker emitted one — a process degrading over days looked identical to a
 * process that was fine, right up until the container OOMed. One log line a
 * minute is enough to tell those apart after the fact.
 *
 * Reading the output: a sawtooth is healthy, GC reclaiming on each cycle. A
 * monotonic climb across sawteeth is a leak. `rss` above `heapTotal` by a wide
 * margin points outside the JS heap — Buffers, or a native module.
 */

export interface MemoryReporterLogger {
  info(obj: Record<string, unknown>, msg: string): void;
}

/**
 * Start reporting, returning a stop function. `intervalMs` of 0 (the default
 * when the env var is unset) disables it entirely and returns a no-op, so dev
 * and the test suite stay quiet.
 *
 * The timer is `unref`'d: heap telemetry must never be the reason a process
 * refuses to exit.
 */
export function startMemoryReporter(logger: MemoryReporterLogger, intervalMs: number): () => void {
  if (intervalMs <= 0) return () => {};

  const mb = (bytes: number): number => Math.round(bytes / 1024 / 1024);

  const timer = setInterval(() => {
    const { heapUsed, heapTotal, rss, external } = process.memoryUsage();
    logger.info(
      {
        heapUsedMB: mb(heapUsed),
        heapTotalMB: mb(heapTotal),
        rssMB: mb(rss),
        externalMB: mb(external),
      },
      'memory_snapshot',
    );
  }, intervalMs);
  timer.unref();

  return () => clearInterval(timer);
}
