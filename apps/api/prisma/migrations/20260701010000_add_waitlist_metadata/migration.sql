-- UTM attribution for waitlist entries: free-form JSON captured off the landing URL.
ALTER TABLE "waitlist_entries" ADD COLUMN "metadata" JSONB;
