-- Fleet playback metrics are anonymous aggregates written by the service role
-- from /api/mobile/playback-metrics. Nothing signed in may read or write them,
-- and the daily view must summarise what the app sends.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(26);

select has_table('public', 'playback_metrics', 'playback metrics have a table');
select has_view('public', 'playback_metrics_daily', 'playback metrics have a daily view');

select ok(
  (select relrowsecurity from pg_class where oid = 'public.playback_metrics'::regclass),
  'playback_metrics has row level security enabled'
);

select is(
  (select count(*) from information_schema.role_table_grants
    where table_schema = 'public' and table_name = 'playback_metrics'
      and grantee in ('anon', 'authenticated')),
  0::bigint,
  'anon and authenticated hold no privilege on playback_metrics'
);

select is(
  (select count(*) from information_schema.role_table_grants
    where table_schema = 'public' and table_name = 'playback_metrics_daily'
      and grantee in ('anon', 'authenticated')),
  0::bigint,
  'anon and authenticated hold no privilege on playback_metrics_daily'
);

select ok(
  has_table_privilege('service_role', 'public.playback_metrics', 'INSERT'),
  'the service role inserts playback metrics'
);

select ok(
  has_table_privilege('service_role', 'public.playback_metrics_daily', 'SELECT'),
  'the service role reads the daily view'
);

select throws_ok(
  $$ insert into public.playback_metrics
       (session_id, platform, os_version, network, span_ms, surface, start_kind, starts, start_total_ms, start_max_ms, stalls, stall_total_ms, stall_max_ms)
     values ('abcdefgh-1234', 'web', '15', 'wifi', 1000, 'feed', 'cold', 1, 100, 100, 0, 0, 0) $$,
  '23514',
  null,
  'an unknown platform is refused'
);

select throws_ok(
  $$ insert into public.playback_metrics
       (session_id, platform, os_version, network, span_ms, surface, start_kind, starts, start_total_ms, start_max_ms, start_samples, stalls, stall_total_ms, stall_max_ms)
     values ('abcdefgh-1234', 'ios', '26.0', 'wifi', 1000, 'feed', 'cold', 40, 4000, 100,
             array_fill(100, array[33]), 0, 0, 0) $$,
  '23514',
  null,
  'more than 32 start samples are refused'
);

insert into public.playback_metrics
  (received_at, session_id, platform, os_version, network, span_ms, surface, start_kind, starts, start_total_ms, start_max_ms, start_samples, stalls, stall_total_ms, stall_max_ms)
values
  ('2026-09-19 10:00:00+00', 'session-aaaa', 'android', '15', 'wifi', 60000, 'viewer', 'warm', 4, 200, 90, '{30,40,50,80}', 1, 800, 800),
  ('2026-09-19 11:00:00+00', 'session-bbbb', 'android', '15', 'wifi', 30000, 'viewer', 'warm', 2, 300, 200, '{100,200}', 0, 0, 0),
  ('2026-09-19 11:30:00+00', 'session-cccc', 'ios', '26.0', 'cellular', 30000, 'feed', 'cold', 3, 900, 500, '{200,200,500}', 2, 3000, 2000);

select is(
  (select sessions from public.playback_metrics_daily
    where day = '2026-09-19 00:00:00+00' and platform = 'android' and network = 'wifi' and surface = 'viewer' and start_kind = 'warm'),
  2::bigint,
  'the daily view counts sessions per platform, network, surface and start kind'
);

select is(
  (select start_p50_ms from public.playback_metrics_daily
    where day = '2026-09-19 00:00:00+00' and platform = 'android' and network = 'wifi' and surface = 'viewer' and start_kind = 'warm'),
  65::double precision,
  'the daily view pools the sessions'' start samples for percentiles'
);

select is(
  (select stalls_per_start from public.playback_metrics_daily
    where day = '2026-09-19 00:00:00+00' and platform = 'ios' and network = 'cellular' and surface = 'feed' and start_kind = 'cold'),
  0.6667::numeric,
  'the daily view reports stalls per start'
);

-- The window a session started in (20261201214956): nullable for the builds
-- that send none, one of three classes, and stored with whether it changed or
-- not at all.

select col_type_is('public', 'playback_metrics', 'window_class', 'text', 'playback metrics record the window class as text');
select col_type_is('public', 'playback_metrics', 'window_changed', 'boolean', 'playback metrics record whether the window changed');
select col_is_null('public', 'playback_metrics', 'window_class', 'a build that sends no window class still stores its row');
select col_is_null('public', 'playback_metrics', 'window_changed', 'a build that sends no window change still stores its row');

select throws_ok(
  $$ insert into public.playback_metrics
       (session_id, platform, os_version, network, span_ms, surface, start_kind, starts, start_total_ms, start_max_ms, stalls, stall_total_ms, stall_max_ms, window_class, window_changed)
     values ('abcdefgh-1234', 'android', '16', 'wifi', 1000, 'feed', 'cold', 1, 100, 100, 0, 0, 0, 'large', false) $$,
  '23514',
  null,
  'a window class outside compact, medium and expanded is refused'
);

select throws_ok(
  $$ insert into public.playback_metrics
       (session_id, platform, os_version, network, span_ms, surface, start_kind, starts, start_total_ms, start_max_ms, stalls, stall_total_ms, stall_max_ms, window_class)
     values ('abcdefgh-1234', 'android', '16', 'wifi', 1000, 'feed', 'cold', 1, 100, 100, 0, 0, 0, 'medium') $$,
  '23514',
  null,
  'a window class without whether it changed is refused'
);

