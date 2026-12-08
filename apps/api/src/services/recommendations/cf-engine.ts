import { Prisma, type PrismaClient, UserIssueEventType } from '@prisma/client';
import {
  CF_VECTOR_DIM,
  DEFAULT_KNN_K,
  READ_THRESHOLD_SECONDS,
  WEIGHT_OPENED,
  WEIGHT_READ,
  WEIGHT_SAVED,
  WEIGHT_SHARED,
} from './constants.js';

export interface CfDependencies {
  prisma: PrismaClient;
}

export interface InteractionRow {
  userId: string;
  senderId: string;
  weight: number;
}

export interface CandidateSender {
  senderId: string;
  similarUserReadRate: number;
  noveltyBonus: number;
  score: number;
}

/**
 * Maps a UserIssueEvent into a CF weight. READ counts as the heavy
 * signal only when reading_seconds > READ_THRESHOLD_SECONDS; below that
 * it degrades to OPENED weight. SHARED/SAVED short-circuit on their
 * fixed weights. SNOOZED / ARCHIVED / UNSUBSCRIBED contribute no
 * positive signal.
 */
export function weightForEvent(
  eventType: UserIssueEventType,
  readingSeconds: number | null,
): number {
  switch (eventType) {
    case UserIssueEventType.OPENED:
      return WEIGHT_OPENED;
    case UserIssueEventType.READ:
      return (readingSeconds ?? 0) > READ_THRESHOLD_SECONDS ? WEIGHT_READ : WEIGHT_OPENED;
    case UserIssueEventType.SAVED:
      return WEIGHT_SAVED;
    case UserIssueEventType.SHARED:
      return WEIGHT_SHARED;
    default:
      return 0;
  }
}

/** Keyset cursor into the aggregate: the last (user, sender) pair already read. */
interface InteractionCursor {
  userId: string;
  senderId: string;
}

/** One row of the aggregate, in the DB's snake_case. */
interface InteractionSqlRow {
  user_id: string;
  sender_id: string;
  weight: number;
}

/**
 * The per-(user, sender) weight aggregate, as SQL. Takes the maximum weight
 * observed across the user's events for that sender's issues rather than the
 * sum, so a power reader doesn't dominate the embedding just by opening every
 * issue twice.
 *
 * `after` is a keyset cursor on the full `(user_id, sender_id)` pair, not on
 * user alone: a single user can have more interactions than one page holds, and
 * a user-only cursor would have to skip past them to make progress — silently
 * dropping that user from the matrix. The row-value comparison walks the same
 * order the `ORDER BY` produces, so every row is visited exactly once.
 */
function interactionPageQuery(after: InteractionCursor | null, limit: number): Prisma.Sql {
  const weightExpr = Prisma.sql`
    MAX(
      CASE e.event_type
        WHEN 'OPENED' THEN ${WEIGHT_OPENED}
        WHEN 'READ'   THEN CASE WHEN COALESCE(e.reading_seconds, 0) > ${READ_THRESHOLD_SECONDS}
                                THEN ${WEIGHT_READ} ELSE ${WEIGHT_OPENED} END
        WHEN 'SAVED'  THEN ${WEIGHT_SAVED}
        WHEN 'SHARED' THEN ${WEIGHT_SHARED}
        ELSE 0
      END
    )
  `;
  return Prisma.sql`
    SELECT e.user_id, i.sender_id, ${weightExpr}::int AS weight
    FROM user_issue_events e
    JOIN newsletter_issues i ON i.id = e.issue_id
    WHERE e.event_type IN ('OPENED','READ','SAVED','SHARED')
      ${
        after === null
          ? Prisma.empty
          : Prisma.sql`AND (e.user_id, i.sender_id) > (${after.userId}::text, ${after.senderId}::text)`
      }
    GROUP BY e.user_id, i.sender_id
    HAVING ${weightExpr} > 0
    ORDER BY e.user_id, i.sender_id
    LIMIT ${limit}
  `;
}

