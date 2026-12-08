-- Session revocation watermark.
--
-- Tokens are bare `{userId}` with no jti and there is no session table, so a
-- password reset left every existing session valid. Any token issued before
-- this instant is now rejected.

-- AlterTable
ALTER TABLE "users" ADD COLUMN "tokens_valid_after" TIMESTAMP(3);
