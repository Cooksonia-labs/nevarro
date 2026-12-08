/**
 * Read-only evidence for the muted-variant rule (N1).
 *
 * `MUTED_VARIANTS` ships empty because the "1 Minute Morning Brew" variant does
 * not exist in the dev database — 0 subject matches, 0 raw inbound rows from the
 * sender, and 200 seeded editions with six synthetic subjects. Arming a rule
 * needs the real distinguishing header, and the only place that exists is
 * production.
 *
 * Run against production through Railway, so the credential stays inside its
 * tooling and never lands on disk:
 *
 *   railway run --service api -- npx tsx apps/api/scripts/morning-brew-evidence.ts
 *
 * **Every statement here is a SELECT.** It prints subjects, From headers and
 * List-IDs for one sending domain and nothing else — no addresses, no bodies, no
 * other publisher.
 */

import { PrismaClient } from '@prisma/client';

const DOMAIN = process.argv[2] ?? 'morningbrew.com';

async function main() {
  const prisma = new PrismaClient();
  try {
    const senders = await prisma.$queryRawUnsafe<
      { id: string; from_email: string; from_name: string | null }[]
    >(
      `SELECT id, from_email, from_name FROM newsletter_senders
       WHERE from_email ILIKE $1 ORDER BY from_email`,
      `%@%${DOMAIN}`,
    );
    console.log(`\n== senders on ${DOMAIN} ==`);
    for (const s of senders) console.log(`  ${s.from_email}  "${s.from_name ?? ''}"`);

    const subjects = await prisma.$queryRawUnsafe<{ n: bigint; subject: string }[]>(
      `SELECT count(*) AS n, i.subject
         FROM newsletter_issues i
         JOIN newsletter_senders s ON s.id = i.sender_id
        WHERE s.from_email ILIKE $1
        GROUP BY i.subject
        ORDER BY n DESC, i.subject
        LIMIT 60`,
      `%@%${DOMAIN}`,
    );
    console.log(`\n== distinct stored subjects (${subjects.length}) ==`);
    for (const r of subjects) console.log(`  ${String(r.n).padStart(4)}  ${r.subject}`);

    // The header that actually names a product. It is persisted nowhere but
    // inside `raw_inbound_emails.raw_payload`, so this is the only way to see it.
    const headers = await prisma.$queryRawUnsafe<
      {
        received_at: Date;
        from_hdr: string | null;
        subject: string | null;
        list_id: string | null;
      }[]
    >(
      `SELECT received_at,
              raw_payload->>'From'    AS from_hdr,
              raw_payload->>'Subject' AS subject,
              (SELECT h->>'Value' FROM jsonb_array_elements(raw_payload->'Headers') h
                WHERE h->>'Name' ILIKE 'List-ID' LIMIT 1) AS list_id
         FROM raw_inbound_emails
        WHERE raw_payload->>'From' ILIKE $1
        ORDER BY received_at DESC
        LIMIT 60`,
      `%${DOMAIN}%`,
    );
    console.log(`\n== raw inbound from ${DOMAIN} (${headers.length}) ==`);
    for (const h of headers) {
      console.log(
        `  ${h.received_at.toISOString()}\n     From:    ${h.from_hdr}\n     Subject: ${h.subject}\n     List-ID: ${h.list_id ?? '(none)'}`,
      );
    }

    console.log(`\n== totals ==`);
    const totals = await prisma.$queryRawUnsafe<{ raw: bigint; issues: bigint }[]>(
      `SELECT (SELECT count(*) FROM raw_inbound_emails) AS raw,
              (SELECT count(*) FROM newsletter_issues)  AS issues`,
    );
    console.log(`  raw_inbound_emails=${totals[0]!.raw}  newsletter_issues=${totals[0]!.issues}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
