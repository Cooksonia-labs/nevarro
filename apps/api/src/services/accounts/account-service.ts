import type { Prisma, PrismaClient } from '@prisma/client';
import { customAlphabet } from 'nanoid';
import { formatInboundAddress, generateAddressToken } from './inbound-address.js';

/**
 * Opaque external identifier for an account.
 *
 * Prefixed and hex-shaped so it is recognisable in a log line or a support
 * ticket, and deliberately not the primary key: nothing foreign-keys to
 * `publicId`, so quoting one somewhere it can be read leaks no graph. The
 * shape matches what the backfill migration minted for pre-existing users.
 */
const PUBLIC_ID_PREFIX = 'acc_';
const generatePublicIdSuffix = customAlphabet('0123456789abcdef', 32);

export function generateAccountPublicId(): string {
  return `${PUBLIC_ID_PREFIX}${generatePublicIdSuffix()}`;
}

/**
 * The nested-create payload that gives a brand-new user their account and its
 * first inbound address.
 *
 * Returned as data rather than executed so the caller can inline it into the
 * `prisma.user.create` that makes the user — one statement, one transaction.
 * Creating the account in a second round trip would leave a window where a
 * user exists with no account, and every account read downstream would have to
 * be written defensively against a case that should be impossible.
 *
 * There are three signup paths (password, Google, Apple) and they must not
 * drift, which is the other reason this lives in one place.
 */
export function buildAccountCreate(
  inboundAddress: string,
): Prisma.AccountCreateNestedOneWithoutUserInput {
  return {
    create: {
      publicId: generateAccountPublicId(),
      addresses: {
        create: {
          address: inboundAddress,
          isPrimary: true,
        },
      },
    },
  };
}

/**
 * The account's current inbound address, or null if it has none.
 *
 * Null is reachable only for a row that predates this table or was hand-edited;
 * every code path that creates an account also creates its primary address.
 */
export async function getAccountEmail(
  prisma: PrismaClient,
  userId: string,
): Promise<string | null> {
  const address = await prisma.accountAddress.findFirst({
    where: { isPrimary: true, account: { userId } },
    select: { address: true },
  });
  return address?.address ?? null;
}

const MAX_MINT_ATTEMPTS = 5;

/**
 * Mint an address no account has ever held.
 *
 * The collision check reads `account_addresses`, which is the *reservation*
 * ledger — it includes retired addresses and the tombstones of deleted
 * accounts. Checking live accounts instead would eventually re-issue an
 * address a publisher is still mailing, delivering someone's newsletter to a
 * stranger. That reservation is the entire reason the table is append-only, so
 * this is the query that makes it mean something.
 */
export async function mintInboundAddress(prisma: PrismaClient, domain: string): Promise<string> {
  for (let attempt = 0; attempt < MAX_MINT_ATTEMPTS; attempt++) {
    const candidate = formatInboundAddress(generateAddressToken(), domain);
    const taken = await prisma.accountAddress.findUnique({
      where: { address: candidate },
      select: { id: true },
    });
    if (!taken) return candidate;
  }
  throw new Error(`failed to mint a unique inbound address after ${MAX_MINT_ATTEMPTS} attempts`);
}

/**
 * How long a rotated-out address keeps accepting mail.
 *
 * Newsletter cadence is weekly-to-monthly, so a short window would quietly
 * drop editions from any publisher the user forgot to re-point. Rotation is
 * rare; a generous window costs nothing.
 */
export const ADDRESS_GRACE_DAYS = 90;

/** A retired address that is still routing, and when it stops. */
export interface OpenGraceWindow {
  address: string;
  retiredAt: Date;
  graceUntil: Date | null;
}

export interface RotationStatus {
  /** The most recent rotation, or null if the account has never rotated. */
  rotatedAt: Date | null;
  /**
   * Retired addresses still inside their grace window, newest first. Every one
   * of these is concurrently routing mail to this account right now.
   */
  openWindows: OpenGraceWindow[];
}

/**
 * What rotating again would actually mean for this account.
 *
 * `Account.rotatedAt` was written by the function below and read by nothing, so
 * "you rotated three days ago" was unanswerable without a REPL. The ledger is
 * append-only and `rotateInboundAddress` only retires the *current* primary, so
 * nothing stops a second rotation from stacking another concurrently-routing
 * address on top of the first — this is what makes that visible.
 */
