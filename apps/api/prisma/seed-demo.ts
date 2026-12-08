import '../src/load-env.js'; // must be first: the R2_* config lives in .env, not the shell
import { randomBytes } from 'node:crypto';
import { PrismaClient, SubscriptionStatus, UserIssueEventType } from '@prisma/client';
import { buildAccountCreate } from '../src/services/accounts/account-service.js';
import { hashPassword } from '../src/utils/password.js';
import { assertDevOnlyDatabase } from '../src/utils/dev-only-guard.js';
import {
  createR2Signer,
  ensureBucket,
  type R2Config,
  type SignedUrlSigner,
} from '../src/services/r2.js';

const prisma = new PrismaClient();

function r2ConfigFromEnv(): R2Config {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, R2_ENDPOINT } =
    process.env;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET) {
    console.error(
      'missing R2_* env — seeded issues reference body objects, so object storage is required.\n' +
        'Set R2_ACCOUNT_ID / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_BUCKET (see .env.example).',
    );
    process.exit(1);
  }
  return {
    accountId: R2_ACCOUNT_ID,
    accessKeyId: R2_ACCESS_KEY_ID,
    secretAccessKey: R2_SECRET_ACCESS_KEY,
    bucket: R2_BUCKET,
    endpoint: R2_ENDPOINT,
  };
}

