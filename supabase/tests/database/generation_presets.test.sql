-- One-tap templates (20261130190651_generation_presets.sql): both tables the
-- server's alone, a staged version never changed, a live version always the
-- preset's own, and start_generation recording the version a run ran while
-- every other start is called and charged exactly as before.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

-- ─── Privileges ─────────────────────────────────────────────────────────────
select ok(
  (select relrowsecurity from pg_class where oid = 'public.generation_presets'::regclass)
  and (select relrowsecurity from pg_class where oid = 'public.generation_preset_versions'::regclass),
  'both preset tables have row level security on'
);
select ok(
  not has_table_privilege('anon', 'public.generation_presets', 'select')
  and not has_table_privilege('authenticated', 'public.generation_presets', 'select')
  and not has_table_privilege('anon', 'public.generation_preset_versions', 'select')
  and not has_table_privilege('authenticated', 'public.generation_preset_versions', 'select'),
  'no client reads a preset or a version, its hidden prompt included'
);
select ok(
  not has_table_privilege('authenticated', 'public.generation_presets', 'insert, update, delete')
  and not has_table_privilege('authenticated', 'public.generation_preset_versions', 'insert, update, delete'),
  'no client writes either table'
);
select ok(
  has_table_privilege('service_role', 'public.generation_preset_versions', 'select')
  and has_table_privilege('service_role', 'public.generation_preset_versions', 'insert')
  and not has_table_privilege('service_role', 'public.generation_preset_versions', 'update')
  and not has_table_privilege('service_role', 'public.generation_preset_versions', 'delete'),
  'the service role stages versions and never changes or removes one'
);
select ok(
  has_table_privilege('service_role', 'public.generation_presets', 'update')
  and not has_table_privilege('service_role', 'public.generation_presets', 'delete'),
  'the service role publishes and disables presets, and never deletes one'
);

select ok(
  (select convalidated from pg_constraint where conname = 'generations_preset_version_fk'
     and conrelid = 'public.generations'::regclass),
  'the key from generations to a version is valid, added with no check of existing rows'
);

-- ─── Fixtures ───────────────────────────────────────────────────────────────
insert into auth.users (id, email, aud, role, is_anonymous, created_at) values
  ('c8000001-0000-4000-8000-000000000001', 'preset-runner@example.invalid', 'authenticated', 'authenticated', false, now());
update public.profiles set credits = 1000 where id = 'c8000001-0000-4000-8000-000000000001';

insert into public.generation_presets (id, slug) values
  ('c8000010-0000-4000-8000-000000000010', 'pgtap-transition'),
  ('c8000020-0000-4000-8000-000000000020', 'pgtap-other');
insert into public.generation_preset_versions (
  id, preset_id, version, name, output_kind, boxes, model_kind, model_id, prompt, manifest_hash, verified_catalog_revision
) values
  ('c8000011-0000-4000-8000-000000000011', 'c8000010-0000-4000-8000-000000000010', 1, 'Transition', 'video',
   '[{"key":"photo","kind":"image","slot":"imageReferences","label":"Your photo"}]', 'video', 'gemini-omni-video',
   'the hidden prompt', repeat('a', 64), 'rev-1'),
  ('c8000021-0000-4000-8000-000000000021', 'c8000020-0000-4000-8000-000000000020', 1, 'Other', 'video',
   '[{"key":"clip","kind":"video","slot":"videoReferences","label":"Clip"}]', 'video', 'seedance-2',
   'another prompt', repeat('b', 64), 'rev-1');

