import '../src/load-env.js'; // must be first: DATABASE_URL lives in .env, not the shell
import { pino } from 'pino';
import { loadConfig } from '../src/config.js';
import { createPrismaClient } from '../src/db.js';
import { disableAccount, reenableAccount } from '../src/services/accounts/account-service.js';

/**
 * Suspend or re-enable inbound mail for one account.
 *
 * `disableAccount` shipped for abuse handling that has no surface — no route, no
 * script, no UI — so suspending an account meant a REPL against production.
 * This is the operator surface. `reenableAccount` is new in the same change:
 * suspension without an inverse is a one-way door, and every address the
 * account holds keeps its reservation, so restoring service is only a status
 * flip.
 *
 * READ THIS BEFORE RELYING ON IT — suspension does less than its name implies
 * under the shipped default.
 *
 * `resolveAccountFromRecipient` skips any account whose status is not ACTIVE,
 * so a suspended account resolves to nothing. What that *does* depends entirely
 * on `INGEST_MODE`:
 *
 *   - `forwarding`: the edition is marked `discard` / `no-matching-user` and
 *     dropped. Suspension works as advertised. Note the mail is discarded, not
 *     queued — a suspension costs the reader those editions permanently.
 *   - `master` (**the default**): resolution is attribution only. The edition is
 *     still stored once globally and still fanned out to every ACTIVE
 *     `Subscription`, which is what actually decides delivery. A suspended
 *     account keeps receiving everything it was already subscribed to; all that
 *     changes is that a *new* subscription is no longer auto-created from the
 *     envelope, and the attribution tier logs as `sender` instead of `account`.
 *
 * So under the default config this is an attribution and enrolment switch, not
 * a delivery kill switch. Cutting delivery today means acting on the
 * subscription rows. Recorded in `followups/account-entity-loose-ends.md`.
 *
 * Dry run by default; --commit writes.
 *
 * Usage:
 *   pnpm --filter @nevarro/api account-status -- --email someone@example.com
 *   pnpm --filter @nevarro/api account-status -- --email someone@example.com --suspend --commit
 *   pnpm --filter @nevarro/api account-status -- --email someone@example.com --enable --commit
 */

interface Args {
  email: string | null;
  userId: string | null;
  action: 'suspend' | 'enable' | null;
  commit: boolean;
}

function parseArgs(argv: string[]): Args {
  const get = (name: string): string | null => {
    const i = argv.indexOf(`--${name}`);
    return i !== -1 && argv[i + 1] ? (argv[i + 1] as string) : null;
  };

  const email = get('email');
  const userId = get('user-id');
  if (!email && !userId) throw new Error('one of --email or --user-id is required');
  if (email && userId) throw new Error('pass --email or --user-id, not both');

  const suspend = argv.includes('--suspend');
  const enable = argv.includes('--enable');
  if (suspend && enable) throw new Error('pass --suspend or --enable, not both');

  return {
    email,
    userId,
    action: suspend ? 'suspend' : enable ? 'enable' : null,
    commit: argv.includes('--commit'),
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  loadConfig();
  const logger = pino({ name: 'nevarro-account-status' });
  const prisma = createPrismaClient();

  try {
    const user = await prisma.user.findFirst({
      where: args.userId ? { id: args.userId } : { email: args.email!.trim().toLowerCase() },
      select: { id: true, email: true },
    });
    if (!user) throw new Error(`no user matching ${args.email ?? args.userId}`);

    const account = await prisma.account.findUnique({
      where: { userId: user.id },
      select: { publicId: true, status: true, disabledAt: true },
    });
    if (!account) throw new Error(`user ${user.id} has no account row`);

    console.log(`user     ${user.email} (${user.id})`);
    console.log(`account  ${account.publicId}`);
    console.log(`status   ${account.status}`);
    console.log(`disabled ${account.disabledAt?.toISOString() ?? '—'}`);

    if (!args.action) {
      console.log(
        '\nNo action requested. Pass --suspend or --enable (plus --commit) to change it.',
      );
      return;
    }

    const target = args.action === 'suspend' ? 'SUSPENDED' : 'ACTIVE';
    if (account.status === target) {
      console.log(`\nAlready ${target} — nothing to do.`);
      return;
    }

    if (!args.commit) {
      console.log(`\nDRY RUN — would set status ${account.status} -> ${target}.`);
      console.log('Re-run with --commit to apply.');
      return;
    }

    if (args.action === 'suspend') {
      await disableAccount(prisma, user.id);
    } else {
      await reenableAccount(prisma, user.id);
    }

    logger.info({ userId: user.id, from: account.status, to: target }, 'account status changed');
    console.log(`\nstatus   ${account.status} -> ${target}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
