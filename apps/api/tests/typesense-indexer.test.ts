import { describe, expect, it, vi } from 'vitest';
import { Errors } from 'typesense';
import type { Client } from 'typesense';
import type { PrismaClient } from '@prisma/client';
import {
  bulkIndexIssues,
  buildIssueDocument,
  CURRENT_ENRICHMENT_VERSION,
  deriveOwnerUserId,
  ensureCollection,
  htmlToText,
  indexIssue,
  newsletterIssuesSchema,
  removeIssue,
  updateIssueEnrichment,
  type AiEnrichment,
  type IndexerDeps,
  type IssueWithSender,
} from '../src/services/typesense/index.js';

// --- fakes -----------------------------------------------------------------

function makeIssue(id: string, overrides: Partial<IssueWithSender> = {}): IssueWithSender {
  const now = new Date('2026-01-01T00:00:00Z');
  const sender = {
    id: 'snd_1',
    fromEmail: 'weekly@example.com',
    fromName: 'Example Weekly',
    domain: 'example.com',
    category: 'tech',
    issueCount: 3,
    costCents: null,
    frequency: null,
    avgReadSeconds: null,
    lastSeenAt: null,
    embedding: null,
    createdAt: now,
    updatedAt: now,
    ...(overrides.sender ?? {}),
  };
  return {
    id,
    senderId: sender.id,
    kind: 'NEWSLETTER',
    subject: `Subject ${id}`,
    snippet: 'a short snippet',
    contentHash: null,
    htmlStorageKey: `issues/${id}.html`,
    rawStorageKey: null,
    sourceUrl: null,
    author: null,
    publishedAt: now,
    readTimeSeconds: 120,
    receivedAt: now,
    sharedByUserId: null,
    sharedNote: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
    sender,
  } as unknown as IssueWithSender;
}

function makeFakePrisma(issues: IssueWithSender[]): PrismaClient {
  const sorted = [...issues].sort((a, b) => (a.id < b.id ? -1 : 1));
  return {
    newsletterIssue: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        sorted.find((i) => i.id === where.id) ?? null,
      findMany: async ({
        take,
        skip,
        cursor,
      }: {
        take: number;
        skip?: number;
        cursor?: { id: string };
      }) => {
        let start = 0;
        if (cursor) start = sorted.findIndex((i) => i.id === cursor.id) + (skip ?? 0);
        return sorted.slice(start, start + take);
      },
    },
  } as unknown as PrismaClient;
}

interface FakeState {
  docs: Map<string, { id: string }>;
  exists: boolean;
  createThrowsAlreadyExists: boolean;
  throwUpsert: boolean;
  throwUpdate: boolean;
  failWholeImportOnce: boolean;
  /** id → number of import attempts to fail before succeeding. */
  failImportTimes: Map<string, number>;
  calls: {
    create: number;
    import: number;
    upsert: number;
    update: number;
    delete: number;
    retrieve: number;
  };
}

function makeFakeClient(init: Partial<FakeState> = {}): { client: Client; state: FakeState } {
  const state: FakeState = {
    docs: new Map(),
    exists: false,
    createThrowsAlreadyExists: false,
    throwUpsert: false,
    throwUpdate: false,
    failWholeImportOnce: false,
    failImportTimes: new Map(),
    calls: { create: 0, import: 0, upsert: 0, update: 0, delete: 0, retrieve: 0 },
    ...init,
  };

  const docsHandle = {
    upsert: async (doc: { id: string }) => {
      state.calls.upsert++;
      if (state.throwUpsert) throw new Error('upsert boom');
      state.docs.set(doc.id, doc);
      return doc;
    },
    import: async (docs: { id: string }[]) => {
      state.calls.import++;
      if (state.failWholeImportOnce) {
        state.failWholeImportOnce = false;
        throw new Error('network down');
      }
      return docs.map((d) => {
        const left = state.failImportTimes.get(d.id) ?? 0;
        if (left > 0) {
          state.failImportTimes.set(d.id, left - 1);
          return { success: false, error: 'transient', code: 400, id: d.id };
        }
        state.docs.set(d.id, d);
        return { success: true };
      });
    },
  };

  const named = {
    retrieve: async () => {
      state.calls.retrieve++;
      if (!state.exists) throw new Errors.ObjectNotFound('missing');
      return { num_documents: state.docs.size };
    },
    documents: (id?: string) =>
      id
        ? {
            delete: async () => {
              state.calls.delete++;
              if (!state.docs.has(id)) throw new Errors.ObjectNotFound('gone');
              state.docs.delete(id);
              return { id };
            },
            update: async (partial: Record<string, unknown>) => {
              state.calls.update++;
              if (state.throwUpdate) throw new Error('update boom');
              const existing = state.docs.get(id);
              if (!existing) throw new Errors.ObjectNotFound('gone');
              const merged = { ...existing, ...partial, id };
              state.docs.set(id, merged);
              return merged;
            },
          }
        : docsHandle,
  };

  const root = {
    create: async (schema: unknown) => {
      state.calls.create++;
      if (state.createThrowsAlreadyExists) throw new Errors.ObjectAlreadyExists('dupe');
      state.exists = true;
      return schema;
    },
  };

  const client = {
    collections: (name?: string) => (name ? named : root),
  } as unknown as Client;
  return { client, state };
}

