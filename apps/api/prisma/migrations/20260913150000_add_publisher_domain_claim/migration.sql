-- Proof that someone controls a domain, and the log of what they did with it.
--
-- HAND-WRITTEN, not `prisma migrate diff` output. The diff against this schema
-- also wants to drop three indexes created by raw SQL in earlier migrations —
-- including `newsletter_senders_embedding_hnsw_cosine_idx` and
-- `user_interaction_vectors_vector_hnsw_cosine_idx`, the pgvector indexes the
-- recommender reads on every request. Prisma's datamodel cannot see a raw-SQL
-- index, so it reads them as drift. Dropping them would not fail anything; it
-- would quietly make those queries slow.
--
-- THE SECURITY PROPERTY IS THE MISSING COLUMN. There is no `publication` here.
-- A claim is over a DOMAIN, so proving `attacker.com` grants authority over
-- `attacker.com` and nothing else. Mapping a publication to its domain happens
-- where the catalog lives (a build-time package, not a table), and a page counts
-- as claimed only when a VERIFIED claim exists for that publication's own
-- domain. See the model comment in schema.prisma for why the obvious
-- claim(publication, domain) shape is the vulnerability.

CREATE TYPE "PublisherClaimMethod" AS ENUM ('DNS_TXT', 'EMAIL');
CREATE TYPE "PublisherClaimStatus" AS ENUM ('PENDING', 'VERIFIED', 'REVOKED');

CREATE TABLE "publisher_domain_claims" (
    "id" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "method" "PublisherClaimMethod" NOT NULL,
    "status" "PublisherClaimStatus" NOT NULL DEFAULT 'PENDING',
    "claimant_email" TEXT NOT NULL,
    "verified_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "publisher_domain_claims_pkey" PRIMARY KEY ("id")
);

-- The token is the secret. Unique so a collision is a constraint violation
-- rather than two domains sharing one proof.
CREATE UNIQUE INDEX "publisher_domain_claims_token_key" ON "publisher_domain_claims"("token");

-- "Is this domain claimed right now" — the authorization question, asked live on
-- every request rather than cached into a session, which is what makes a
-- revocation take effect immediately.
CREATE INDEX "publisher_domain_claims_domain_status_idx" ON "publisher_domain_claims"("domain", "status");
-- Admin triage: pending first, newest first.
CREATE INDEX "publisher_domain_claims_status_created_at_idx" ON "publisher_domain_claims"("status", "created_at");

CREATE TABLE "publisher_claim_events" (
    "id" TEXT NOT NULL,
    "claim_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actor" TEXT NOT NULL,
    "detail" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "publisher_claim_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "publisher_claim_events_claim_id_created_at_idx" ON "publisher_claim_events"("claim_id", "created_at");

-- Cascade: the log describes a claim and has no meaning without it.
ALTER TABLE "publisher_claim_events"
    ADD CONSTRAINT "publisher_claim_events_claim_id_fkey"
    FOREIGN KEY ("claim_id") REFERENCES "publisher_domain_claims"("id") ON DELETE CASCADE ON UPDATE CASCADE;