/**
 * Sums per (user, sender) the maximum CF weight observed across the
 * user's events for that sender's issues.
 *
 * Loads the whole table into the heap. Kept for tests and one-off scripts;
 * **the nightly rebuild uses `streamUserVectors`** instead, because at scale
 * this array and the `embedUsers` map are alive at the same time and the
 * process dies before it finishes.
 */
export async function buildInteractionMatrix(deps: CfDependencies): Promise<InteractionRow[]> {
  const { prisma } = deps;

  const rows = await prisma.$queryRaw<{ user_id: string; sender_id: string; weight: number }[]>(
    interactionPageQuery(null, Number.MAX_SAFE_INTEGER),
  );

  return rows.map((r) => ({
    userId: r.user_id,
    senderId: r.sender_id,
    weight: r.weight,
  }));
}

/**
 * The same aggregate as `buildInteractionMatrix`, delivered as batches of
 * finished user vectors instead of one array holding every row.
 *
 * Why it exists: the rebuild used to hold every (user, sender) row *and* every
 * user's 512-float vector alive at once, so peak memory scaled with the whole
 * table — ~205MB of vectors at 100k users before counting the rows that built
 * them. Here it scales with `batchSize`: pages are read one at a time, each
 * user's rows fold into a single vector, and the rows are dropped.
 *
 * Rows arrive grouped by user (the `ORDER BY`), so a user is finished the
 * moment a different `user_id` appears. The one exception is the last user of a
 * page, who may continue into the next — they stay open across the page
 * boundary and are only closed when a new user appears or the rows run out.
 */
export async function* streamUserVectors(
  deps: CfDependencies,
  senderIdsByIdx: string[],
  opts: { pageSize?: number; batchSize?: number } = {},
): AsyncGenerator<Map<string, Float32Array>> {
  const { prisma } = deps;
  const pageSize = opts.pageSize ?? 10_000;
  const batchSize = opts.batchSize ?? 2_000;
  const idxOf = basisIndex(senderIdsByIdx);
  const dim = senderIdsByIdx.length;

  let after: InteractionCursor | null = null;
  let batch = new Map<string, Float32Array>();
  let openUserId: string | null = null;
  let openVec: Float32Array | null = null;

  // A user with no sender in the basis embeds to nothing and is left out,
  // matching `embedUsers`.
  const closeOpenUser = (): Map<string, Float32Array> | null => {
    if (openUserId !== null && openVec !== null) {
      batch.set(openUserId, openVec);
      if (batch.size >= batchSize) {
        const full = batch;
        batch = new Map();
        return full;
      }
    }
    openUserId = null;
    openVec = null;
    return null;
  };

  for (;;) {
    const page: InteractionSqlRow[] = await prisma.$queryRaw<InteractionSqlRow[]>(
      interactionPageQuery(after, pageSize),
    );
    // Paging stops on an empty page rather than a short one: `HAVING` can trim
    // a page below `pageSize` while rows remain, and a short-page break would
    // silently truncate the matrix there.
    if (page.length === 0) break;

    for (const r of page) {
      if (r.user_id !== openUserId) {
        const ready = closeOpenUser();
        if (ready) yield ready;
        openUserId = r.user_id;
        openVec = null;
      }
      openVec = foldRow(
        openVec,
        { userId: r.user_id, senderId: r.sender_id, weight: r.weight },
        idxOf,
        dim,
      );
    }

    const last: InteractionSqlRow = page[page.length - 1]!;
    after = { userId: last.user_id, senderId: last.sender_id };
  }

  const ready = closeOpenUser();
  if (ready) yield ready;
  if (batch.size > 0) yield batch;
}

/**
 * Picks the top-N senders by total weighted interactions across all
 * users. The returned array's index IS the embedding dimension a
 * sender occupies in the matrix.
 */
