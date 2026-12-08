-- Share revocation.
--
-- A share link is a capability: 144 bits of token that render a full newsletter
-- body to anyone holding it, for up to a year. Until now there was no way to
-- take one back — a mis-sent link stayed live until it expired.
--
-- Additive and nullable, so every existing row keeps today's meaning ("live").
-- Revoked rows are never deleted: the unique token must stay claimed so it can
-- never be reissued, and when a link was pulled is exactly the question asked
-- after a mis-send.
ALTER TABLE "shares" ADD COLUMN "revoked_at" TIMESTAMP(3);

-- Backs the owner's "what have I shared" list, newest first. Without it that
-- read is a sequential scan of every share in the table.
CREATE INDEX "shares_created_by_id_created_at_idx" ON "shares"("created_by_id", "created_at");