function makeLogger() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function deps(overrides: Partial<IndexerDeps> & { client: Client }): IndexerDeps {
  return {
    prisma: makeFakePrisma([]),
    loadBodyText: async () => '<p>Hello <b>world</b></p>',
    logger: makeLogger(),
    ...overrides,
  };
}

// --- 1. ensureCollection ----------------------------------------------------

describe('ensureCollection', () => {
  it('creates the collection when absent', async () => {
    const { client, state } = makeFakeClient({ exists: false });
    expect(await ensureCollection(client)).toBe('created');
    expect(state.calls.create).toBe(1);
    expect(state.exists).toBe(true);
  });

  it('is a no-op when the collection already exists', async () => {
    const { client, state } = makeFakeClient({ exists: true });
    expect(await ensureCollection(client)).toBe('exists');
    expect(state.calls.create).toBe(0);
  });

  it('tolerates losing a create race (ObjectAlreadyExists)', async () => {
    const { client } = makeFakeClient({ exists: false, createThrowsAlreadyExists: true });
    expect(await ensureCollection(client)).toBe('exists');
  });
});

// --- 2 + 3. add / update (upsert, dedupe) -----------------------------------

describe('indexIssue', () => {
  it('upserts a built document from the database', async () => {
    const { client, state } = makeFakeClient();
    const d = deps({ client, prisma: makeFakePrisma([makeIssue('iss_1')]) });
    const result = await indexIssue(d, 'iss_1');
    expect(result).toEqual({ ok: true, id: 'iss_1' });
    expect(state.docs.get('iss_1')).toMatchObject({ id: 'iss_1', subject: 'Subject iss_1' });
  });

  it('dedupes: re-indexing the same issue keeps one document', async () => {
    const { client, state } = makeFakeClient();
    const d = deps({ client, prisma: makeFakePrisma([makeIssue('iss_1')]) });
    await indexIssue(d, 'iss_1');
    await indexIssue(d, 'iss_1');
    expect(state.calls.upsert).toBe(2);
    expect(state.docs.size).toBe(1);
  });

  it('returns an error (not throws) when the issue is missing', async () => {
    const { client } = makeFakeClient();
    const logger = makeLogger();
    const d = deps({ client, prisma: makeFakePrisma([]), logger });
    const result = await indexIssue(d, 'nope');
    expect(result).toEqual({ ok: false, id: 'nope', error: 'issue not found' });
    expect(logger.warn).toHaveBeenCalled();
  });

  it('is graceful when Typesense throws — logs and returns, never throws', async () => {
    const { client } = makeFakeClient({ throwUpsert: true });
    const logger = makeLogger();
    const d = deps({ client, prisma: makeFakePrisma([makeIssue('iss_1')]), logger });
    const result = await indexIssue(d, 'iss_1');
    expect(result.ok).toBe(false);
    expect(result.error).toContain('upsert boom');
    expect(logger.error).toHaveBeenCalled();
  });
});

// --- 4. remove --------------------------------------------------------------

