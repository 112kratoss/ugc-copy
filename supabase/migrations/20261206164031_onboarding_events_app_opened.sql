-- Return visits for the launch funnel (owner, 2026-12-06: "Yes, build it"). onboarding_events already
-- records a new person's first steps per installation (welcome, sign-in, the guided creator's first
-- run), but nothing records a later visit, so day-1 and day-7 retention could not be read. Both
-- clients now send `app_opened` at most once per installation per UTC day (the app on launch and on
-- coming back to the foreground; the website once a signed-in browser opens a page), through the
-- same POST /api/onboarding/events, keyed and rate-limited by installation as the other events are.
-- `npm run ops:launch-funnel` reads them (scripts/ops/launch-funnel.ts, docs/launch-funnel.md).
--
-- The row holds what every event holds and nothing more: the installation id, the account when the
-- request came with a session, the platform and the time. Rows are pruned after 365 days by the
-- retention run that already covers this table (20261104135403).
--
-- The event name check was written inline in 20260713142640, so its name is Postgres's; it is found
-- by its definition rather than assumed, then replaced by a named check that also allows
-- `app_opened`. The migration runs in one transaction, so the table is locked from the drop until
-- the commit, through the check's scan of every row and the index build below: event inserts (and
-- the web sign-in's event, recorded after its redirect) wait for it. The table is small (onboarding
-- steps since July 2026), so that is a moment.
--
-- The report looks installations up by id to tell a new one from one seen before the window; the
-- table had no index on the id.

do $$
declare
  v_constraint record;
begin
  for v_constraint in
    select constraints.conname
    from pg_catalog.pg_constraint as constraints
    where constraints.conrelid = 'public.onboarding_events'::regclass
      and constraints.contype = 'c'
      and pg_catalog.pg_get_constraintdef(constraints.oid) like '%event_name%'
  loop
    execute format('alter table public.onboarding_events drop constraint %I', v_constraint.conname);
  end loop;
end;
$$;

alter table public.onboarding_events
  add constraint onboarding_events_event_name_check check (event_name in (
    'started',
    'screen_viewed',
    'skipped',
    'auth_started',
    'auth_succeeded',
    'auth_canceled',
    'username_saved',
    'username_conflict',
    'reward_viewed',
    'reward_claimed',
    'reward_deferred',
    'reward_failed',
    'guided_creator_opened',
    'first_generation_started',
    'first_generation_succeeded',
    'app_opened'
  ));

create index if not exists onboarding_events_installation_created_idx
  on public.onboarding_events (installation_id, created_at);