const TOTAL_ISSUES = 5_000;
const ISSUES_BATCH = 500;
const SENDERS: Array<{
  fromName: string;
  fromEmail: string;
  domain: string;
  category: string;
  costCents: number | null;
  frequency: string;
  folder: string | null;
  tags: string[];
}> = [
  {
    fromName: 'Stratechery',
    fromEmail: 'ben@stratechery.com',
    domain: 'stratechery.com',
    category: 'tech',
    costCents: 1500,
    frequency: 'daily',
    folder: 'work',
    tags: ['paid', 'tech'],
  },
  {
    fromName: 'Platformer',
    fromEmail: 'casey@platformer.news',
    domain: 'platformer.news',
    category: 'tech',
    costCents: 1000,
    frequency: 'weekly',
    folder: 'work',
    tags: ['paid', 'tech'],
  },
  {
    fromName: 'The Information',
    fromEmail: 'noreply@theinformation.com',
    domain: 'theinformation.com',
    category: 'tech',
    costCents: 4000,
    frequency: 'daily',
    folder: 'work',
    tags: ['paid'],
  },
  {
    fromName: "Lenny's Newsletter",
    fromEmail: 'lenny@substack.com',
    domain: 'substack.com',
    category: 'product',
    costCents: 1500,
    frequency: 'weekly',
    folder: 'work',
    tags: ['paid', 'product'],
  },
  {
    fromName: 'Not Boring',
    fromEmail: 'packy@notboring.co',
    domain: 'notboring.co',
    category: 'finance',
    costCents: 0,
    frequency: 'weekly',
    folder: 'reading',
    tags: ['free'],
  },
  {
    fromName: 'Money Stuff',
    fromEmail: 'mlevine@bloomberg.net',
    domain: 'bloomberg.net',
    category: 'finance',
    costCents: 0,
    frequency: 'daily',
    folder: 'reading',
    tags: ['free', 'finance'],
  },
  {
    fromName: 'Morning Brew',
    fromEmail: 'crew@morningbrew.com',
    domain: 'morningbrew.com',
    category: 'business',
    costCents: 0,
    frequency: 'daily',
    folder: null,
    tags: ['free'],
  },
  {
    fromName: 'TLDR',
    fromEmail: 'dan@tldrnewsletter.com',
    domain: 'tldrnewsletter.com',
    category: 'tech',
    costCents: 0,
    frequency: 'daily',
    folder: null,
    tags: ['free'],
  },
  {
    fromName: 'Hacker Newsletter',
    fromEmail: 'kale@hackernewsletter.com',
    domain: 'hackernewsletter.com',
    category: 'tech',
    costCents: 0,
    frequency: 'weekly',
    folder: 'reading',
    tags: ['free'],
  },
  {
    fromName: 'JavaScript Weekly',
    fromEmail: 'peter@cooperpress.com',
    domain: 'cooperpress.com',
    category: 'engineering',
    costCents: 0,
    frequency: 'weekly',
    folder: 'work',
    tags: ['free', 'engineering'],
  },
  {
    fromName: 'Node Weekly',
    fromEmail: 'peter@cooperpress.com',
    domain: 'cooperpress.com',
    category: 'engineering',
    costCents: 0,
    frequency: 'weekly',
    folder: 'work',
    tags: ['free', 'engineering'],
  },
  {
    fromName: 'React Newsletter',
    fromEmail: 'team@reactnewsletter.com',
    domain: 'reactnewsletter.com',
    category: 'engineering',
    costCents: 0,
    frequency: 'weekly',
    folder: 'work',
    tags: ['free', 'engineering'],
  },
  {
    fromName: 'CSS Weekly',
    fromEmail: 'zoran@cssweekly.com',
    domain: 'cssweekly.com',
    category: 'engineering',
    costCents: 0,
    frequency: 'weekly',
    folder: 'reading',
    tags: ['free'],
  },
  {
    fromName: 'Pragmatic Engineer',
    fromEmail: 'gergely@pragmaticengineer.com',
    domain: 'pragmaticengineer.com',
    category: 'engineering',
    costCents: 1500,
    frequency: 'weekly',
    folder: 'work',
    tags: ['paid', 'engineering'],
  },
  {
    fromName: 'Big Technology',
    fromEmail: 'alex@bigtechnology.com',
    domain: 'bigtechnology.com',
    category: 'tech',
    costCents: 750,
    frequency: 'weekly',
    folder: 'reading',
    tags: ['paid'],
  },
  {
    fromName: 'The Hustle',
    fromEmail: 'hello@thehustle.co',
    domain: 'thehustle.co',
    category: 'business',
    costCents: 0,
    frequency: 'daily',
    folder: null,
    tags: ['free'],
  },
  {
    fromName: 'Axios Pro Rata',
    fromEmail: 'dan@axios.com',
    domain: 'axios.com',
    category: 'finance',
    costCents: 0,
    frequency: 'daily',
    folder: 'reading',
    tags: ['free'],
  },
  {
    fromName: 'Defector',
    fromEmail: 'newsletter@defector.com',
    domain: 'defector.com',
    category: 'sports',
    costCents: 800,
    frequency: 'weekly',
    folder: 'fun',
    tags: ['paid'],
  },
  {
    fromName: 'Garbage Day',
    fromEmail: 'ryan@garbageday.email',
    domain: 'garbageday.email',
    category: 'culture',
    costCents: 500,
    frequency: 'weekly',
    folder: 'fun',
    tags: ['paid'],
  },
  {
    fromName: 'The Browser',
    fromEmail: 'caroline@thebrowser.com',
    domain: 'thebrowser.com',
    category: 'culture',
    costCents: 833,
    frequency: 'daily',
    folder: 'reading',
    tags: ['paid'],
  },
  {
    fromName: 'Astral Codex Ten',
    fromEmail: 'scott@astralcodexten.substack.com',
    domain: 'substack.com',
    category: 'culture',
    costCents: 0,
    frequency: 'weekly',
    folder: 'reading',
    tags: ['free'],
  },
  {
    fromName: 'The Diff',
    fromEmail: 'byrne@diff.substack.com',
    domain: 'substack.com',
    category: 'finance',
    costCents: 2500,
    frequency: 'daily',
    folder: 'work',
    tags: ['paid', 'finance'],
  },
  {
    fromName: 'Bits about Money',
    fromEmail: 'patio11@kalzumeus.com',
    domain: 'kalzumeus.com',
    category: 'finance',
    costCents: 0,
    frequency: 'weekly',
    folder: 'reading',
    tags: ['free'],
  },
  {
    fromName: 'Acquired',
    fromEmail: 'team@acquired.fm',
    domain: 'acquired.fm',
    category: 'business',
    costCents: 0,
    frequency: 'weekly',
    folder: 'reading',
    tags: ['free'],
  },
  {
    fromName: 'Marginal Revolution',
    fromEmail: 'tyler@marginalrevolution.com',
    domain: 'marginalrevolution.com',
    category: 'economics',
    costCents: 0,
    frequency: 'daily',
    folder: null,
    tags: ['free'],
  },
];

