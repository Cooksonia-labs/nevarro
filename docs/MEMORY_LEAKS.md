# Memory Leak Prevention Guide

A practical reference for preventing, detecting, and fixing memory leaks in this
stack: Node.js + Fastify + Prisma on the backend, React + Vite on the frontend.

A memory leak is memory the program holds onto after it stops needing it. The
heap grows until performance degrades or the process crashes. Causes are
language-specific, but the patterns repeat — bound your data structures, own
your lifecycles, profile early.

## Node.js / Fastify Backend

### The four common leak sources

**1. Unbounded data structures.** A `Map`, `Set`, or array used as a cache that
never evicts will grow forever. Anything keyed by user input — rate-limit
counters, deduplication sets, session caches — needs an explicit ceiling.

```ts
// Bad — unbounded
const cache = new Map<string, User>();

// Good — bounded with TTL
import { LRUCache } from 'lru-cache';
const cache = new LRUCache<string, User>({
  max: 1000,
  ttl: 1000 * 60 * 5, // 5 minutes
});
```

A ceiling is not enough on its own if the eviction rule can't fire. See
`utils/fixed-window.ts`: it swept _expired_ entries, which bounds a stable
client set and nothing else — under a spray of distinct fresh keys there was
nothing to expire, so it grew without limit while rebuilding the whole map on
every call. Ask what happens when the eviction condition is never true.

**2. Event listeners that never get removed.** Every `emitter.on(...)` needs a
matching `off()` when the owning object is discarded. Node warns at 10+
listeners on the same emitter — treat the warning as a bug, not noise. In
Fastify, register listeners inside plugins so they're scoped to the server
lifecycle and torn down on close.

```ts
fastify.register(async (instance) => {
  const handler = () => {
    /* ... */
  };
  someEmitter.on('event', handler);
  instance.addHook('onClose', async () => {
    someEmitter.off('event', handler);
  });
});
```

**3. Closures capturing large objects.** A callback that closes over a 50MB
buffer keeps that buffer alive as long as the callback exists. Be careful with
`setInterval`, request handlers stored in maps, queued jobs. Null out references
when done.

```ts
// Bad — interval closure keeps `bigData` alive forever
const bigData = await loadHuge();
setInterval(() => process(bigData), 1000);

// Good — narrow the closure
const bigData = await loadHuge();
const summary = summarize(bigData);
setInterval(() => process(summary), 1000); // bigData is now eligible for GC
```

**4. Database connections.** Prisma manages its own pool, but instantiating
`new PrismaClient()` per request instead of once at module scope exhausts
connections and leaks sockets. Use a singleton — `apps/api/src/db.ts` is the
only place it is constructed.

### Detection — Node.js

```bash
# Start the app with the inspector and exposed GC
NODE_OPTIONS='--inspect --expose-gc' pnpm dev:api
```

Open `chrome://inspect` → click "inspect" on your Node target → Memory tab →
take a heap snapshot, exercise the suspect code path, take another, compare.
Growing object counts of the same type between snapshots is your leak.

Automated profiling with clinic.js:

```bash
pnpm add -D clinic
npx clinic doctor -- node dist/index.js        # CPU, memory, event loop
npx clinic heapprofiler -- node dist/index.js  # detailed heap
npx clinic flame -- node dist/index.js         # CPU flamegraph
```

Watching memory in production is already wired: set `MEMORY_REPORT_INTERVAL_MS`
and both the API and the worker log a `memory_snapshot` line carrying
`heapUsedMB` / `heapTotalMB` / `rssMB` / `externalMB` (see
`apps/api/src/utils/memory-report.ts`). **A sawtooth over time is healthy — GC
is reclaiming. A monotonic upward line is a leak.**

Both Docker images set a heap ceiling via `NODE_OPTIONS`
(`--max-old-space-size`, 512MB API / 1536MB worker) so a leak crashes fast and
Railway restarts a clean process, instead of the container degrading silently.
Note the flag caps _old space_: `v8.getHeapStatistics().heap_size_limit` reads
higher than the number you pass, because it also covers the new-space
semi-spaces.

## React Frontend

**1. `useEffect` without cleanup.** Subscriptions, timers, event listeners —
anything that holds a reference back into the component — must be torn down.

```tsx
useEffect(() => {
  const id = setInterval(tick, 1000);
  return () => clearInterval(id);
}, []);

useEffect(() => {
  const handler = (e: KeyboardEvent) => {
    /* ... */
  };
  window.addEventListener('keydown', handler);
  return () => window.removeEventListener('keydown', handler);
}, []);
```

**2. State updates after unmount.** Async work that resolves after the component
is gone will try to `setState` on a dead component. Use `AbortController`:

