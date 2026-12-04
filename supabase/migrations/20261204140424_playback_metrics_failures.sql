-- Video loads that failed, before motion or mid-play, by cause, and what came
-- of them (video load failures, 2026-12-04). "Video couldn't load" has two
-- triggers in the app: the player's own error, or no frame by its own
-- deadline (30 s in the reel and the result previews, 15 s on a feed tile).
-- The app now counts each failed attempt by its cause (lib/video-load-recovery.ts:
-- timeout, network, response, deadline, other) and what came of it: recovered,
-- an automatic retry showed motion and the reader never saw the failure; shown,
-- the retries gave up while the clip was on screen (the reel's card or a feed
-- tile's Retry). A failure given up off screen (a prepared neighbour, a tile
-- scrolled past) or retried and then left counts under its cause and neither
-- outcome. A report carries the seven counts in every bucket, zeros included,
-- so a build that saw no failure reads apart from one that cannot say.
--
-- Rows from builds before this change carry none, and the route stores all
-- seven or none, which the last check holds. A session whose only clip failed
-- sends a bucket with no start and no stall, which the table already allows.
-- Nothing else about the table changes: its grants stay as they are, and no
-- column has a default, so adding them rewrites no row.
--
-- playback_metrics_daily and playback_metrics_daily_rollup stay as they are:
-- both name their columns. Their sessions count (count(DISTINCT session_id))
-- now also takes in a session whose only clips failed, which sent nothing
-- before: read starts per session from builds on one side of this change, or
-- from the raw rows with starts > 0 OR stalls > 0. The questions these answer
-- (how often each trigger fires, on which platform, network and app build, and
-- how often the retries spare the reader) read the raw rows, which are kept
-- 90 days.

BEGIN;

-- ADD COLUMN and the checks take a brief ACCESS EXCLUSIVE lock on
-- playback_metrics: a writer holding the table makes this wait at most five
-- seconds rather than queue the route's inserts behind it.
SET LOCAL lock_timeout = '5s';

-- Safe to run twice, like 20261201214956: the file's own COMMIT can end the
-- transaction the release's migration request runs it in, so a history write
-- that failed after it would send the file again.
ALTER TABLE public.playback_metrics
  ADD COLUMN IF NOT EXISTS failed_timeout integer,
  ADD COLUMN IF NOT EXISTS failed_network integer,
  ADD COLUMN IF NOT EXISTS failed_response integer,
  ADD COLUMN IF NOT EXISTS failed_deadline integer,
  ADD COLUMN IF NOT EXISTS failed_other integer,
  ADD COLUMN IF NOT EXISTS failures_recovered integer,
  ADD COLUMN IF NOT EXISTS failures_shown integer;

ALTER TABLE public.playback_metrics
  DROP CONSTRAINT IF EXISTS playback_metrics_failure_counts_check,
  DROP CONSTRAINT IF EXISTS playback_metrics_failures_reported_together;

ALTER TABLE public.playback_metrics
  ADD CONSTRAINT playback_metrics_failure_counts_check
    CHECK (
      coalesce(failed_timeout, 0) >= 0
      AND coalesce(failed_network, 0) >= 0
      AND coalesce(failed_response, 0) >= 0
      AND coalesce(failed_deadline, 0) >= 0
      AND coalesce(failed_other, 0) >= 0
      AND coalesce(failures_recovered, 0) >= 0
      AND coalesce(failures_shown, 0) >= 0
    ),
  ADD CONSTRAINT playback_metrics_failures_reported_together
    CHECK (
      (failed_timeout IS NULL) = (failed_network IS NULL)
      AND (failed_timeout IS NULL) = (failed_response IS NULL)
      AND (failed_timeout IS NULL) = (failed_deadline IS NULL)
      AND (failed_timeout IS NULL) = (failed_other IS NULL)
      AND (failed_timeout IS NULL) = (failures_recovered IS NULL)
      AND (failed_timeout IS NULL) = (failures_shown IS NULL)
    );

COMMENT ON COLUMN public.playback_metrics.failed_timeout IS
  'Loads that failed, before motion or mid-play, because the player gave up waiting for an answer (on iOS, expo-video''s cache loader gives each request 5 s). Null from builds that do not count failures.';

COMMENT ON COLUMN public.playback_metrics.failed_network IS
  'Loads that failed, before motion or mid-play, with no connection, or one that broke. Null from builds that do not count failures.';

COMMENT ON COLUMN public.playback_metrics.failed_response IS
  'Loads that failed, before motion or mid-play, because the server answered with something that is not the clip: an error status or an error page. Null from builds that do not count failures.';

COMMENT ON COLUMN public.playback_metrics.failed_deadline IS
  'Loads stopped by the app''s own deadline with no frame drawn: 30 s in the reel and the result previews, 15 s on a feed tile. Null from builds that do not count failures.';

COMMENT ON COLUMN public.playback_metrics.failed_other IS
  'Loads that failed, before motion or mid-play, for any other reason the player gave, decoding included, and network errors an iPhone described in a language other than English. Null from builds that do not count failures.';

COMMENT ON COLUMN public.playback_metrics.failures_recovered IS
  'Times an automatic retry showed motion after failures the reader was never shown. Null from builds that do not count failures.';

COMMENT ON COLUMN public.playback_metrics.failures_shown IS
  'Times the automatic retries gave up while the clip was on screen: the reel''s "Video couldn''t load" or a feed tile''s Retry. Null from builds that do not count failures.';

COMMIT;
