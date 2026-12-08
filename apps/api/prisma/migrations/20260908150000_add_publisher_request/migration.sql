-- A publisher asking us to correct or remove their newsletter's directory page.
--
-- No user_id and no foreign key, on purpose: the submitter is a publisher with
-- no account who has just found a page about their business. Requiring one
-- would make the opt-out theatre. Every column is therefore attacker-supplied
-- and the route is rate-limited by IP; a row records a claim, not a fact.

CREATE TYPE "PublisherRequestKind" AS ENUM ('CORRECTION', 'REMOVAL');

CREATE TABLE "publisher_requests" (
    "id" TEXT NOT NULL,
    "publication" TEXT NOT NULL,
    "kind" "PublisherRequestKind" NOT NULL,
    "email" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "handled" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "publisher_requests_pkey" PRIMARY KEY ("id")
);

-- Triage reads unhandled-first, newest-first.
CREATE INDEX "publisher_requests_handled_created_at_idx" ON "publisher_requests"("handled", "created_at");
-- "has anyone asked about this publication before" is the other question asked.
CREATE INDEX "publisher_requests_publication_idx" ON "publisher_requests"("publication");
