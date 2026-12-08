import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { unsubscribeRfc8058 } from '../src/services/unsubscribe/rfc8058.js';
import {
  checkUnsubConfirmation,
  parseMailtoUri,
  unsubscribeMailto,
} from '../src/services/unsubscribe/mailto-unsub.js';
import {
  attemptUnsubscribeOnPage,
  unsubscribePlaywright,
} from '../src/services/unsubscribe/playwright-unsub.js';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';

const silentLogger = { info: () => {}, warn: () => {}, error: () => {} };
const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

/** @type {import('@prisma/client').PrismaClient} */
let prisma;

beforeAll(async () => {
  prisma = await setupTestDb();
});

afterAll(async () => {
  await teardownTestDb();
});

beforeEach(async () => {
  await prisma.subscription.deleteMany();
  await prisma.newsletterSender.deleteMany();
  await prisma.user.deleteMany();
});

/**
 * @param {Partial<import('@prisma/client').Prisma.SubscriptionUncheckedCreateInput>} overrides
 */
async function createSubscription(overrides = {}) {
  const user = await prisma.user.create({
    data: {
      email: `u-${Math.random().toString(36).slice(2)}@example.com`,
    },
  });
  const sender = await prisma.newsletterSender.create({
    data: {
      fromEmail: `letters-${Math.random().toString(36).slice(2)}@sender.com`,
      fromName: 'Sender',
      domain: 'sender.com',
    },
  });
  const subscription = await prisma.subscription.create({
    data: {
      userId: user.id,
      senderId: sender.id,
      status: 'ACTIVE',
      listUnsubscribeHttp: 'https://sender.com/unsubscribe?t=abc',
      listUnsubscribeMailto: 'mailto:unsub%2Babc@sender.com?subject=Unsubscribe%20me',
      listUnsubscribePost: true,
      ...overrides,
    },
  });
  return { user, sender, subscription };
}

function fakeQueue() {
  /** @type {{ name: string, data: *, opts: * }[]} */
  const jobs = [];
  return {
    jobs,
    add: async (name, data, opts) => {
      jobs.push({ name, data, opts });
    },
  };
}

