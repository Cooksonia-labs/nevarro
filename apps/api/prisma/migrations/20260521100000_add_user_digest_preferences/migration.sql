-- CreateTable
CREATE TABLE "user_digest_preferences" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "send_hour" INTEGER NOT NULL DEFAULT 8,
    "send_minute" INTEGER NOT NULL DEFAULT 0,
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "days_of_week" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5]::INTEGER[],
    "top_five_only" BOOLEAN NOT NULL DEFAULT true,
    "include_reading_time" BOOLEAN NOT NULL DEFAULT true,
    "include_recommendations" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "user_digest_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_digest_preferences_user_id_key" ON "user_digest_preferences" ("user_id");

-- AddForeignKey
ALTER TABLE "user_digest_preferences" ADD CONSTRAINT "user_digest_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
