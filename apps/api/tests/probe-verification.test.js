import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestDb, teardownTestDb } from './helpers/test-db.js';
import {
  markRecipeVerified,
  readProbeMail,
  summariseVerification,
} from '../src/services/signup/probe-verification.js';
import {
  PROBE_CLASSIFICATION,
  probeAddressFor,
  probeSlugFor,
} from '../src/services/signup/probe-address.js';

/** Always mint the address the way production does — never by hand. */
const addr = (domain) => probeAddressFor(domain, 'in.nevarroapp.com');

/**
 * Closing the loop: a recipe stops being a guess when mail arrives.
 *
 * The rule these tests exist to hold is the counting one. A **candidate** rung
 * says "this is what we think will work"; a **verified** recipe says "a probe
 * subscription produced real mail". Merging them would turn 169 rows of page
 * inspection into a claimed measurement, which is exactly the mistake that has
 * cost this project twice already.
 */

let prisma;

beforeAll(async () => {
  prisma = await setupTestDb();
});
afterAll(async () => {
  await teardownTestDb();
});

/** The catalog row a probe slug resolves against. Without it, nothing attributes. */
async function seedSource(domain) {
  const sender = await prisma.newsletterSender.create({
    data: { fromEmail: `editor@${domain}`, fromName: domain, domain },
  });
  return prisma.newsletterSource.create({
    data: { domain, name: domain, senderId: sender.id },
  });
}

async function storeProbeMail(to, payload) {
  return prisma.rawInboundEmail.create({
    data: {
      receivedAt: new Date(),
      provider: 'cloudflare',
      deliveredTo: to,
      authVerdict: 'pass',
      classification: PROBE_CLASSIFICATION,
      processedAt: new Date(),
      rawPayload: payload,
    },
  });
}

const CONFIRMATION = (host) => ({
  From: `hello@${host}`,
  Subject: 'Confirm your subscription',
  TextBody: `Please confirm your subscription by clicking https://${host}/confirm/abc123`,
  HtmlBody: `<p>Please confirm your subscription: <a href="https://${host}/confirm/abc123">Confirm</a></p>`,
  Headers: [{ Name: 'Message-ID', Value: `<${Math.random()}@${host}>` }],
});

const EDITION = (host) => ({
  From: `editor@${host}`,
  Subject: 'Issue #42',
  TextBody: 'This week: everything.',
  HtmlBody: '<p>This week: everything.</p>',
  Headers: [
    { Name: 'List-Unsubscribe', Value: `<https://${host}/u>` },
    { Name: 'List-Id', Value: host },
    { Name: 'Message-ID', Value: `<${Math.random()}@${host}>` },
  ],
});

describe('reading probe mail', () => {
  it('recognises a confirmation and extracts the link that completes it', async () => {
    await seedSource('confirmer.test');
    await storeProbeMail(addr('confirmer.test'), CONFIRMATION('confirmer.test'));
    const mail = await readProbeMail(prisma, { slug: probeSlugFor('confirmer.test') });
    expect(mail).toHaveLength(1);
    expect(mail[0].kind).toBe('CONFIRMATION');
    expect(mail[0].confirmUrl).toBe('https://confirmer.test/confirm/abc123');
  });

  it('recognises a delivered edition, which is the stronger evidence', async () => {
    // "They accepted the signup" is weaker than "they are delivering".
    await seedSource('deliverer.test');
    await storeProbeMail(addr('deliverer.test'), EDITION('deliverer.test'));
    const mail = await readProbeMail(prisma, { slug: probeSlugFor('deliverer.test') });
    expect(mail[0].kind).toBe('EDITION');
  });

  it('refuses a confirmation whose link points somewhere else', async () => {
    // The load-bearing gate, inherited from detectConfirmation: a probe address
    // is no more secret than a reader's alias, so mail arriving at it is not
    // evidence the sender is trustworthy. Without this, anyone who learns the
    // address could have us fetch a URL of their choosing.
    // Seeded, so the expected domain resolves and the host gate is actually
    // reached. Without it the refusal would be `unknown_publisher` — also safe,
    // but it would not prove the gate this test is named for does anything.
    await seedSource('evil.test');
    await storeProbeMail(addr('evil.test'), {
      From: 'hello@evil.test',
      Subject: 'Confirm your subscription',
      TextBody: 'Confirm here: https://attacker.example/steal',
      HtmlBody: '<a href="https://attacker.example/steal">Confirm your subscription</a>',
      Headers: [],
    });
    const mail = await readProbeMail(prisma, { slug: probeSlugFor('evil.test') });
    expect(mail[0].kind).not.toBe('CONFIRMATION');
    expect(mail[0].refusedBecause).toBe('host_mismatch');
  });

  it('an attacker who knows a probe address cannot pass the host gate', async () => {
    // The defect this replaces: `expectedDomain` was derived from the `From:`
    // header, so the sender controlled BOTH sides of the host comparison. Mail
    // from attacker.test linking to attacker.test passed, and the gate that is
    // supposed to stop us fetching an arbitrary URL did nothing.
    //
    // The expected domain now comes from the catalog, which the sender cannot
    // choose. The probe slug here resolves to a real publication; the mail does
    // not come from it.
    await seedSource('realpublisher.test');
    await storeProbeMail(addr('realpublisher.test'), {
      From: 'hello@attacker.test',
      Subject: 'Confirm your subscription',
      TextBody: 'Confirm here: https://attacker.test/steal',
      HtmlBody: '<a href="https://attacker.test/steal">Confirm your subscription</a>',
      Headers: [],
    });
    const mail = await readProbeMail(prisma, { slug: probeSlugFor('realpublisher.test') });
    expect(mail[0].kind).not.toBe('CONFIRMATION');
    expect(mail[0].confirmUrl).toBeUndefined();
  });

  it('a forged edition cannot inflate the verified count', async () => {
    // List-Id and List-Unsubscribe are trivially forgeable, so header shape
    // alone would let anyone who learns a probe address mark a recipe verified
    // simply by mailing it. The sender has to be the publication we probed.
    await seedSource('genuine.test');
    await storeProbeMail(addr('genuine.test'), EDITION('spoofer.test'));
    const mail = await readProbeMail(prisma, { slug: probeSlugFor('genuine.test') });
    expect(mail[0].kind).toBe('OTHER');
    expect(mail[0].refusedBecause).toBe('sender_mismatch');
  });

  it('an unattributable slug fails closed', async () => {
    // No catalog row means no expected domain, so nothing can be confirmed.
    await storeProbeMail(
      'probe-signup+nosuchpublication@in.nevarroapp.com',
      CONFIRMATION('x.test'),
    );
    const mail = await readProbeMail(prisma, { slug: 'nosuchpublication' });
    expect(mail[0].kind).toBe('OTHER');
  });

  it('only reads probe-classified mail, never a reader edition', async () => {
    await prisma.rawInboundEmail.create({
      data: {
        receivedAt: new Date(),
        provider: 'cloudflare',
        deliveredTo: 'u-a1b2c3d4@in.nevarroapp.com',
        authVerdict: 'pass',
        classification: 'newsletter',
        rawPayload: EDITION('readers-publisher.test'),
      },
    });
    const mail = await readProbeMail(prisma, {});
    expect(mail.every((m) => m.deliveredTo.startsWith('probe-signup'))).toBe(true);
  });
});

