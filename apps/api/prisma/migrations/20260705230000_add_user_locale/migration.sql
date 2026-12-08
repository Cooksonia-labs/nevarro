-- Marketing-site language captured at signup; the app stays EN-only for now.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "locale" TEXT NOT NULL DEFAULT 'en';
