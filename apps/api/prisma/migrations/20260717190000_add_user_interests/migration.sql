-- Topics the user picks at onboarding; seeds recommendation relevance before
-- any reading signal exists. Empty array default so existing rows are valid.
ALTER TABLE "users" ADD COLUMN "interests" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