describe('removeIssue', () => {
  it('deletes an existing document', async () => {
    const { client, state } = makeFakeClient();
    state.docs.set('iss_1', { id: 'iss_1' });
    const result = await removeIssue({ client }, 'iss_1');
    expect(result.ok).toBe(true);
    expect(state.docs.has('iss_1')).toBe(false);
  });

  it('treats a missing document as success (idempotent)', async () => {
    const { client } = makeFakeClient();
    expect(await removeIssue({ client }, 'ghost')).toEqual({ ok: true, id: 'ghost' });
  });
});

// --- 3b. updateIssueEnrichment (partial update) -----------------------------

describe('updateIssueEnrichment', () => {
  const enrichment: AiEnrichment = {
    topics: ['ai', 'policy'],
    entities: ['OpenAI'],
    summary: 'A short recap.',
    summaryStatus: 'ready',
    importanceScore: 0.8,
    engagementScore: 0.4,
    generatedAt: 1_700_000_000,
  };

  it('partial-updates an indexed document without touching its text', async () => {
    const { client, state } = makeFakeClient();
    state.docs.set('iss_1', { id: 'iss_1', subject: 'Weekly', topics: [] } as { id: string });
    const result = await updateIssueEnrichment({ client }, 'iss_1', enrichment);
    expect(result).toEqual({ ok: true, id: 'iss_1' });
    expect(state.calls.update).toBe(1);
    expect(state.docs.get('iss_1')).toMatchObject({
      id: 'iss_1',
      subject: 'Weekly', // untouched
      topics: ['ai', 'policy'],
      ai_summary: 'A short recap.',
      summary_status: 'ready',
      importance_score: 0.8,
      engagement_score: 0.4,
      ai_generated_at: 1_700_000_000,
      enrichment_version: CURRENT_ENRICHMENT_VERSION,
    });
  });

  it('reports (not throws) when the issue is not indexed yet', async () => {
    const { client } = makeFakeClient();
    const logger = makeLogger();
    const result = await updateIssueEnrichment({ client, logger }, 'ghost', enrichment);
    expect(result).toEqual({ ok: false, id: 'ghost', error: 'document not found' });
    expect(logger.warn).toHaveBeenCalled();
  });

  it('is graceful when Typesense throws — logs and returns, never throws', async () => {
    const { client, state } = makeFakeClient({ throwUpdate: true });
    state.docs.set('iss_1', { id: 'iss_1' });
    const logger = makeLogger();
    const result = await updateIssueEnrichment({ client, logger }, 'iss_1', enrichment);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('update boom');
    expect(logger.error).toHaveBeenCalled();
  });
});

// --- 5. bulk import (+ retry) -----------------------------------------------

describe('bulkIndexIssues', () => {
  it('imports every issue across batches, upserting (no duplicates)', async () => {
    const issues = ['a', 'b', 'c', 'd', 'e'].map((id) => makeIssue(id));
    const { client, state } = makeFakeClient();
    const d = deps({ client, prisma: makeFakePrisma(issues) });
    const result = await bulkIndexIssues(d, { batchSize: 2, retryDelayMs: 0 });
    expect(result).toEqual({ imported: 5, failed: 0, failedIds: [] });
    expect(state.docs.size).toBe(5);
    expect(state.calls.import).toBe(3); // 2 + 2 + 1
  });

  it('retries documents that fail once, then succeeds', async () => {
    const issues = [makeIssue('a'), makeIssue('b')];
    const { client, state } = makeFakeClient({ failImportTimes: new Map([['b', 1]]) });
    const d = deps({ client, prisma: makeFakePrisma(issues) });
    const result = await bulkIndexIssues(d, { batchSize: 10, retries: 2, retryDelayMs: 0 });
    expect(result.imported).toBe(2);
    expect(result.failed).toBe(0);
    expect(state.calls.import).toBe(2); // initial + one retry
  });

  it('reports documents that never succeed instead of aborting', async () => {
    const issues = [makeIssue('a'), makeIssue('b')];
    const { client } = makeFakeClient({ failImportTimes: new Map([['b', 99]]) });
    const d = deps({ client, prisma: makeFakePrisma(issues) });
    const result = await bulkIndexIssues(d, { batchSize: 10, retries: 2, retryDelayMs: 0 });
    expect(result.imported).toBe(1);
    expect(result.failed).toBe(1);
    expect(result.failedIds).toEqual(['b']);
  });

  it('retries a whole-request (network) failure', async () => {
    const issues = [makeIssue('a')];
    const { client } = makeFakeClient({ failWholeImportOnce: true });
    const d = deps({ client, prisma: makeFakePrisma(issues) });
    const result = await bulkIndexIssues(d, { retries: 2, retryDelayMs: 0 });
    expect(result.imported).toBe(1);
    expect(result.failed).toBe(0);
  });
});