export async function selectMatrixSenders(
  deps: CfDependencies,
  dim: number = CF_VECTOR_DIM,
): Promise<string[]> {
  const rows = await deps.prisma.$queryRaw<{ sender_id: string }[]>(Prisma.sql`
    SELECT i.sender_id
    FROM user_issue_events e
    JOIN newsletter_issues i ON i.id = e.issue_id
    WHERE e.event_type IN ('OPENED','READ','SAVED','SHARED')
    GROUP BY i.sender_id
    ORDER BY SUM(
      CASE e.event_type
        WHEN 'OPENED' THEN ${WEIGHT_OPENED}
        WHEN 'READ'   THEN CASE WHEN COALESCE(e.reading_seconds, 0) > ${READ_THRESHOLD_SECONDS}
                                THEN ${WEIGHT_READ} ELSE ${WEIGHT_OPENED} END
        WHEN 'SAVED'  THEN ${WEIGHT_SAVED}
        WHEN 'SHARED' THEN ${WEIGHT_SHARED}
        ELSE 0
      END
    ) DESC
    LIMIT ${dim}
  `);
  return rows.map((r) => r.sender_id);
}

/**
 * Projects per-user weighted scores onto the fixed `senderIdsByIdx`
 * basis. Returns a dense Float32 vector of length `dim` per user;
 * users with no events get all zeros.
 */
/** sender id -> its dimension in the embedding. */
function basisIndex(senderIdsByIdx: string[]): Map<string, number> {
  const idxOf = new Map<string, number>();
  senderIdsByIdx.forEach((sid, idx) => idxOf.set(sid, idx));
  return idxOf;
}

/**
 * Fold one row into a user's vector: allocate on the first row that lands in
 * the basis, ignore senders outside it. The single definition of how a row
 * becomes a vector component — `embedUsers` and `streamUserVectors` both go
 * through it, so the whole-table and streaming paths can't drift apart.
 */
function foldRow(
  vec: Float32Array | null,
  row: InteractionRow,
  idxOf: Map<string, number>,
  dim: number,
): Float32Array | null {
  const idx = idxOf.get(row.senderId);
  if (idx === undefined) return vec;
  const target = vec ?? new Float32Array(dim);
  target[idx] = row.weight;
  return target;
}

export function embedUsers(
  rows: InteractionRow[],
  senderIdsByIdx: string[],
): Map<string, Float32Array> {
  const idxOf = basisIndex(senderIdsByIdx);
  const dim = senderIdsByIdx.length;

  const out = new Map<string, Float32Array>();
  for (const row of rows) {
    const vec = foldRow(out.get(row.userId) ?? null, row, idxOf, dim);
    if (vec) out.set(row.userId, vec);
  }
  return out;
}

/**
 * Serializes a Float32Array as a pgvector text literal (`[1,2,3]`).
 * pgvector accepts this on INSERT; storing as a raw SQL fragment lets
 * us reuse a single parameterized INSERT.
 *
 * `Float32Array.prototype.join` rather than `Array.from(vec).join()`: the
 * latter materialises a 512-element boxed array (~4KB) per vector purely to
 * throw it away, which at 20k users is ~80MB of pure churn on the hot path.
 * Output is byte-identical — the assertion in `tests/services/recommendations.test.ts`
 * pins that.
 */
export function toPgVectorLiteral(vec: Float32Array): string {
  return `[${vec.join(',')}]`;
}

export interface PersistedVector {
  userId: string;
  literal: string;
}

/**
 * Replaces user_interaction_vectors with the new matrix in a single
 * transaction. Truncates the existing table, bumps cf_matrix_state,
 * then bulk-inserts the new vectors. With ~100k users and
 * batchSize=2k, the INSERT runs in roughly 50 round trips.
 */
