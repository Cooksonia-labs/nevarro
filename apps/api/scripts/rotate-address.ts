import '../src/load-env.js'; // must be first: DATABASE_URL lives in .env, not the shell
import { pino } from 'pino';
import { loadConfig } from '../src/config.js';
import { createPrismaClient } from '../src/db.js';
import {
  ADDRESS_GRACE_DAYS,
  getRotationStatus,
  rotateInboundAddress,
  RotationWindowOpenError,
} from '../src/services/accounts/account-service.js';

/**
 * Rotate one account's inbound address, retiring the current one into a grace
 * window during which both keep accepting mail.
 *
 * `rotateInboundAddress` shipped tested but uncalled — no route, no script, no
 * UI — so rotating an address meant opening a REPL against production. A route
 * needs a product decision first (the address is deliberately not user-visible,
 * see `followups/account-entity-loose-ends.md`), but an operator needs *some*
 * way to run this, and a script is the honest shape for something invoked by a
 * human a handful of times a year.
 *
 * Dry run by default: prints the current address and what rotation would do,
 * writes nothing. Pass --commit to actually rotate.
 *
 * Rotation is NOT reversible. The old address enters its grace window and the
 * new one is minted from a ledger that never re-issues, so there is no "undo"
 * — the most you can do is rotate again, which stacks a second live address.
 * That is why --commit exists and why an open window refuses by default.
 *
 * Usage:
 *   pnpm --filter @nevarro/api rotate-address -- --email someone@example.com
 *   pnpm --filter @nevarro/api rotate-address -- --email someone@example.com --commit
 *   pnpm --filter @nevarro/api rotate-address -- --user-id ckxyz... --grace-days 30 --commit
 *   pnpm --filter @nevarro/api rotate-address -- --email someone@example.com --commit --force
 */

interface Args {
  email: string | null;
  userId: string | null;
  graceDays: number;
  commit: boolean;
  force: boolean;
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

  const graceRaw = get('grace-days');
  const graceDays = graceRaw === null ? ADDRESS_GRACE_DAYS : Number(graceRaw);
  if (!Number.isFinite(graceDays) || graceDays <= 0) {
    throw new Error(`--grace-days must be a positive number, got ${graceRaw}`);
  }

  return {
    email,
    userId,
    graceDays,
    commit: argv.includes('--commit'),
    force: argv.includes('--force'),
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const config = loadConfig();
  const logger = pino({ name: 'nevarro-rotate-address' });
  const prisma = createPrismaClient();

  try {
    const user = await prisma.user.findFirst({
      where: args.userId ? { id: args.userId } : { email: args.email!.trim().toLowerCase() },
      select: { id: true, email: true },
    });
    if (!user) throw new Error(`no user matching ${args.email ?? args.userId}`);

    const addresses = await prisma.accountAddress.findMany({
      where: { account: { userId: user.id } },
      select: { address: true, isPrimary: true, retiredAt: true, graceUntil: true },
      orderBy: { createdAt: 'asc' },
    });
    const status = await getRotationStatus(prisma, user.id);

    console.log(`user     ${user.email} (${user.id})`);
    console.log(`current  ${addresses.find((a) => a.isPrimary)?.address ?? '(none)'}`);
    console.log(`rotated  ${status.rotatedAt?.toISOString() ?? 'never'}`);
    console.log(
      `ledger   ${addresses.length} address(es), ${status.openWindows.length} still routing`,
    );
    for (const window of status.openWindows) {
      console.log(`  open   ${window.address} until ${window.graceUntil?.toISOString()}`);
    }

    if (!args.commit) {
      console.log(
        `\nDRY RUN — would mint a new primary on ${config.INBOUND_DOMAIN} and retire the ` +
          `current one for ${args.graceDays} days. Re-run with --commit to do it.`,
      );
      return;
    }

    const next = await rotateInboundAddress(prisma, user.id, config.INBOUND_DOMAIN, {
      graceDays: args.graceDays,
      force: args.force,
    });

    logger.info(
      { userId: user.id, graceDays: args.graceDays, forced: args.force },
      'rotated inbound address',
    );
    console.log(`\nrotated  new primary ${next}`);
    console.log(`         previous address keeps routing for ${args.graceDays} days`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  if (err instanceof RotationWindowOpenError) {
    // Expected refusal, not a crash — print the reason without a stack, and say
    // exactly which flag overrides it.
    console.error(`refused: ${err.message}`);
    console.error('Re-run with --force if stacking another live address is what you want.');
    process.exit(2);
  }
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