// --- document builder -------------------------------------------------------

describe('buildIssueDocument', () => {
  it('maps fields and marks a real newsletter discoverable', () => {
    const doc = buildIssueDocument(makeIssue('iss_1'), { bodyText: '<p>Body text</p>' });
    expect(doc).toMatchObject({
      id: 'iss_1',
      subject: 'Subject iss_1',
      sender_name: 'Example Weekly',
      sender_id: 'snd_1',
      category: 'tech',
      discoverable: true,
      body: 'Body text',
    });
    expect(typeof doc.received_at).toBe('number');
  });

  it('marks synthetic-sender issues non-discoverable', () => {
    const issue = makeIssue('c1', {
      kind: 'WEB_CLIP',
      sender: {
        id: 'snd_wc',
        fromEmail: 'web-clips+user_9@web-clips.flimsi.local',
        fromName: 'Web clips',
        domain: 'web-clips.flimsi.local',
        category: null,
        issueCount: 0,
      },
    } as Partial<IssueWithSender>);
    const doc = buildIssueDocument(issue);
    expect(doc.discoverable).toBe(false);
    expect(doc.owner_user_id).toBe('user_9'); // derived from the web-clip sender
  });

  /**
   * F-1 closed the search half of the sealed box at the **index**: a
   * personalized copy carries its recipient in `owner_user_id` and is never
   * `discoverable`, so the `discoverable:=true` filter that every cross-user
   * search falls back to cannot reach it.
   *
   * That mechanism had no test. The two cases above assert `owner_user_id` for
   * the **web-clip** sender — the path that predated F-1 — and `discoverable`
   * for a real newsletter and a synthetic sender. Neither constructs an issue
   * with `deliveredToUserId` set, which is the entire population F-1 was about,
   * so both halves could be deleted with the suite still green. Verified: a
   * 2026-09-04 bite-check neutralised each independently and nothing went red.
   * See F-22 in SECURITY-REVIEW.md.
   */
  it('scopes a personalized edition to its recipient and hides it from discovery', () => {
    const doc = buildIssueDocument(
      makeIssue('iss_personal', { deliveredToUserId: 'user_alice' } as Partial<IssueWithSender>),
    );
    // Without this the copy is indexed unowned, so Ask's
    // `owner_user_id:=<reader>` clause can never match it for its own recipient.
    expect(doc.owner_user_id).toBe('user_alice');
    // And without this it is open-discovery material for every other reader.
    expect(doc.discoverable).toBe(false);
  });

  it('leaves a master-ingest edition unowned and discoverable', () => {
    // The control for the case above: `deliveredToUserId: null` means "carried
    // for everyone", so scoping it would hide ordinary editions from discovery.
    // Without this, "always return the recipient / always false" would pass.
    const doc = buildIssueDocument(
      makeIssue('iss_master', { deliveredToUserId: null } as Partial<IssueWithSender>),
    );
    expect(doc.owner_user_id).toBeUndefined();
    expect(doc.discoverable).toBe(true);
  });

  it('htmlToText strips tags, collapses whitespace, and truncates', () => {
    expect(htmlToText('<h1>Hi</h1>  <p>there\n\nfriend</p>')).toBe('Hi there friend');
    expect(htmlToText('<p>' + 'x'.repeat(50) + '</p>', 10)).toHaveLength(10);
  });

  it('deriveOwnerUserId only parses web-clip senders', () => {
    expect(deriveOwnerUserId(makeIssue('n'))).toBeUndefined();
  });

  it('defaults AI metadata so facets + sort are defined on unenriched docs', () => {
    const doc = buildIssueDocument(makeIssue('iss_1'));
    expect(doc.topics).toEqual([]);
    expect(doc.entities).toEqual([]);
    expect(doc.importance_score).toBe(0);
    expect(doc.engagement_score).toBe(0);
    expect(doc.ai_summary).toBeUndefined();
    expect(doc.embedding).toBeUndefined();
    expect(doc.enrichment_version).toBeUndefined();
  });

  it('folds precomputed enrichment in when supplied', () => {
    const doc = buildIssueDocument(makeIssue('iss_1'), {
      enrichment: {
        topics: ['ai'],
        entities: ['OpenAI'],
        summary: 'Recap.',
        summaryStatus: 'ready',
        embedding: [0.1, 0.2, 0.3],
        importanceScore: 0.9,
        engagementScore: 0.5,
        language: 'en',
      },
    });
    expect(doc).toMatchObject({
      topics: ['ai'],
      entities: ['OpenAI'],
      ai_summary: 'Recap.',
      summary_status: 'ready',
      embedding: [0.1, 0.2, 0.3],
      importance_score: 0.9,
      engagement_score: 0.5,
      language: 'en',
      enrichment_version: CURRENT_ENRICHMENT_VERSION,
    });
  });
});