describe('tier 1 — RFC 8058', () => {
  it('marks UNSUBSCRIBED on a 2xx one-click response', async () => {
    const { subscription } = await createSubscription();
    const fetchImpl = vi.fn(async () => new Response('ok', { status: 200 }));

    const result = await unsubscribeRfc8058(
      { prisma, logger: silentLogger, fetchImpl, lookup: publicLookup },
      subscription.id,
    );
    expect(result).toMatchObject({ success: true, tier: 1, statusCode: 200 });

    const [, init] = fetchImpl.mock.calls[0];
    expect(init.method).toBe('POST');
    expect(init.body).toBe('List-Unsubscribe=One-Click');
    expect(init.headers['content-type']).toBe('application/x-www-form-urlencoded');

    const updated = await prisma.subscription.findUniqueOrThrow({
      where: { id: subscription.id },
    });
    expect(updated.unsubState).toBe('UNSUBSCRIBED');
    expect(updated.status).toBe('UNSUBSCRIBED');
    expect(updated.unsubUpdatedAt).not.toBeNull();
  });

  it('marks PENDING on a failed response', async () => {
    const { subscription } = await createSubscription();
    const fetchImpl = vi.fn(async () => new Response('nope', { status: 500 }));

    const result = await unsubscribeRfc8058(
      { prisma, logger: silentLogger, fetchImpl, lookup: publicLookup },
      subscription.id,
    );
    expect(result.success).toBe(false);
    expect(result.error).toBe('http_500');

    const updated = await prisma.subscription.findUniqueOrThrow({
      where: { id: subscription.id },
    });
    expect(updated.unsubState).toBe('PENDING');
    expect(updated.status).toBe('ACTIVE');
  });

  it('marks PENDING on timeout/network failure', async () => {
    const { subscription } = await createSubscription();
    const fetchImpl = vi.fn(async () => {
      throw new Error('timeout');
    });

    const result = await unsubscribeRfc8058(
      { prisma, logger: silentLogger, fetchImpl, lookup: publicLookup },
      subscription.id,
    );
    expect(result).toMatchObject({ success: false, tier: 1, error: 'request_failed' });
    const updated = await prisma.subscription.findUniqueOrThrow({
      where: { id: subscription.id },
    });
    expect(updated.unsubState).toBe('PENDING');
  });

  it('reports not_supported without touching state when one-click is missing', async () => {
    const { subscription } = await createSubscription({ listUnsubscribePost: false });
    const result = await unsubscribeRfc8058(
      { prisma, logger: silentLogger, fetchImpl: vi.fn() },
      subscription.id,
    );
    expect(result).toMatchObject({ success: false, error: 'not_supported' });
    const updated = await prisma.subscription.findUniqueOrThrow({
      where: { id: subscription.id },
    });
    expect(updated.unsubState).toBe('NONE');
  });

  it('refuses sender URLs pointing at internal hosts', async () => {
    const { subscription } = await createSubscription({
      listUnsubscribeHttp: 'http://169.254.169.254/unsub',
    });
    const fetchImpl = vi.fn();
    const result = await unsubscribeRfc8058(
      { prisma, logger: silentLogger, fetchImpl },
      subscription.id,
    );
    expect(result.success).toBe(false);
    expect(result.error).toContain('guard:');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('parseMailtoUri', () => {
  it('parses address and encoded subject', () => {
    expect(parseMailtoUri('mailto:unsub%2Babc@sender.com?subject=Unsubscribe%20me')).toEqual({
      to: 'unsub+abc@sender.com',
      subject: 'Unsubscribe me',
    });
  });

  it('defaults the subject', () => {
    expect(parseMailtoUri('mailto:u@x.com')).toEqual({ to: 'u@x.com', subject: 'Unsubscribe' });
  });

  it('rejects non-mailto and malformed URIs', () => {
    expect(parseMailtoUri('https://x.com')).toBeNull();
    expect(parseMailtoUri('mailto:not-an-address')).toBeNull();
    expect(parseMailtoUri('::::')).toBeNull();
  });
});

describe('tier 2 — mailto fallback', () => {
  it('queues the unsubscribe email and a 48h confirmation check', async () => {
    const { subscription } = await createSubscription();
    const emailSendQueue = fakeQueue();
    const unsubCheckQueue = fakeQueue();

    const result = await unsubscribeMailto(
      { prisma, emailSendQueue, unsubCheckQueue, logger: silentLogger },
      subscription.id,
    );
    expect(result).toMatchObject({ success: true, tier: 2 });

    expect(emailSendQueue.jobs).toHaveLength(1);
    expect(emailSendQueue.jobs[0].data.to).toBe('unsub+abc@sender.com');
    expect(emailSendQueue.jobs[0].data.subject).toBe('Unsubscribe me');
    expect(emailSendQueue.jobs[0].data.from).toContain('unsub@nevarroapp.com');

    expect(unsubCheckQueue.jobs).toHaveLength(1);
    expect(unsubCheckQueue.jobs[0].opts.delay).toBe(48 * 60 * 60 * 1000);
    expect(unsubCheckQueue.jobs[0].data.subscriptionId).toBe(subscription.id);

    const updated = await prisma.subscription.findUniqueOrThrow({
      where: { id: subscription.id },
    });
    expect(updated.unsubState).toBe('EMAIL_SENT'); // never 'unsubscribed' here
    expect(updated.status).toBe('ACTIVE');
  });

  it('fails cleanly without a mailto value', async () => {
    const { subscription } = await createSubscription({ listUnsubscribeMailto: null });
    const result = await unsubscribeMailto(
      { prisma, emailSendQueue: fakeQueue(), unsubCheckQueue: fakeQueue(), logger: silentLogger },
      subscription.id,
    );
    expect(result).toMatchObject({ success: false, error: 'no_mailto' });
  });
});

describe('tier 2 confirmation check', () => {
  it('confirms by silence when no issue arrived after the email', async () => {
    const { subscription } = await createSubscription({
      unsubState: 'EMAIL_SENT',
      lastIssueAt: new Date('2026-06-01T00:00:00Z'),
    });
    const playwrightQueue = fakeQueue();

    const outcome = await checkUnsubConfirmation(
      { prisma, logger: silentLogger },
      { subscriptionId: subscription.id, emailSentAt: '2026-06-05T00:00:00Z' },
    );
    expect(outcome.reason).toBe('confirmed');
    expect(playwrightQueue.jobs).toHaveLength(0);

    const updated = await prisma.subscription.findUniqueOrThrow({
      where: { id: subscription.id },
    });
    expect(updated.unsubState).toBe('UNSUBSCRIBED');
    expect(updated.status).toBe('UNSUBSCRIBED');
  });

  // Was 'escalates to tier 3 when issues kept arriving'. It did — from a sweep
  // running 48 hours after the reader last touched anything, so there was no
  // request to attach consent to and nobody watching a browser get pointed at a
  // publisher. That cannot be made opt-in, so it no longer escalates at all.
  it('asks for the reader instead of escalating when issues kept arriving', async () => {
    const { subscription } = await createSubscription({
      unsubState: 'EMAIL_SENT',
      lastIssueAt: new Date('2026-06-09T00:00:00Z'),
    });
    const playwrightQueue = fakeQueue();

    const outcome = await checkUnsubConfirmation(
      { prisma, logger: silentLogger },
      { subscriptionId: subscription.id, emailSentAt: '2026-06-05T00:00:00Z' },
    );
    expect(outcome).toMatchObject({ escalated: false, reason: 'manual-required' });
    expect(playwrightQueue.jobs).toHaveLength(0);
    // And it has to be visible, or the reader never learns it stalled.
    const row = await prisma.subscription.findUnique({ where: { id: subscription.id } });
    expect(row.unsubState).toBe('MANUAL_REQUIRED');
  });

  it('is a no-op when the state already moved on', async () => {
    const { subscription } = await createSubscription({ unsubState: 'UNSUBSCRIBED' });
    const outcome = await checkUnsubConfirmation(
      { prisma, logger: silentLogger },
      { subscriptionId: subscription.id, emailSentAt: '2026-06-05T00:00:00Z' },
    );
    expect(outcome.reason).toBe('state-changed');
  });
});

/**
 * Minimal Playwright Page double: getByRole(...).or(...) -> locator with
 * count/first/click.
 *
 * @param {{ hasUnsubButton?: boolean, hasConfirm?: boolean, failGoto?: boolean }} behavior
 */
function fakePage(behavior) {
  const clicks = [];
  const locator = (present, label) => ({
    or: (other) => locator(present || other.__present, label),
    __present: present,
    count: async () => (present ? 1 : 0),
    first: () => ({
      click: async () => {
        clicks.push(label);
      },
    }),
  });
  return {
    clicks,
    setDefaultTimeout: () => {},
    goto: async () => {
      if (behavior.failGoto) throw new Error('net::ERR_TIMED_OUT');
    },
    getByRole: (role, opts) => {
      if (role === 'button' && opts.name.source.includes('confirm')) {
        return locator(Boolean(behavior.hasConfirm), 'confirm');
      }
      return locator(Boolean(behavior.hasUnsubButton), 'unsubscribe');
    },
  };
}

/**
 * @param {*} page
 */
function fakeBrowser(page) {
  const state = { closed: false };
  return {
    state,
    browser: {
      newPage: async () => page,
      close: async () => {
        state.closed = true;
      },
    },
  };
}

describe('tier 3 — headless browser', () => {
  it('clicks through and marks UNSUBSCRIBED, closing the browser', async () => {
    const { subscription } = await createSubscription();
    const page = fakePage({ hasUnsubButton: true, hasConfirm: true });
    const { browser, state } = fakeBrowser(page);

    const result = await unsubscribePlaywright(
      { prisma, logger: silentLogger, launchBrowser: async () => browser, lookup: publicLookup },
      subscription.id,
    );
    expect(result).toMatchObject({ success: true, tier: 3 });
    expect(page.clicks).toEqual(['unsubscribe', 'confirm']);
    expect(state.closed).toBe(true);

    const updated = await prisma.subscription.findUniqueOrThrow({
      where: { id: subscription.id },
    });
    expect(updated.unsubState).toBe('UNSUBSCRIBED');
    expect(updated.status).toBe('UNSUBSCRIBED');
  });

  it('marks MANUAL_REQUIRED when no unsubscribe control exists', async () => {
    const { subscription } = await createSubscription();
    const { browser, state } = fakeBrowser(fakePage({ hasUnsubButton: false }));

    const result = await unsubscribePlaywright(
      { prisma, logger: silentLogger, launchBrowser: async () => browser, lookup: publicLookup },
      subscription.id,
    );
    expect(result).toMatchObject({ success: false, error: 'no_unsubscribe_control' });
    expect(state.closed).toBe(true);

    const updated = await prisma.subscription.findUniqueOrThrow({
      where: { id: subscription.id },
    });
    expect(updated.unsubState).toBe('MANUAL_REQUIRED');
  });

  it('marks MANUAL_REQUIRED and still closes the browser on navigation error', async () => {
    const { subscription } = await createSubscription();
    const { browser, state } = fakeBrowser(fakePage({ failGoto: true }));

    const result = await unsubscribePlaywright(
      { prisma, logger: silentLogger, launchBrowser: async () => browser, lookup: publicLookup },
      subscription.id,
    );
    expect(result.success).toBe(false);
    expect(state.closed).toBe(true);

    const updated = await prisma.subscription.findUniqueOrThrow({
      where: { id: subscription.id },
    });
    expect(updated.unsubState).toBe('MANUAL_REQUIRED');
  });

  it('marks MANUAL_REQUIRED without launching when no http URL exists', async () => {
    const { subscription } = await createSubscription({ listUnsubscribeHttp: null });
    const launchBrowser = vi.fn();
    const result = await unsubscribePlaywright(
      { prisma, logger: silentLogger, launchBrowser },
      subscription.id,
    );
    expect(result).toMatchObject({ success: false, error: 'no_http_url' });
    expect(launchBrowser).not.toHaveBeenCalled();
  });
});

describe('attemptUnsubscribeOnPage', () => {
  it('reports clicked=false when nothing matches', async () => {
    const page = fakePage({ hasUnsubButton: false, hasConfirm: false });
    const outcome = await attemptUnsubscribeOnPage(page, 'https://sender.com/unsub');
    expect(outcome).toEqual({ clicked: false, confirmed: false });
  });
});
