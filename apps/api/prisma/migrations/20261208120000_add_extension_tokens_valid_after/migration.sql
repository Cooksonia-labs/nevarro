-- Revocation watermark for browser-extension tokens (SECURITY-REVIEW F-30b).
--
-- Extension tokens are 90-day bearers. Any extension token issued before this
-- instant is rejected, without touching the account's other sessions.

-- AlterTable
ALTER TABLE "users" ADD COLUMN "extension_tokens_valid_after" TIMESTAMP(3);
