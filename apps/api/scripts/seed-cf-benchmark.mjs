/**
 * Seed a synthetic interaction table for the CF matrix benchmark.
 * Idempotent-ish: truncates the tables it owns first.
 *
 * Usage: DATABASE_URL=... node seed-cf.mjs <users> <sendersPerUser>
 */
import { PrismaClient } from '@prisma/client';

const USERS = Number(process.argv[2] ?? 5000);
const SENDERS_PER_USER = Number(process.argv[3] ?? 10);
const SENDER_POOL = 600;

const prisma = new PrismaClient();

async function main() {
  await prisma.$executeRawUnsafe(`
    TRUNCATE user_issue_events, newsletter_issues, subscriptions,
             newsletter_senders, user_interaction_vectors, users RESTART IDENTITY CASCADE
  `);

  // Senders + one issue each: the aggregate joins events -> issues -> sender.
  const senders = Array.from({ length: SENDER_POOL }, (_, i) => ({
    id: `snd_${String(i).padStart(5, '0')}`,
    fromEmail: `s${i}@example.com`,
    fromName: `Sender ${i}`,
    domain: 'example.com',
  }));
  await prisma.newsletterSender.createMany({ data: senders });

  await prisma.newsletterIssue.createMany({
    data: senders.map((s, i) => ({
      id: `iss_${String(i).padStart(5, '0')}`,
      senderId: s.id,
      subject: `Issue ${i}`,
      htmlStorageKey: `bench/${i}.html`,
      receivedAt: new Date(),
    })),
  });

  const users = Array.from({ length: USERS }, (_, i) => ({
    id: `usr_${String(i).padStart(7, '0')}`,
    email: `u${i}@example.com`,
    passwordHash: 'x',
  }));
  for (let i = 0; i < users.length; i += 5000) {
    await prisma.user.createMany({ data: users.slice(i, i + 5000) });
  }

  const TYPES = ['OPENED', 'READ', 'SAVED', 'SHARED'];
  let events = [];
  let total = 0;
  for (let u = 0; u < USERS; u += 1) {
    for (let k = 0; k < SENDERS_PER_USER; k += 1) {
      const s = (u * 7 + k * 13) % SENDER_POOL;
      events.push({
        userId: `usr_${String(u).padStart(7, '0')}`,
        issueId: `iss_${String(s).padStart(5, '0')}`,
        eventType: TYPES[(u + k) % TYPES.length],
        readingSeconds: 45,
        occurredAt: new Date(),
      });
    }
    if (events.length >= 10_000) {
      await prisma.userIssueEvent.createMany({ data: events });
      total += events.length;
      events = [];
    }
  }
  if (events.length) {
    await prisma.userIssueEvent.createMany({ data: events });
    total += events.length;
  }

  console.log(`seeded ${USERS} users, ${SENDER_POOL} senders, ${total} events`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
