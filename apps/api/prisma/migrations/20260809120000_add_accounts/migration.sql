-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'CLOSED');

-- CreateTable
CREATE TABLE "accounts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "public_id" TEXT NOT NULL,
    "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "rotated_at" TIMESTAMP(3),
    "disabled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
-- `address` is CITEXT so the unique index itself is case-insensitive. Mail
-- addresses are matched case-insensitively, and doing it in the column type
-- means no call site can forget to.
--
-- `account_id` is NULLABLE, ON DELETE SET NULL, deliberately. This table is an
-- address *reservation* ledger, not just history: `DELETE /auth/me` hard-deletes
-- the user row, and a cascade here would drop the address and let it be minted
-- again for a different account while a publisher is still mailing it — their
-- newsletter would land in a stranger's inbox. The surviving tombstone is a
-- random token carrying no personal data.
CREATE TABLE "account_addresses" (
    "id" TEXT NOT NULL,
    "account_id" TEXT,
    "address" CITEXT NOT NULL,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "retired_at" TIMESTAMP(3),
    "grace_until" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "account_addresses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "accounts_user_id_key" ON "accounts"("user_id");
CREATE UNIQUE INDEX "accounts_public_id_key" ON "accounts"("public_id");
CREATE UNIQUE INDEX "account_addresses_address_key" ON "account_addresses"("address");
CREATE INDEX "account_addresses_account_id_idx" ON "account_addresses"("account_id");

-- Exactly one primary address per account, enforced by the database.
-- Prisma's schema language cannot express a partial unique index, so this
-- constraint exists only here. That is deliberate: "the primary address" should
-- be a fact the DB guarantees, not a convention a future call site can break by
-- forgetting to clear the previous primary during a rotation.
CREATE UNIQUE INDEX "account_addresses_one_primary" ON "account_addresses" ("account_id") WHERE "is_primary";

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "account_addresses" ADD CONSTRAINT "account_addresses_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: every existing user gets an account owning their current address.
--
-- `users.flimsi_address` is NOT NULL and unique, so this produces exactly one
-- primary address per account and cannot violate the unique index above.
-- The column is deliberately NOT dropped here — `services/search/app/db.py`
-- still reads it via raw SQL from a separately-deployed Python service, so the
-- drop is a later migration, after every reader has moved.
INSERT INTO "accounts" ("id", "user_id", "public_id", "status", "created_at", "updated_at")
SELECT
    gen_random_uuid()::text,
    u."id",
    'acc_' || replace(gen_random_uuid()::text, '-', ''),
    'ACTIVE',
    u."created_at",
    now()
FROM "users" u;

INSERT INTO "account_addresses" ("id", "account_id", "address", "is_primary", "created_at")
SELECT
    gen_random_uuid()::text,
    a."id",
    u."flimsi_address",
    true,
    u."created_at"
FROM "users" u
JOIN "accounts" a ON a."user_id" = u."id";