export async function getRotationStatus(
  prisma: PrismaClient,
  userId: string,
  now: Date = new Date(),
): Promise<RotationStatus> {
  const account = await prisma.account.findUnique({
    where: { userId },
    select: { id: true, rotatedAt: true },
  });
  if (!account) throw new Error(`no account for user ${userId}`);

  const retired = await prisma.accountAddress.findMany({
    where: { accountId: account.id, retiredAt: { not: null } },
    select: { address: true, retiredAt: true, graceUntil: true },
    orderBy: { retiredAt: 'desc' },
  });

  return {
    rotatedAt: account.rotatedAt,
    // A null `graceUntil` reads as already-expired, matching how
    // `resolve-account.ts` decides whether a retired row still routes.
    openWindows: retired
      .filter((row) => row.graceUntil !== null && row.graceUntil.getTime() > now.getTime())
      .map((row) => ({
        address: row.address,
        retiredAt: row.retiredAt as Date,
        graceUntil: row.graceUntil,
      })),
  };
}

/** Thrown when rotating would stack a second live address on an open window. */
export class RotationWindowOpenError extends Error {
  constructor(readonly status: RotationStatus) {
    const count = status.openWindows.length;
    super(
      `account already has ${count} retired address${count === 1 ? '' : 'es'} still inside ` +
        `the grace window (earliest expiry ${
          status.openWindows.map((w) => w.graceUntil?.toISOString()).sort()[0]
        }). Rotating again would leave them all routing at once. ` +
        'Pass force to do it anyway.',
    );
    this.name = 'RotationWindowOpenError';
  }
}

/**
 * Issue a new inbound address, retiring the current one into its grace window.
 *
 * Both writes happen in one transaction: the partial unique index permits only
 * one primary per account, so retiring and minting must not be separable.
 *
 * Refuses by default when a previous rotation is still inside its window.
 * Nothing breaks if you force it — the ledger holds any number of retired rows
 * — but every one of them keeps accepting mail until its own `graceUntil`, so
 * an operator rotating twice in a week silently widens the surface they were
 * trying to narrow. `force` makes that a decision rather than an accident.
 *
 * Existing `Subscription.ingestAddress` aliases are deliberately left alone.
 * They are derived from the old base and keep working, because routing matches
 * the stored alias literally rather than re-deriving it — and publishers hold
 * those aliases, so rewriting them would break exactly what rotation is trying
 * to preserve.
 */
export async function rotateInboundAddress(
  prisma: PrismaClient,
  userId: string,
  domain: string,
  opts: { graceDays?: number; now?: Date; force?: boolean } = {},
): Promise<string> {
  const now = opts.now ?? new Date();
  const graceUntil = new Date(
    now.getTime() + (opts.graceDays ?? ADDRESS_GRACE_DAYS) * 24 * 60 * 60 * 1000,
  );

  const account = await prisma.account.findUnique({
    where: { userId },
    select: { id: true },
  });
  if (!account) throw new Error(`no account for user ${userId}`);

  if (!opts.force) {
    const status = await getRotationStatus(prisma, userId, now);
    if (status.openWindows.length > 0) throw new RotationWindowOpenError(status);
  }

  const next = await mintInboundAddress(prisma, domain);

  await prisma.$transaction([
    prisma.accountAddress.updateMany({
      where: { accountId: account.id, isPrimary: true },
      data: { isPrimary: false, retiredAt: now, graceUntil },
    }),
    prisma.accountAddress.create({
      data: { accountId: account.id, address: next, isPrimary: true },
    }),
    prisma.account.update({ where: { id: account.id }, data: { rotatedAt: now } }),
  ]);

  return next;
}

/**
 * Stop accepting inbound mail for an account without touching its login.
 *
 * The address rows are left in place: they stay reserved, and re-enabling is a
 * status flip rather than a re-mint.
 */
export async function disableAccount(prisma: PrismaClient, userId: string): Promise<void> {
  await prisma.account.update({
    where: { userId },
    data: { status: 'SUSPENDED', disabledAt: new Date() },
  });
}

/**
 * The inverse of `disableAccount` — start accepting inbound mail again.
 *
 * `disableAccount` shipped without one, which made suspension a one-way door
 * outside a REPL: every address the account holds keeps its reservation, so the
 * only thing standing between a suspended account and a working one is this
 * status flip. `disabledAt` is cleared rather than kept as history — the column
 * means "since when is this off", and it is read as a live flag by nothing
 * else, so leaving a stale timestamp on an ACTIVE row would only mislead.
 */
export async function reenableAccount(prisma: PrismaClient, userId: string): Promise<void> {
  await prisma.account.update({
    where: { userId },
    data: { status: 'ACTIVE', disabledAt: null },
  });
}
