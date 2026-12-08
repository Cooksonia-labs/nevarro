-- Record *how* editions reach a subscription, not just whether they do.
--
-- `decideProvisioning` has always returned `via: 'rss' | 'api'` and the manager
-- persisted only `provision_state` / `provision_detail`, so the provenance was
-- computed and thrown away on every subscribe. It cannot be reconstructed after
-- the fact — hence this column lands before the UI that will read it.

-- CreateEnum
CREATE TYPE "DeliverySource" AS ENUM ('RSS', 'PUBLISHER', 'UNKNOWN');

-- AlterTable
ALTER TABLE "subscriptions"
  ADD COLUMN "delivery_source"          "DeliverySource" NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN "delivery_source_inferred" BOOLEAN          NOT NULL DEFAULT false;

-- Backfill -------------------------------------------------------------------
--
-- Every ACTIVE subscription that exists when this migration runs was delivered
-- by RSS. That is an inference, not an observation, and it rests on one fact:
-- no provider signup has ever succeeded in this deployment. `SEARCH_SERVICE_URL`
-- was unset on the API until 2026-08-20, so `attemptProviderSignup` returned
-- `unavailable` before issuing any request, and the only path that ever
-- materialized an edition was the feed seeder.
--
-- It is marked `delivery_source_inferred = true` precisely because that chain of
-- reasoning could be wrong — a subscription created by inbound ingestion rather
-- than by the seeder would also be ACTIVE here, and would be mislabelled. The
-- flag is what stops a later reader treating this as observed fact.
--
-- Non-ACTIVE rows are left UNKNOWN: nothing is being delivered, so there is no
-- delivery source to record, inferred or otherwise.
UPDATE "subscriptions"
SET "delivery_source"          = 'RSS',
    "delivery_source_inferred" = true
WHERE "provision_state" = 'ACTIVE';

-- Reading "show me every subscription on a thin public feed" is the query the
-- status UI and any future content-quality sweep both want, and it is otherwise
-- a full scan of a table that grows with users x publications.
CREATE INDEX "subscriptions_delivery_source_idx" ON "subscriptions"("delivery_source");
