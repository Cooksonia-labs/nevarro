-- Small profile picture stored as a data URL (client resizes before upload).
ALTER TABLE "users" ADD COLUMN "avatar_url" TEXT;