// --- schema (AI-readiness) --------------------------------------------------

describe('newsletterIssuesSchema', () => {
  const fieldNames = (opts = {}) => newsletterIssuesSchema(opts).fields.map((f) => f.name);

  it('declares the AI metadata fields (all optional)', () => {
    const fields = newsletterIssuesSchema().fields;
    const ai = [
      'topics',
      'entities',
      'ai_summary',
      'summary_status',
      'importance_score',
      'engagement_score',
      'ai_generated_at',
      'enrichment_version',
      'language',
    ];
    for (const name of ai) {
      const field = fields.find((f) => f.name === name);
      expect(field, `missing field ${name}`).toBeDefined();
      expect(field?.optional, `${name} must be optional`).toBe(true);
    }
  });

  it('omits the embedding field by default (no dimension baked in)', () => {
    expect(fieldNames()).not.toContain('embedding');
  });

  it('adds an optional external-vector field when embedDimensions is set', () => {
    const field = newsletterIssuesSchema({ embedDimensions: 384 }).fields.find(
      (f) => f.name === 'embedding',
    ) as { type: string; num_dim?: number; optional?: boolean; embed?: unknown } | undefined;
    expect(field).toMatchObject({ type: 'float[]', num_dim: 384, optional: true });
    expect(field?.embed).toBeUndefined(); // externally computed, not auto-embedded
  });

  it('prefers Typesense auto-embedding over external dims when both are set', () => {
    const field = newsletterIssuesSchema({ autoEmbed: true, embedDimensions: 384 }).fields.find(
      (f) => f.name === 'embedding',
    ) as { embed?: unknown; num_dim?: number } | undefined;
    expect(field?.embed).toBeDefined();
    expect(field?.num_dim).toBeUndefined();
  });
});

// --- opt-in live test -------------------------------------------------------

const live = process.env.TYPESENSE_TEST_LIVE === '1';

describe.runIf(live)('live pipeline', () => {
  it('creates the collection, indexes, and removes against a real server', async () => {
    const { getTypesenseClient } = await import('../src/services/typesense/index.js');
    const { loadConfig } = await import('../src/config.js');
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: 'postgres://u:p@localhost:5432/nevarro',
      REDIS_URL: 'redis://localhost:6379',
      JWT_SECRET: 'x'.repeat(32),
      WEB_ORIGIN: 'http://localhost:5173',
      POSTMARK_INBOUND_SECRET: 'secret',
      R2_ACCOUNT_ID: 'a',
      R2_ACCESS_KEY_ID: 'a',
      R2_SECRET_ACCESS_KEY: 'a',
      R2_BUCKET: 'b',
      TYPESENSE_HOST: process.env.TYPESENSE_TEST_HOST ?? 'localhost',
      TYPESENSE_PORT: process.env.TYPESENSE_TEST_PORT ?? '8108',
      TYPESENSE_API_KEY: process.env.TYPESENSE_TEST_API_KEY ?? 'nevarro-dev-typesense-key',
    } as NodeJS.ProcessEnv);
    const client = getTypesenseClient(config);
    await ensureCollection(client);
    const d = deps({ client, prisma: makeFakePrisma([makeIssue('live_1')]) });
    expect((await indexIssue(d, 'live_1')).ok).toBe(true);
    expect((await removeIssue({ client }, 'live_1')).ok).toBe(true);
  });
});