export async function persistMatrix(
  deps: CfDependencies,
  args: {
    dimension: number;
    senderIdsByIdx: string[];
    /**
     * Either the whole matrix at once, or batches of it. The streaming form is
     * what the nightly rebuild passes — it never materialises every vector.
     */
    vectors: Map<string, Float32Array> | AsyncIterable<Map<string, Float32Array>>;
    batchSize?: number;
    transactionTimeoutMs?: number;
  },
): Promise<{ version: number; userCount: number }> {
  const { prisma } = deps;
  const batches: AsyncIterable<Map<string, Float32Array>> =
    args.vectors instanceof Map ? chunked(args.vectors, args.batchSize ?? 2000) : args.vectors;

  return prisma.$transaction(
    async (tx) => {
      const updated = await tx.cfMatrixState.update({
        where: { id: 1 },
        data: {
          version: { increment: 1 },
          dimension: args.dimension,
          senderIdsByIdx: args.senderIdsByIdx,
          builtAt: new Date(),
        },
        select: { version: true },
      });
      const newVersion = updated.version;

      await tx.$executeRaw(Prisma.sql`TRUNCATE TABLE user_interaction_vectors`);

      // The swap stays atomic: version bump, truncate and every insert are one
      // transaction, so no reader ever sees `cf_matrix_state` pointing at a
      // half-written set of vectors. Streaming changes when the rows are
      // produced, not the isolation they're written under.
      let userCount = 0;
      for await (const batch of batches) {
        if (batch.size === 0) continue;
        const values = Array.from(
          batch,
          ([uid, vec]) =>
            Prisma.sql`(${uid}, ${newVersion}, ${toPgVectorLiteral(vec)}::vector, NOW())`,
        );
        await tx.$executeRaw(Prisma.sql`
          INSERT INTO user_interaction_vectors (user_id, matrix_version, vector, updated_at)
          VALUES ${Prisma.join(values)}
        `);
        userCount += batch.size;
      }

      return { version: newVersion, userCount };
    },
    // A full rebuild reads and writes far more than the 5s interactive-
    // transaction default allows, and blowing that budget rolls the whole
    // matrix back. Generous on purpose: this runs nightly, alone.
    { timeout: args.transactionTimeoutMs ?? 10 * 60_000, maxWait: 30_000 },
  );
}

/**
 * Adapt an already-materialised matrix to the batch protocol, chunked so a
 * large map still writes as several statements rather than one enormous one.
 */
async function* chunked(
  vectors: Map<string, Float32Array>,
  size: number,
): AsyncGenerator<Map<string, Float32Array>> {
  let chunk = new Map<string, Float32Array>();
  for (const entry of vectors) {
    chunk.set(entry[0], entry[1]);
    if (chunk.size >= size) {
      yield chunk;
      chunk = new Map();
    }
  }
  if (chunk.size > 0) yield chunk;
}

export interface RecommendOptions {
  k?: number;
  candidateLimit?: number;
}

/**
 * Returns sender candidates the current user does not yet subscribe to,
 * sourced from K nearest-neighbour users (cosine over pgvector). Each
 * candidate is scored as similar-user-read-rate × novelty-bonus, where
 * the novelty bonus is 1 / log(2 + global_subscribers) so mega-popular
 * senders don't dominate. Senders the user has DOWN-voted are excluded
 * as hard negatives.
 */
