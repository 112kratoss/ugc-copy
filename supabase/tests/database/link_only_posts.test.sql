-- Link-only posts (20261202162302_link_only_posts.sql; owner, 2026-12-02):
-- "Anyone with the link" is stored as the `unlisted` it is asked for, whoever
-- writes the row. Its creation is not public, so nothing that lists public
-- creations shows it, and it keeps the copy its post page serves. A finished
-- remix of it by someone else is credited to it and counted on it, as for a
-- public post, and stops being once the post is private.
--
-- Proven elsewhere (PR 1020's review asked): a public post moved to unlisted
-- takes its creation out of public and keeps the copy its page serves,
-- generation_exposure_follows_post.test.sql section 3; and no client role reads
-- a post or a creation directly, whatever its visibility (neither table has a
-- client grant, 42501), client_rls_boundaries.test.sql.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(22);

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data, created_at)
values
  ('d1200000-0000-4000-8000-00000000d001'::uuid, 'link-only-owner@example.invalid',
   'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, now() - interval '30 days'),
  ('d1200000-0000-4000-8000-00000000d002'::uuid, 'link-only-remixer@example.invalid',
   'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, now() - interval '30 days');

-- 1. A direct insert.
insert into public.posts (id, user_id, visibility, category, source_kind, post_format, title, body)
values (
  'd1220000-0000-4000-8000-00000000d001'::uuid, 'd1200000-0000-4000-8000-00000000d001'::uuid,
  'unlisted', 'text', 'external', 'text', 'Inserted link-only', 'Asked for unlisted on insert.'
);

select is(
  (select visibility from public.posts where id = 'd1220000-0000-4000-8000-00000000d001'::uuid),
  'unlisted',
  'a post inserted as unlisted is stored unlisted'
);

-- 2. A direct update.
insert into public.posts (id, user_id, visibility, category, source_kind, post_format, title, body)
values (
  'd1220000-0000-4000-8000-00000000d002'::uuid, 'd1200000-0000-4000-8000-00000000d001'::uuid,
  'private', 'text', 'external', 'text', 'Private note', 'Stored private.'
);

update public.posts set visibility = 'unlisted'
where id = 'd1220000-0000-4000-8000-00000000d002'::uuid;

select is(
  (select visibility from public.posts where id = 'd1220000-0000-4000-8000-00000000d002'::uuid),
  'unlisted',
  'a private post updated to unlisted is stored unlisted'
);
-- Private to unlisted is a change of who sees the post now, so a reveal of the
-- revision before it opens nothing (it was no change while unlisted was stored
-- as private).
select is(
  (select nsfw_revision from public.posts where id = 'd1220000-0000-4000-8000-00000000d002'::uuid),
  2::bigint,
  'and the change advances the NSFW revision'
);

-- 3. The create RPC, as the create and publish services call it.
select is(
  (select (public.upsert_post_with_resource_bundle(
    jsonb_build_object(
      'id', 'd1220000-0000-4000-8000-00000000d003',
      'user_id', 'd1200000-0000-4000-8000-00000000d001',
      'visibility', 'unlisted',
      'category', 'text',
      'post_format', 'text',
      'source_kind', 'external',
      'title', 'Created link-only',
      'body', 'Asked for unlisted through the create RPC.'
    ),
    null,
    false
  )).visibility),
  'unlisted',
  'the create RPC answers unlisted for a new post asked for as unlisted'
);
select is(
  (select visibility from public.posts where id = 'd1220000-0000-4000-8000-00000000d003'::uuid),
  'unlisted',
  'and stores it unlisted'
);

-- The same RPC over a post that exists (ON CONFLICT), as a publish over a
-- creation's public post does.
update public.posts set visibility = 'public'
where id = 'd1220000-0000-4000-8000-00000000d003'::uuid;

select is(
  (select (public.upsert_post_with_resource_bundle(
    jsonb_build_object(
      'id', 'd1220000-0000-4000-8000-00000000d003',
      'user_id', 'd1200000-0000-4000-8000-00000000d001',
      'visibility', 'unlisted',
      'category', 'text',
      'post_format', 'text',
      'source_kind', 'external',
      'title', 'Created link-only',
      'body', 'Asked for unlisted through the create RPC.'
    ),
    null,
    false
  )).visibility),
  'unlisted',
  'the create RPC answers unlisted when it rewrites an existing public post as unlisted'
);
select is(
  (select visibility from public.posts where id = 'd1220000-0000-4000-8000-00000000d003'::uuid),
  'unlisted',
  'and stores it unlisted'
);

-- 4. The update RPC, as the update service calls it.
insert into public.posts (id, user_id, visibility, category, source_kind, post_format, title, body)
values (
  'd1220000-0000-4000-8000-00000000d004'::uuid, 'd1200000-0000-4000-8000-00000000d001'::uuid,
  'public', 'text', 'external', 'text', 'Public note', 'Stored public.'
);

select is(
  (select (public.update_post_with_resource_bundle(
    'd1220000-0000-4000-8000-00000000d004'::uuid,
    'd1200000-0000-4000-8000-00000000d001'::uuid,
    '{"visibility": "unlisted"}'::jsonb
  )).visibility),
  'unlisted',
  'the update RPC answers unlisted for a public post asked to go unlisted'
);
select is(
  (select visibility from public.posts where id = 'd1220000-0000-4000-8000-00000000d004'::uuid),
  'unlisted',
  'and stores it unlisted'
);

-- 5. The creation behind a link-only post. It is never public, so no list of
--    public creations and no Data API read shows it, and it keeps the copy the
--    post page serves to whoever holds the link.
insert into public.generations (
  id, user_id, prediction_id, status, cost, category, model, output_url, is_public, showcase_asset_path
)
values (
  'd1210000-0000-4000-8000-00000000d001'::uuid, 'd1200000-0000-4000-8000-00000000d001'::uuid,
  'link-only-source-1', 'succeeded', 1, 'image', 'test',
  'generated_images/d1200000-0000-4000-8000-00000000d001/one.jpg', false, null
);

select is(
  (select (public.publish_generation_post_with_resource_bundle(
    'd1210000-0000-4000-8000-00000000d001'::uuid,
    'd1200000-0000-4000-8000-00000000d001'::uuid,
    '{"is_public": false, "showcase_asset_path": "showcase/d1210000-0000-4000-8000-00000000d001/one.abc123.jpg"}'::jsonb,
    jsonb_build_object(
      'id', 'd1220000-0000-4000-8000-00000000d005',
      'user_id', 'd1200000-0000-4000-8000-00000000d001',
      'visibility', 'unlisted',
      'category', 'image',
      'post_format', 'media',
      'source_kind', 'magicbooklet',
      'title', 'Creation shared by link',
      'generation_id', 'd1210000-0000-4000-8000-00000000d001',
      'showcase_asset_path', 'showcase/d1210000-0000-4000-8000-00000000d001/one.abc123.jpg',
      'output_url', 'generated_images/d1200000-0000-4000-8000-00000000d001/one.jpg'
    )
  )).visibility),
  'unlisted',
  'the generation publish RPC answers unlisted for a post asked for as unlisted'
);
select is(
  (select is_public from public.generations where id = 'd1210000-0000-4000-8000-00000000d001'::uuid),
  false,
  'its creation is not public'
);
select is(
  (select showcase_asset_path from public.generations where id = 'd1210000-0000-4000-8000-00000000d001'::uuid),
  'showcase/d1210000-0000-4000-8000-00000000d001/one.abc123.jpg',
  'and keeps the copy its post page serves'
);

-- 6. A remix of it by someone else.
insert into public.generations (id, user_id, prediction_id, status, cost, category, model, source_generation_id)
values (
  'd1210000-0000-4000-8000-00000000d002'::uuid, 'd1200000-0000-4000-8000-00000000d002'::uuid,
  'link-only-remix-1', 'processing', 1, 'image', 'test', 'd1210000-0000-4000-8000-00000000d001'::uuid
);

select results_eq(
  $$ select remix_parent_post_id, remix_parent_user_id, remix_origin_user_id
     from public.generations where id = 'd1210000-0000-4000-8000-00000000d002' $$,
  $$ select p.id, 'd1200000-0000-4000-8000-00000000d001'::uuid, 'd1200000-0000-4000-8000-00000000d001'::uuid
     from public.posts as p where p.generation_id = 'd1210000-0000-4000-8000-00000000d001' $$,
  'a run from a link-only post records that post and its creator as its credit'
);
select is(
  (select remix_count from public.posts where generation_id = 'd1210000-0000-4000-8000-00000000d001'::uuid),
  0,
  'a remix still running is not counted'
);

update public.generations
set status = 'succeeded', output_url = 'https://example.invalid/link-only-remix-1.png'
where id = 'd1210000-0000-4000-8000-00000000d002'::uuid;

select is(
  (select remix_count from public.posts where generation_id = 'd1210000-0000-4000-8000-00000000d001'::uuid),
  1,
  'a finished remix of a link-only post counts on it'
);
select results_eq(
  $$ select post_id, actor_user_id
     from public.completed_post_remixes
     where generation_id = 'd1210000-0000-4000-8000-00000000d002' $$,
  $$ select p.id, 'd1200000-0000-4000-8000-00000000d002'::uuid
     from public.posts as p where p.generation_id = 'd1210000-0000-4000-8000-00000000d001' $$,
  'and is recorded for its creator''s alert'
);

-- The creator's own run from it is no remix of theirs to count.
insert into public.generations (
  id, user_id, prediction_id, status, cost, category, model, source_generation_id, output_url
)
values (
  'd1210000-0000-4000-8000-00000000d003'::uuid, 'd1200000-0000-4000-8000-00000000d001'::uuid,
  'link-only-own-rerun', 'succeeded', 1, 'image', 'test', 'd1210000-0000-4000-8000-00000000d001'::uuid,
  'https://example.invalid/link-only-own-rerun.png'
);
select is(
  (select remix_count from public.posts where generation_id = 'd1210000-0000-4000-8000-00000000d001'::uuid),
  1,
  'its creator''s own run from it is not counted'
);

-- 7. Made private, the link is dead: a run from it is credited to no post and
--    counted nowhere.
update public.posts set visibility = 'private'
where generation_id = 'd1210000-0000-4000-8000-00000000d001'::uuid;

insert into public.generations (
  id, user_id, prediction_id, status, cost, category, model, source_generation_id, output_url
)
values (
  'd1210000-0000-4000-8000-00000000d004'::uuid, 'd1200000-0000-4000-8000-00000000d002'::uuid,
  'link-only-remix-after-private', 'succeeded', 1, 'image', 'test', 'd1210000-0000-4000-8000-00000000d001'::uuid,
  'https://example.invalid/link-only-remix-after-private.png'
);
select is(
  (select remix_parent_post_id from public.generations where id = 'd1210000-0000-4000-8000-00000000d004'::uuid),
  null,
  'a run from a post made private names no post'
);
select is(
  (select count(*) from public.completed_post_remixes
   where generation_id = 'd1210000-0000-4000-8000-00000000d004'::uuid),
  0::bigint,
  'and is recorded for no alert'
);

-- 8. Shape.
select is(
  (
    select count(*)
    from pg_trigger
    where tgrelid = 'public.posts'::regclass
      and not tgisinternal
      and tgname = 'a_posts_store_unlisted_as_private'
  ),
  0::bigint,
  'the rule that stored unlisted as private is gone'
);
select is(
  (
    select count(*)
    from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname = 'store_unlisted_post_as_private'
  ),
  0::bigint,
  'and so is its function'
);
select ok(
  exists (
    select 1 from pg_constraint
    where conrelid = 'public.posts'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%visibility%unlisted%'
  ),
  'the visibility CHECK allows unlisted'
);

select finish();

rollback;