-- ─── A preset and its versions ──────────────────────────────────────────────
select throws_ok(
  $$insert into public.generation_preset_versions (preset_id, version, name, output_kind, boxes, model_kind, model_id, prompt, manifest_hash, verified_catalog_revision)
    values ('c8000010-0000-4000-8000-000000000010', 1, 'Again', 'video', '[{"key":"photo"}]', 'video', 'gemini-omni-video', 'p', repeat('c', 64), 'rev-1')$$,
  '23505', null,
  'a version number is staged once per preset'
);
select throws_ok(
  $$update public.generation_presets set live_version_id = 'c8000021-0000-4000-8000-000000000021', status = 'live'
    where id = 'c8000010-0000-4000-8000-000000000010'$$,
  '23503', null,
  'a preset cannot go live on another preset''s version'
);
select throws_ok(
  $$update public.generation_presets set status = 'live' where id = 'c8000020-0000-4000-8000-000000000020'$$,
  '23514', null,
  'a preset cannot be live with no version'
);
select lives_ok(
  $$update public.generation_presets set live_version_id = 'c8000011-0000-4000-8000-000000000011', status = 'live'
    where id = 'c8000010-0000-4000-8000-000000000010'$$,
  'a preset goes live on a version of its own'
);
select throws_ok(
  $$insert into public.generation_presets (slug) values ('Not A Slug')$$,
  '23514', null,
  'a slug is lower-case words joined by single hyphens'
);
select throws_ok(
  $$insert into public.generation_presets (slug) values ('8a60820c-8d43-4e10-9260-a8331added9f')$$,
  '23514', null,
  'a slug never has an id''s shape, which opens a canvas template'
);

-- ─── start_generation ───────────────────────────────────────────────────────
select is(
  public.start_generation('c8000001-0000-4000-8000-000000000001', 168, 'gemini-omni-video', null, 'video', 10, null, null,
    '{"aspectRatio":"9:16"}'::jsonb, null, 'c8000011-0000-4000-8000-000000000011')->>'status',
  'started',
  'a preset''s run starts'
);
select is(
  (select preset_version_id from public.generations
    where user_id = 'c8000001-0000-4000-8000-000000000001' and model = 'gemini-omni-video'),
  'c8000011-0000-4000-8000-000000000011'::uuid,
  'and records the version it ran'
);
-- The ten arguments the code deployed while the migration lands still sends.
select is(
  public.start_generation('c8000001-0000-4000-8000-000000000001', 10, 'nano-banana-2', 'a cat', 'image', null, null, null, '{}'::jsonb, null)->>'status',
  'started',
  'every other start is called as before'
);
select is(
  (select preset_version_id from public.generations
    where user_id = 'c8000001-0000-4000-8000-000000000001' and model = 'nano-banana-2'),
  null,
  'and records no version'
);
select is(
  (select credits from public.profiles where id = 'c8000001-0000-4000-8000-000000000001'),
  822,
  'both starts held their credits as every start does'
);
select throws_ok(
  $$select public.start_generation('c8000001-0000-4000-8000-000000000001', 5, 'nano-banana-2', 'p', 'image', null, null, null,
    '{}'::jsonb, null, 'c8000099-0000-4000-8000-000000000099')$$,
  '23503', null,
  'a version that does not exist is refused, and nothing is held'
);
select is(
  (select credits from public.profiles where id = 'c8000001-0000-4000-8000-000000000001'),
  822,
  'the refused start held nothing'
);
select ok(
  not has_function_privilege('authenticated', 'public.start_generation(uuid, integer, text, text, text, integer, text, uuid, jsonb, text, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.start_generation(uuid, integer, text, text, text, integer, text, uuid, jsonb, text, uuid)', 'execute')
  and has_function_privilege('service_role', 'public.start_generation(uuid, integer, text, text, text, integer, text, uuid, jsonb, text, uuid)', 'execute'),
  'only the service role starts a generation'
);
select is(
  (select count(*)::int from pg_proc where proname = 'start_generation' and pronamespace = 'public'::regnamespace),
  1,
  'no ten-argument overload is left beside the new one'
);
-- A tester's run of a version that is not live: no preset points at it, so only
-- the run's own key can keep it (the live version is held by its preset's key too).
select is(
  public.start_generation('c8000001-0000-4000-8000-000000000001', 5, 'seedance-2', null, 'video', 10, null, null,
    '{}'::jsonb, null, 'c8000021-0000-4000-8000-000000000021')->>'status',
  'started',
  'a run of a version that is not live starts too'
);
select throws_ok(
  $$delete from public.generation_preset_versions where id = 'c8000021-0000-4000-8000-000000000021'$$,
  '23503', null,
  'a version a run ran cannot be removed'
);

-- ─── Demo media ─────────────────────────────────────────────────────────────
select ok(
  (select public from storage.buckets where id = 'preset_media'),
  'the demo media bucket is public'
);

select * from finish();
rollback;