const SUBJECT_TEMPLATES = [
  'Why {topic} keeps winning',
  'The hidden cost of {topic}',
  'A short note on {topic}',
  '{topic}: an autopsy',
  'What {topic} teaches us about scale',
  "{topic} is broken — here's the fix",
  'Five lessons from {topic}',
  'The case for {topic} in 2026',
  '{topic} is overrated',
  'Inside the {topic} pivot',
  '{topic}, briefly',
  "You probably haven't thought about {topic}",
  'A defense of {topic}',
  '{topic}: a deep dive',
  'How {topic} actually works',
];

// Topic pools keyed by NewsletterSender.category so a finance daily never
// runs a "cold-start RAG" headline. Unknown categories fall back to `general`.
const TOPICS_BY_CATEGORY: Record<string, string[]> = {
  tech: [
    'platform shifts',
    'AI tooling',
    'browser extensions',
    'developer relations',
    'data residency',
    'app store fees',
    'chip supply',
  ],
  engineering: [
    'edge inference',
    'pull requests',
    'cold-start RAG',
    'fanout writes',
    'durable executions',
    'queue depth',
    'cache invalidation',
    'monorepos',
    'serverless egress',
    'rate limits',
    'event sourcing',
    'engineering ladders',
  ],
  product: [
    'B2B onboarding',
    'pricing pages',
    'cohort retention',
    'activation funnels',
    'feature flags',
    'roadmap reviews',
  ],
  finance: [
    'subscription economics',
    'creator economics',
    'open-core licensing',
    'venture secondaries',
    'buyback math',
    'index fund flows',
    'rate cuts',
  ],
  business: [
    'B2B onboarding',
    'retail margins',
    'franchise economics',
    'supply chains',
    'quarterly earnings',
    'return-to-office',
  ],
  sports: [
    'the transfer window',
    'salary caps',
    'relegation math',
    'the draft lottery',
    'sports gambling',
    'stadium subsidies',
  ],
  culture: [
    'group chats',
    'streaming bundles',
    'internet nostalgia',
    'parasocial media',
    'fandom economies',
    'side projects',
  ],
  economics: [
    'housing supply',
    'trade policy',
    'labor markets',
    'congestion pricing',
    'immigration economics',
    'productivity statistics',
  ],
  general: ['side projects', 'pricing pages', 'platform shifts', 'cohort retention'],
};

function topicsFor(category: string): string[] {
  return TOPICS_BY_CATEGORY[category] ?? TOPICS_BY_CATEGORY.general!;
}

const SNIPPETS = [
  'A surprisingly large number of teams I talk to are getting this wrong, and the cost compounds quietly.',
  "Three weeks ago I argued that this was a temporary blip. I was wrong, and here's why.",
  "The story you've been told is roughly half the picture. The other half is more interesting.",
  'I spent the weekend running the numbers, and the answer surprised me.',
  'If you only read one thing this week about this space, make it this.',
  "A quick note on a small but real shift I've been watching.",
  "Most coverage frames this as a binary. It isn't.",
  "There are two charts in this email. The first will be obvious. The second won't.",
  "I've had this draft sitting around for months. Time to ship it.",
  "A reader asked me a question that I couldn't answer cleanly. So I went and found out.",
];

function pick<T>(arr: T[], seed: number): T {
  return arr[seed % arr.length]!;
}

function shortId(): string {
  return randomBytes(4).toString('hex');
}

