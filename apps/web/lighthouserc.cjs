/**
 * Lighthouse CI — accessibility gate (Task 4.14 "Done when").
 *
 * Asserts categories:accessibility >= 0.98 on the public routes (the ones
 * that render without a session). `vite preview` serves the built SPA with
 * index.html fallback, so client routes resolve. Authed routes (>= 0.95)
 * need a logged-in session + the API and are tracked as a follow-up.
 *
 * Run: `pnpm --filter @nevarro/web build && pnpm --filter @nevarro/web test:lighthouse`
 */
const PORT = 4318;
const base = `http://localhost:${PORT}`;

module.exports = {
  ci: {
    collect: {
      startServerCommand: `pnpm --filter @nevarro/web preview --port ${PORT} --strictPort`,
      startServerReadyPattern: 'Local:',
      url: [
        `${base}/login`,
        `${base}/signup`,
        `${base}/`,
        `${base}/pricing`,
        `${base}/privacy`,
        `${base}/terms`,
        // One representative URL per pre-rendered family. Until now this list
        // was the six marketing pages, so 642 of the 649 pre-rendered routes —
        // every directory, category, publication, collection and comparison
        // page — had no accessibility gate at all. These five cover every
        // distinct layout that generation produces.
        `${base}/newsletters`,
        `${base}/newsletters/ai`,
        `${base}/newsletter/stratechery`,
        `${base}/best/ai-newsletters`,
        `${base}/compare/nevarro-vs-meco`,
      ],
      numberOfRuns: 1,
      settings: {
        // a11y score is deterministic; skip the other categories so the
        // gate is fast and focused on what this task asserts.
        onlyCategories: ['accessibility'],
      },
    },
    assert: {
      assertions: {
        'categories:accessibility': ['error', { minScore: 0.98 }],
      },
    },
    upload: {
      target: 'filesystem',
      outputDir: './.lighthouseci',
    },
  },
};
