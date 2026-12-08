-- Optional unique handle the user picks after registering. Citext so
-- uniqueness is case-insensitive; email stays the login identifier.
ALTER TABLE "users" ADD COLUMN "username" CITEXT;

CREATE UNIQUE INDEX "users_username_key" ON "users"("username");