const BODY_PARAGRAPHS = [
  'Start with the part everyone skips: the baseline. Before {topic} changed anything, the default was slow, manual, and mostly invisible — which is exactly why nobody measured it.',
  'The numbers tell a cleaner story. Over the last four quarters the gap widened steadily, and the teams that noticed early are now operating with a structural advantage.',
  'There is a counterargument worth taking seriously: that {topic} is a repackaging of an old idea with better marketing. Partly true. But the constraint that killed the old idea is gone.',
  'What surprised me most in reporting this out was how few people agree on the definition. Ask five operators what {topic} means and you get five confident, incompatible answers.',
  'The second-order effects are where it gets interesting. Once the obvious wins are taken, the pressure moves downstream — budgets, hiring, and eventually the org chart itself.',
  'If you are trying to act on this, the playbook is short: instrument first, change one variable, and resist the urge to declare victory off a single good week.',
  'My honest take: the hype curve is ahead of the deployment curve, but not by as much as the skeptics claim. Twelve months from now this will look obvious in retrospect.',
];

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function bodyHtmlFor(input: {
  subject: string;
  snippet: string;
  topic: string;
  senderName: string;
  idx: number;
}): string {
  const { subject, snippet, topic, senderName, idx } = input;
  const paras: string[] = [];
  const count = 4 + (idx % 3);
  for (let p = 0; p < count; p++) {
    paras.push(
      `<p>${escapeHtml(pick(BODY_PARAGRAPHS, idx * 7 + p).replace('{topic}', topic))}</p>`,
    );
  }
  const mid = Math.floor(paras.length / 2);
  paras.splice(mid, 0, `<h2>Where ${escapeHtml(topic)} goes from here</h2>`);
  return [
    `<h1>${escapeHtml(subject)}</h1>`,
    `<p><em>${escapeHtml(snippet)}</em></p>`,
    ...paras,
    `<p>— ${escapeHtml(senderName)}</p>`,
  ].join('\n');
}

async function uploadBodies(
  signer: SignedUrlSigner,
  items: Array<{ key: string; html: string }>,
  concurrency = 24,
): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next++]!;
        await signer.putObject(item.key, item.html, 'text/html; charset=utf-8');
      }
    }),
  );
}