```tsx
useEffect(() => {
  const ctrl = new AbortController();
  fetch(url, { signal: ctrl.signal })
    .then((r) => r.json())
    .then(setData)
    .catch((err) => {
      if (err.name !== 'AbortError') console.error(err);
    });
  return () => ctrl.abort();
}, [url]);
```

**3. Stale closures in long-lived callbacks.** If you store an event handler that
closes over component state and never re-bind it, you keep old state objects
alive across renders. React Query handles most fetching/caching — lean on it
instead of rolling your own state stores.

**4. Detached DOM nodes.** Holding a ref to an element after the component
unmounts keeps the whole subtree in memory. Chrome DevTools → Memory → filter
for "Detached" finds these.

### Detection — React

- DevTools → Memory → "Heap snapshot" → baseline → interact → second snapshot →
  compare. In the Comparison view, sort by "# Delta".
- Filter by `Detached` to surface DOM nodes that lost their parent but stayed
  referenced.
- Performance tab → record while interacting → watch the Memory line. Steady
  growth that doesn't drop after GC = leak.
- React DevTools → Profiler → "Why did this render?" to spot components
  re-rendering without reason; wasted renders compound into leaks when paired
  with effect bugs.

## General Principles

- **Bound everything.** Caches, queues, retries, request bodies, file uploads.
  An unbounded anything is a leak waiting for the right input.
- **Own the lifecycle.** Whoever creates a resource is responsible for releasing
  it. If that's not obvious from the code, restructure until it is.
- **Profile early, not after.** Take a baseline heap snapshot of the app in a
  healthy state, so a later "feels slow" has something to diff against.
- **Set a memory ceiling in production.** Crashing fast beats degrading
  silently — the orchestrator will restart the process.
- **Watch your warnings.** `MaxListenersExceededWarning`, browser memory-pressure
  warnings, container OOM kills — these are signal, not noise.

## Quick-Reference Cheat Sheet

```bash
# --- Node debugging ---
NODE_OPTIONS='--inspect --expose-gc' pnpm dev:api   # then chrome://inspect
node --inspect-brk dist/index.js                    # break on first line
node --max-old-space-size=512 dist/index.js         # catch leaks fast

# --- Heap snapshots from the CLI ---
node -e "require('v8').writeHeapSnapshot('/tmp/snap.heapsnapshot')"
# load /tmp/snap.heapsnapshot in Chrome DevTools → Memory → Load

# --- Confirm a ceiling is actually applied ---
node -e "console.log(require('v8').getHeapStatistics().heap_size_limit/1048576)"

# --- Find listener leaks ---
node --trace-warnings dist/index.js

# --- Watch live memory ---
watch -n 1 'ps -o pid,rss,vsz,comm -p $(pgrep -f "tsx src/index.ts")'

# --- Container OOM check ---
docker stats
docker compose logs api | grep -i 'killed\|oom'
```

## Nevarro-Specific Guardrails

- **Prisma client is a singleton.** Only constructed in `apps/api/src/db.ts`.
  Never `new PrismaClient()` anywhere else in app code.
- **Pino redacts large payloads** (`apps/api/src/logger.ts`). Don't log full
  request bodies or raw inbound emails — log size grows linearly with traffic.
- **The inbound webhook stores raw payloads as JSONB.** Expected. But if you ever
  process them in a loop, stream from the DB rather than loading all rows.
  `services/recommendations/cf-engine.ts` is the worked example: the nightly CF
  rebuild used to materialise every interaction row _and_ a 512-float vector per
  user at once, and now pages a keyset cursor and folds one user at a time.
  `services/typesense/indexer.ts` does the same for reindexing.
- **Long jobs need an explicit transaction timeout.** Prisma's interactive
  transaction default is 5 seconds; a full CF rebuild blows through it and rolls
  everything back. Set `timeout` when the work is genuinely long.
- **React Query default staleTime is 0.** Don't pile up custom caches alongside
  it — pick React Query as the source of truth for server state and stick to it.
- **`useEffect` cleanup is non-negotiable** in components that subscribe to
  anything (timers, keyboard listeners, `speechSynthesis`, `PushManager`). The
  inbox has keyboard nav and a virtualized list; the reader has TTS, scroll-spy
  and an `IntersectionObserver`. All are easy places to miss a teardown.
- **App-lifetime listeners are fine, but make them provably once.** `lib/theme.ts`
  and `lib/delight/prefs.ts` bind at module scope behind a guard and never
  unbind, deliberately. That's not a leak; an unguarded version would be.

When in doubt: take a heap snapshot before the change, take one after, diff
them. The numbers don't lie.
