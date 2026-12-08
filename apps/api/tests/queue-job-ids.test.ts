import { describe, expect, it } from 'vitest';

/**
 * Custom BullMQ job ids must be acceptable to BullMQ.
 *
 * This exists because two producers shipped ids that BullMQ refuses outright,
 * and nothing caught it: every test that touches these paths injects a queue
 * double (`enqueueIngestion` in `BuildServerOptions`, a fake insights queue),
 * so the real validator never ran in CI. The failure only appears with a live
 * Redis, and only as a rejected promise — which for the insights producer was
 * `void`ed, so it surfaced as nothing at all.
 *
 * The rule, from `bullmq/dist/cjs/classes/job.js`:
 *
 *     if (opts.jobId.includes(':') && opts.jobId.split(':').length !== 3)
 *       throw new Error('Custom Id cannot contain :');
 *
 * BullMQ reserves the colon shape for repeatable jobs. `insight:<id>` and
 * `ingest:<id>` are two parts, so both threw on every single enqueue:
 * insights were never generated, and inbound mail was never queued for
 * processing.
 *
 * Asserted against the literals in the source rather than by calling BullMQ, so
 * this runs with no Redis and still fails the moment someone reintroduces a
 * colon.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url));

/** Mirrors BullMQ's own check. */
function bullmqAccepts(jobId: string): boolean {
  return !jobId.includes(':') || jobId.split(':').length === 3;
}

/** Every `jobId:` template literal in the API source, with its file. */
function producedJobIds(): { file: string; template: string }[] {
  const files = [
    join('apps', 'api', 'src', 'server.ts'),
    join('apps', 'api', 'src', 'workers', 'index.ts'),
    // The shared helper the sweeper and the producer both call. It was the
    // original source of the bad id; server.ts merely held a second copy.
    join('apps', 'api', 'src', 'services', 'email', 'inbound-sweeper.ts'),
  ];
  const found: { file: string; template: string }[] = [];
  for (const file of files) {
    const source = readFileSync(join(REPO_ROOT, file), 'utf8');
    // Two shapes mint an id, and both must be checked:
    //   1. inline at the call site — `jobId: \`insight-${id}\``
    //   2. returned from a helper  — `function ingestionJobIdFor() { return \`ingest-${id}\` }`
    // Only the producer form of (1); `{ jobId: job.id }` in a log line is a
    // value being read, not minted.
    for (const match of source.matchAll(/jobId:\s*`([^`]+)`/g)) {
      found.push({ file, template: match[1]! });
    }
    for (const match of source.matchAll(/JobIdFor\b[^{]*\{\s*return\s*`([^`]+)`/g)) {
      found.push({ file, template: match[1]! });
    }
  }
  return found;
}

describe('custom BullMQ job ids', () => {
  it('finds the producers it is meant to guard', () => {
    // If this drops to zero the regex has rotted and every assertion below
    // passes vacuously.
    expect(producedJobIds().length).toBeGreaterThanOrEqual(2);
  });

  it('are all acceptable to BullMQ', () => {
    const rejected = producedJobIds()
      // Substitute a realistic id for the interpolation before checking.
      .map((p) => ({ ...p, concrete: p.template.replace(/\$\{[^}]+\}/g, 'cmst0abc123') }))
      .filter((p) => !bullmqAccepts(p.concrete));

    expect(rejected.map((r) => `${r.file}: ${r.template}`)).toEqual([]);
  });

  // Pin the rule itself, so the helper above can't drift away from BullMQ's.
  it('mirrors the rule BullMQ actually applies', () => {
    expect(bullmqAccepts('insight-abc')).toBe(true);
    expect(bullmqAccepts('ingest-abc')).toBe(true);
    expect(bullmqAccepts('insight:abc')).toBe(false);
    expect(bullmqAccepts('ingest:abc')).toBe(false);
    // Three parts is the shape BullMQ reserves, and permits.
    expect(bullmqAccepts('a:b:c')).toBe(true);
  });
});
