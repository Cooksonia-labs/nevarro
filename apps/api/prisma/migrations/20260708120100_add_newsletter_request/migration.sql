-- CreateTable
CREATE TABLE "newsletter_requests" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "note" TEXT,
    "handled" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "newsletter_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "newsletter_requests_handled_created_at_idx" ON "newsletter_requests" ("handled", "created_at");

-- AddForeignKey
ALTER TABLE "newsletter_requests" ADD CONSTRAINT "newsletter_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