describe('counting — two numbers, never merged', () => {
  it('reports verified and candidate counts separately', async () => {
    await prisma.signupRecipe.create({
      data: { domain: 'unproven-a.test', engine: 'http/1', steps: [], rung: 2 },
    });
    await prisma.signupRecipe.create({
      data: { domain: 'unproven-b.test', engine: 'http/1', steps: [], rung: 3 },
    });
    await seedSource('counted.test');
    await storeProbeMail(addr('counted.test'), EDITION('counted.test'));

    const summary = await summariseVerification(prisma);
    expect(summary.verified).toBeGreaterThan(0);
    expect(summary.candidates).toBeGreaterThan(0);
    // The whole point: they are distinct fields, and neither is a total.
    expect(Object.keys(summary)).toEqual(expect.arrayContaining(['verified', 'candidates']));
    expect(summary).not.toHaveProperty('total');
    expect(summary).not.toHaveProperty('coverage');
  });

  it('a delivered edition outranks a confirmation for the same publication', async () => {
    await seedSource('both.test');
    await storeProbeMail(addr('both.test'), CONFIRMATION('both.test'));
    await storeProbeMail(addr('both.test'), EDITION('both.test'));
    const summary = await summariseVerification(prisma);
    expect(summary.bySlug[probeSlugFor('both.test')].kind).toBe('EDITION');
  });

  it('mail that is neither does not count as verification', async () => {
    await storeProbeMail(addr('noise.test'), {
      From: 'someone@random.test',
      Subject: 'hello',
      TextBody: 'not a confirmation, not an edition',
      HtmlBody: '<p>hi</p>',
      Headers: [],
    });
    const summary = await summariseVerification(prisma);
    expect(summary.bySlug[probeSlugFor('noise.test')]).toBeUndefined();
  });
});

describe('verification upgrades a recipe; it never gates the handoff', () => {
  it('marks an unverified recipe verified when mail arrived', async () => {
    await prisma.signupRecipe.create({
      data: { domain: 'upgrade-me.test', engine: 'http/1', steps: [], rung: 2 },
    });
    expect(
      await markRecipeVerified(prisma, { domain: 'upgrade-me.test', outcome: 'EDITION' }),
    ).toBe(true);
    const after = await prisma.signupRecipe.findUnique({ where: { domain: 'upgrade-me.test' } });
    expect(after.verifiedAt).not.toBeNull();
    expect(after.verificationOutcome).toBe('EDITION');
    expect(after.consecutiveFailures).toBe(0);
  });

  it('never downgrades or re-stamps an already verified recipe', async () => {
    await prisma.signupRecipe.create({
      data: {
        domain: 'already.test',
        engine: 'http/1',
        steps: [],
        rung: 2,
        verifiedAt: new Date('2026-01-01'),
        verificationOutcome: 'EDITION',
      },
    });
    expect(
      await markRecipeVerified(prisma, { domain: 'already.test', outcome: 'CONFIRMATION' }),
    ).toBe(false);
    const after = await prisma.signupRecipe.findUnique({ where: { domain: 'already.test' } });
    expect(after.verifiedAt.toISOString()).toBe(new Date('2026-01-01').toISOString());
  });

  it('leaves an unverified recipe enabled and runnable', async () => {
    // Verification raises what we promise; it must not stop us trying, and it
    // must not stop a reader getting the honest handoff today.
    await prisma.signupRecipe.create({
      data: { domain: 'still-runnable.test', engine: 'http/1', steps: [], rung: 2 },
    });
    const r = await prisma.signupRecipe.findUnique({ where: { domain: 'still-runnable.test' } });
    expect(r.enabled).toBe(true);
    expect(r.verifiedAt).toBeNull();
  });
});