async function main(): Promise<void> {
  // Before anything reads env, opens a connection, or writes a row. The
  // password below has a public fallback, so "which database is this?" has to
  // be answered first, not discovered afterwards.
  assertDevOnlyDatabase();

  const email = process.env.SEED_DEMO_EMAIL ?? 'demo@nevarroapp.com';
  const password = process.env.SEED_DEMO_PASSWORD ?? 'demo-password-1234';

  console.log(`seeding demo user ${email} with ${TOTAL_ISSUES} issues…`);
  const r2Config = r2ConfigFromEnv();
  if (r2Config.endpoint) await ensureBucket(r2Config, { logger: console });
  const signer = createR2Signer(r2Config);
  const passwordHash = await hashPassword(password);

  const inboundAddress = `u-${shortId()}@in.nevarroapp.com`;
  const user = await prisma.user.upsert({
    where: { email },
    update: {},
    create: {
      email,
      passwordHash,
      account: buildAccountCreate(inboundAddress),
      onboardingStep: 3,
    },
  });

  const senderRecords = [];
  for (const s of SENDERS) {
    const sender = await prisma.newsletterSender.upsert({
      where: { fromEmail: s.fromEmail },
      update: {
        fromName: s.fromName,
        domain: s.domain,
        category: s.category,
        costCents: s.costCents,
        frequency: s.frequency,
      },
      create: {
        fromName: s.fromName,
        fromEmail: s.fromEmail,
        domain: s.domain,
        category: s.category,
        costCents: s.costCents,
        frequency: s.frequency,
      },
    });
    senderRecords.push({ ...s, id: sender.id });
  }

  for (const s of senderRecords) {
    await prisma.subscription.upsert({
      where: { userId_senderId: { userId: user.id, senderId: s.id } },
      update: { folder: s.folder, tags: s.tags },
      create: {
        userId: user.id,
        senderId: s.id,
        status: SubscriptionStatus.ACTIVE,
        folder: s.folder,
        tags: s.tags,
      },
    });
  }

  await prisma.userIssueEvent.deleteMany({ where: { userId: user.id } });
  await prisma.newsletterIssue.deleteMany({
    where: { senderId: { in: senderRecords.map((s) => s.id) } },
  });

  const now = Date.now();
  const TWO_YEARS_MS = 1000 * 60 * 60 * 24 * 365 * 2;

  let createdIssueIds: string[] = [];
  for (let batch = 0; batch < TOTAL_ISSUES; batch += ISSUES_BATCH) {
    const rows = [];
    const bodies: Array<{ key: string; html: string }> = [];
    for (let i = 0; i < ISSUES_BATCH && batch + i < TOTAL_ISSUES; i++) {
      const idx = batch + i;
      const sender = senderRecords[idx % senderRecords.length]!;
      const subjectTpl = pick(SUBJECT_TEMPLATES, idx * 13 + 7);
      const topic = pick(topicsFor(sender.category), idx * 17 + 3);
      const snippet = pick(SNIPPETS, idx * 23 + 5);
      const subject = subjectTpl.replace('{topic}', topic);
      const ageMs = (idx / TOTAL_ISSUES) * TWO_YEARS_MS + (idx % 7) * 60 * 1000;
      const htmlStorageKey = `seed/${sender.id}/${idx}`;
      bodies.push({
        key: htmlStorageKey,
        html: bodyHtmlFor({ subject, snippet, topic, senderName: sender.fromName, idx }),
      });
      rows.push({
        senderId: sender.id,
        subject,
        snippet,
        htmlStorageKey,
        readTimeSeconds: 60 + (idx % 12) * 30,
        receivedAt: new Date(now - ageMs),
      });
    }
    // Upload before insert so a storage failure never strands rows whose
    // bodies 404 in the reader (same ordering as the welcome-issue seed).
    await uploadBodies(signer, bodies);
    await prisma.newsletterIssue.createMany({ data: rows });
    const inserted = await prisma.newsletterIssue.findMany({
      where: {
        senderId: { in: senderRecords.map((s) => s.id) },
        htmlStorageKey: { in: rows.map((r) => r.htmlStorageKey) },
      },
      select: { id: true },
    });
    createdIssueIds = createdIssueIds.concat(inserted.map((r) => r.id));
    process.stdout.write('.');
  }
  process.stdout.write('\n');

  const eventRows: {
    userId: string;
    issueId: string;
    eventType: UserIssueEventType;
    occurredAt: Date;
    readingSeconds?: number;
  }[] = [];
  for (let i = 0; i < createdIssueIds.length; i++) {
    const id = createdIssueIds[i]!;
    if (i % 11 === 0)
      eventRows.push({
        userId: user.id,
        issueId: id,
        eventType: UserIssueEventType.SAVED,
        occurredAt: new Date(),
      });
    if (i % 13 === 0)
      eventRows.push({
        userId: user.id,
        issueId: id,
        eventType: UserIssueEventType.READ,
        occurredAt: new Date(),
        // Deterministic 1.5–9.5 min so read-time stats (avg read time,
        // per-sender reading totals) render real values instead of 0s.
        readingSeconds: 90 + ((i * 137) % 480),
      });
    if (i % 31 === 0)
      eventRows.push({
        userId: user.id,
        issueId: id,
        eventType: UserIssueEventType.SNOOZED,
        occurredAt: new Date(),
      });
    if (i % 41 === 0)
      eventRows.push({
        userId: user.id,
        issueId: id,
        eventType: UserIssueEventType.ARCHIVED,
        occurredAt: new Date(),
      });
  }
  for (let i = 0; i < eventRows.length; i += 1000) {
    await prisma.userIssueEvent.createMany({ data: eventRows.slice(i, i + 1000) });
  }

  console.log(
    `seeded ${createdIssueIds.length} issues, ${eventRows.length} events for ${user.email}`,
  );
  console.log(`login: ${email} / ${password}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => {
    void prisma.$disconnect();
  });
