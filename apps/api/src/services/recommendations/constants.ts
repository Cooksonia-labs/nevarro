export const CF_VECTOR_DIM = 512;

export const WEIGHT_OPENED = 1;
export const WEIGHT_READ = 3;
export const WEIGHT_SAVED = 5;
export const WEIGHT_SHARED = 8;

export const READ_THRESHOLD_SECONDS = 30;

export const DEFAULT_KNN_K = 50;
export const DEFAULT_RECS_LIMIT = 20;
export const EDITORIAL_INTERVAL = 4;

/**
 * Ordering coefficients for the ranker's signals. **Not a probability
 * distribution** — `score` is only ever compared within one candidate list, so
 * these do not need to sum to 1, and `trend` was added without rebalancing the
 * other three precisely so it could not silently change the existing feed.
 *
 * `trend` is the outside-world signal (`trends.ts`). It is deliberately weighted
 * **below `content`** in every variant: content is the reader's own measured
 * taste, and a news cycle that outranks it turns Discover into a headline feed.
 * `tests/recommendation-weights.test.ts` asserts that ordering for every variant,
 * because it is the kind of invariant a plausible-looking tweak breaks.
 */
export const VARIANT_WEIGHTS = {
  CONTROL: { cf: 0.5, content: 0.3, editorial: 0.2, trend: 0.15 },
  CF_HEAVY: { cf: 0.7, content: 0.2, editorial: 0.1, trend: 0.1 },
  CONTENT_HEAVY: { cf: 0.3, content: 0.6, editorial: 0.1, trend: 0.2 },
} as const;

export const ALTERNATIVES_DEFAULT_LIMIT = 3;
export const ALTERNATIVES_READ_TIME_FLOOR_RATIO = 0.7;
