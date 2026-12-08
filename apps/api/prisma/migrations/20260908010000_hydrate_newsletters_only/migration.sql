-- Repair: only a syndicated edition can be an excerpt of something else.
--
-- 20260907120000_issue_body_state backfilled every row with
-- `read_time_seconds < 90 AND source_url IS NOT NULL` to PENDING. That test is
-- wrong for two kinds:
--
--   WEB_CLIP  — carries a `source_url`, but its stored body IS the article:
--               Readability already ran in the user's browser at clip time.
--   SHARED    — copies another row's `html_storage_key`, so it is exactly as
--               complete as the original it was shared from.
--
-- Re-fetching either reproduces what we already hold, which hydration scores as
-- `no-improvement` and settles at EXCERPT_ONLY — and an EXCERPT_ONLY row stops
-- showing a read time and renders "Link" instead. So a short web clip the user
-- deliberately saved lost its perfectly correct read time. Measured on
-- production before this fix: 21 of 28 swept rows returned `no-improvement`,
-- which is the signature of re-extracting something already extracted.
--
-- Reset every non-newsletter row this touched. FEED_FULL is the right landing
-- state: for these kinds the stored body genuinely is the whole thing.
UPDATE "newsletter_issues"
   SET "body_state" = 'FEED_FULL',
       "hydration_reason" = NULL,
       "hydrated_at" = NULL
 WHERE "kind" <> 'NEWSLETTER'
   AND "body_state" IN ('PENDING', 'EXCERPT_ONLY');

-- A HYDRATED non-newsletter row would mean hydration genuinely improved on the
-- stored body, so its body and read time are real and must not be reverted —
-- only the misleading states above are repaired.