select throws_ok(
  $$ insert into public.playback_metrics
       (session_id, platform, os_version, network, span_ms, surface, start_kind, starts, start_total_ms, start_max_ms, stalls, stall_total_ms, stall_max_ms, window_changed)
     values ('abcdefgh-1234', 'android', '16', 'wifi', 1000, 'feed', 'cold', 1, 100, 100, 0, 0, 0, true) $$,
  '23514',
  null,
  'whether the window changed without its class is refused'
);

insert into public.playback_metrics
  (received_at, session_id, platform, os_version, network, span_ms, surface, start_kind, starts, start_total_ms, start_max_ms, start_samples, stalls, stall_total_ms, stall_max_ms, window_class, window_changed)
values
  ('2026-12-02 10:00:00+00', 'session-dddd', 'android', '16', 'wifi', 60000, 'feed', 'cold', 1, 100, 100, '{100}', 0, 0, 0, 'compact', false),
  ('2026-12-02 11:00:00+00', 'session-eeee', 'android', '16', 'wifi', 60000, 'feed', 'cold', 1, 300, 300, '{300}', 0, 0, 0, 'expanded', true),
  ('2026-12-02 12:00:00+00', 'session-ffff', 'android', '15', 'wifi', 60000, 'feed', 'cold', 1, 200, 200, '{200}', 0, 0, 0, null, null);

select is(
  (select array_agg(window_class || ':' || coalesce(window_changed::text, 'null') order by session_id)
     from public.playback_metrics where session_id in ('session-dddd', 'session-eeee')),
  array['compact:false', 'expanded:true'],
  'a session''s window class and whether it changed are stored as sent'
);

select is(
  (select sessions from public.playback_metrics_daily
    where day = '2026-12-02 00:00:00+00' and platform = 'android' and network = 'wifi' and surface = 'feed' and start_kind = 'cold'),
  3::bigint,
  'the daily view keeps its grain: sessions in every window class, and none, pool into one row'
);

-- Loads that failed, before motion or mid-play (20261204140424): seven integer counts,
-- nullable for the builds that send none, never negative, stored all together
-- or not at all, and allowed on a bucket with no start and no stall.

select is(
  (select array_agg(column_name::text || ':' || data_type || ':' || is_nullable order by column_name::text collate "C")
     from information_schema.columns
    where table_schema = 'public' and table_name = 'playback_metrics'
      and column_name in ('failed_timeout', 'failed_network', 'failed_response', 'failed_deadline', 'failed_other',
                          'failures_recovered', 'failures_shown')),
  array['failed_deadline:integer:YES', 'failed_network:integer:YES', 'failed_other:integer:YES', 'failed_response:integer:YES',
        'failed_timeout:integer:YES', 'failures_recovered:integer:YES', 'failures_shown:integer:YES'],
  'playback metrics count failed loads in seven nullable integers'
);

select throws_ok(
  $$ insert into public.playback_metrics
       (session_id, platform, os_version, network, span_ms, surface, start_kind, starts, start_total_ms, start_max_ms, stalls, stall_total_ms, stall_max_ms,
        failed_timeout, failed_network, failed_response, failed_deadline, failed_other, failures_recovered, failures_shown)
     values ('abcdefgh-1234', 'ios', '26.1', 'cellular', 1000, 'viewer', 'cold', 0, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0) $$,
  '23514',
  null,
  'a negative failure count is refused'
);

select throws_ok(
  $$ insert into public.playback_metrics
       (session_id, platform, os_version, network, span_ms, surface, start_kind, starts, start_total_ms, start_max_ms, stalls, stall_total_ms, stall_max_ms,
        failed_timeout)
     values ('abcdefgh-1234', 'ios', '26.1', 'cellular', 1000, 'viewer', 'cold', 0, 0, 0, 0, 0, 0, 1) $$,
  '23514',
  null,
  'one failure count without the other six is refused'
);

insert into public.playback_metrics
  (received_at, session_id, platform, os_version, network, span_ms, surface, start_kind, starts, start_total_ms, start_max_ms, stalls, stall_total_ms, stall_max_ms,
   failed_timeout, failed_network, failed_response, failed_deadline, failed_other, failures_recovered, failures_shown)
values
  ('2026-12-04 10:00:00+00', 'session-gggg', 'ios', '26.1', 'cellular', 60000, 'viewer', 'cold', 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 1, 1);

select is(
  (select failed_timeout || '/' || failures_recovered || '/' || failures_shown
     from public.playback_metrics where session_id = 'session-gggg'),
  '3/1/1',
  'a session whose only clip failed stores its failures with no start and no stall'
);

select is(
  (select array_agg(column_name::text order by ordinal_position)
     from information_schema.columns
    where table_schema = 'public' and table_name = 'playback_metrics_daily'),
  array['day', 'platform', 'network', 'surface', 'start_kind', 'sessions', 'starts', 'start_mean_ms', 'start_max_ms',
        'start_p50_ms', 'start_p95_ms', 'stalls', 'stalls_per_start', 'stall_total_ms', 'stall_max_ms'],
  'the daily view''s columns are unchanged'
);

select * from finish();

rollback;
