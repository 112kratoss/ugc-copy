-- The window a playback session started in, and whether it left that window
-- class during the session (foldables and tablets plan, Phase 1 item 5). The
-- app reads the class from its window's width with lib/window-class.ts
-- (compact under 600, medium from 600, expanded from 840: dp on Android,
-- points on iOS) when its reporter starts, and marks the session changed once
-- a fold, a turn or a resize puts the window in another class. Every report of
-- a session carries the class it started in and the changed flag as it stands
-- at that report, so a session reads as its class and bool_or(window_changed).
--
-- Rows from builds before this change carry neither, and the route stores
-- both or neither, which the second check holds. Nothing else about the table
-- changes: its grants stay as they are, and neither column has a default, so
-- adding them rewrites no row.
--
-- playback_metrics_daily stays as it is. It names its columns, so the new ones
-- leave it unchanged, and its rows pool each day's start-up samples per
-- platform, network, surface and start kind for percentiles: a window-class
-- grain would split those pools, and its finished days come from
-- playback_metrics_daily_rollup, written by prune_operational_backend_data.
-- The question this answers (the share of sessions by window class over the
-- last 30 days) reads the raw rows, which are kept 90 days.

BEGIN;

-- ADD COLUMN and the checks take a brief ACCESS EXCLUSIVE lock on
-- playback_metrics: a writer holding the table makes this wait at most five
-- seconds rather than queue the route's inserts behind it.
SET LOCAL lock_timeout = '5s';

-- Safe to run twice, like 20261123152813: the file's own COMMIT can end the
-- transaction the release's migration request runs it in, so a history write
-- that failed after it would send the file again.
ALTER TABLE public.playback_metrics
  ADD COLUMN IF NOT EXISTS window_class text,
  ADD COLUMN IF NOT EXISTS window_changed boolean;

ALTER TABLE public.playback_metrics
  DROP CONSTRAINT IF EXISTS playback_metrics_window_class_check,
  DROP CONSTRAINT IF EXISTS playback_metrics_window_reported_together;

ALTER TABLE public.playback_metrics
  ADD CONSTRAINT playback_metrics_window_class_check
    CHECK (window_class IS NULL OR window_class IN ('compact', 'medium', 'expanded')),
  ADD CONSTRAINT playback_metrics_window_reported_together
    CHECK ((window_class IS NULL) = (window_changed IS NULL));

COMMENT ON COLUMN public.playback_metrics.window_class IS
  'The window class the session started in (lib/window-class.ts: compact under 600, medium from 600, expanded from 840). Null from builds that do not send it.';

COMMENT ON COLUMN public.playback_metrics.window_changed IS
  'Whether the window had left the class it started in by this report: a fold, a turn or a resize. Null exactly when window_class is. A fold that makes Android rebuild the app''s activity reloads the JS (lib/root-remount-reload.ts) and starts a new session in the new class instead, so it is not counted here.';

COMMIT;