export async function cfCandidatesForUser(
  deps: CfDependencies,
  userId: string,
  opts: RecommendOptions = {},
): Promise<CandidateSender[]> {
  const { prisma } = deps;
  const k = opts.k ?? DEFAULT_KNN_K;
  const candidateLimit = opts.candidateLimit ?? 200;

  const state = await prisma.cfMatrixState.findUnique({
    where: { id: 1 },
    select: { version: true, dimension: true },
  });
  if (!state || state.version === 0) return [];

  const self = await prisma.$queryRaw<{ user_id: string }[]>(Prisma.sql`
    SELECT user_id FROM user_interaction_vectors
    WHERE user_id = ${userId} AND matrix_version = ${state.version}
    LIMIT 1
  `);
  if (self.length === 0) return [];

  const neighbours = await prisma.$queryRaw<{ user_id: string; distance: number }[]>(Prisma.sql`
    SELECT user_id, (vector <=> (
      SELECT vector FROM user_interaction_vectors WHERE user_id = ${userId}
    )) AS distance
    FROM user_interaction_vectors
    WHERE matrix_version = ${state.version}
      AND user_id <> ${userId}
    ORDER BY vector <=> (
      SELECT vector FROM user_interaction_vectors WHERE user_id = ${userId}
    )
    LIMIT ${k}
  `);
  if (neighbours.length === 0) return [];

  const neighbourIds = neighbours.map((n) => n.user_id);

  const [ownSenderIdRows, downVotedRows, neighbourReads] = await Promise.all([
    prisma.subscription.findMany({
      where: { userId, status: { not: 'UNSUBSCRIBED' } },
      select: { senderId: true },
    }),
    prisma.recommendationFeedback.findMany({
      where: { userId, signal: 'DOWN' },
      select: { senderId: true },
    }),
    // The novelty damping used to be a fourth leg: a `GROUP BY sender_id` over
    // every ACTIVE subscription in the table, on every Discover request, to use
    // a few hundred of the counts. Scoped here to the senders this user's
    // neighbours actually read.
    //
    // Identical output, not merely close: `COUNT(*)` over an empty set is 0,
    // exactly what the old `?? 0` produced for a sender with no active
    // subscriptions. The correlated subquery references `i.sender_id`, a
    // grouping column, so it is legal in the target list.
    //
    // Needs `@@index([senderId, status])` on Subscription to be an index-only
    // scan. Without it this is one sequential scan *per output group* instead
    // of one per request — strictly worse than what it replaced. The index
    // ships in the same migration; do not separate them.
    prisma.$queryRaw<{ sender_id: string; n_readers: number; n_subs: number }[]>(Prisma.sql`
      SELECT i.sender_id,
             COUNT(DISTINCT e.user_id)::int AS n_readers,
             (SELECT COUNT(*)::int
                FROM subscriptions s
               WHERE s.sender_id = i.sender_id
                 AND s.status = 'ACTIVE') AS n_subs
      FROM user_issue_events e
      JOIN newsletter_issues i ON i.id = e.issue_id
      WHERE e.user_id IN (${Prisma.join(neighbourIds)})
        AND e.event_type IN ('OPENED','READ','SAVED','SHARED')
      GROUP BY i.sender_id
    `),
  ]);

  const excluded = new Set<string>([
    ...ownSenderIdRows.map((r) => r.senderId),
    ...downVotedRows.map((r) => r.senderId),
  ]);

  const candidates: CandidateSender[] = [];
  for (const row of neighbourReads) {
    if (excluded.has(row.sender_id)) continue;
    const similarUserReadRate = row.n_readers / neighbours.length;
    const noveltyBonus = 1 / Math.log(2 + row.n_subs);
    candidates.push({
      senderId: row.sender_id,
      similarUserReadRate,
      noveltyBonus,
      score: similarUserReadRate * noveltyBonus,
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, candidateLimit);
}

export interface PopularSender {
  senderId: string;
  subscriberCount: number;
}

/**
 * Global popularity fallback for the cold-start case: the most-subscribed
 * *real* senders, so the Discover feed always has something to show a user with
 * no reading signal yet (or when there are no editorial picks). Excludes the
 * provided sender ids (own subscriptions / down-votes / already-picked) and the
 * synthetic per-user senders that back web clips and the welcome issue (they
 * live on `*.flimsi.local` and must never be recommended). Ranks by active
 * subscriber count, then issue volume + recency, so a brand-new system with no
 * subscriptions yet still surfaces the most active senders rather than nothing.
 */
export async function popularSenders(
  deps: CfDependencies,
  opts: { excludeSenderIds?: Iterable<string>; limit?: number } = {},
): Promise<PopularSender[]> {
  const { prisma } = deps;
  const limit = opts.limit ?? 50;
  const excluded = Array.from(new Set(opts.excludeSenderIds ?? []));

  const rows = await prisma.$queryRaw<{ sender_id: string; n_subs: number }[]>(Prisma.sql`
    SELECT s.id AS sender_id,
           COUNT(sub.id) FILTER (WHERE sub.status = 'ACTIVE')::int AS n_subs
    FROM newsletter_senders s
    LEFT JOIN subscriptions sub ON sub.sender_id = s.id
    WHERE s.domain NOT LIKE '%.flimsi.local'
      ${excluded.length ? Prisma.sql`AND s.id NOT IN (${Prisma.join(excluded)})` : Prisma.empty}
    GROUP BY s.id
    ORDER BY n_subs DESC, s.issue_count DESC, s.last_seen_at DESC NULLS LAST
    LIMIT ${limit}
  `);

  return rows.map((r) => ({ senderId: r.sender_id, subscriberCount: r.n_subs }));
}
