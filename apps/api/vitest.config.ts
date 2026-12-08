import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.{ts,js}'],
    // Test files share one Postgres database, so running them in parallel
    // races (a 401 check sees another file's session, truncations collide).
    // Run files serially for deterministic, isolated runs.
    fileParallelism: false,
    // Each file's beforeAll drops/recreates the test DB and shells out to
    // `prisma migrate deploy` — a few seconds normally, but well past the
    // 10s default when the machine is busy (dev servers, parallel suites).
    hookTimeout: 60_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.ts'],
    },
  },
});
