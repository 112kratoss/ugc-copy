-- A recipe on a link-only post (20261203195625_link_only_recipes.sql; decision
-- D5 of link-only sharing).
--
-- "Anyone with the link" is a post on show to whoever holds its link and in no
-- list. Its recipe is on offer from that link (status 'published') and listed
-- nowhere: every assertion in "In no list" must keep failing for a link-only
-- recipe, whatever else changes. A sale through the link is an ordinary sale,
-- and a buyer keeps it when the post goes private.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(43);

-- ─── Fixtures ───────────────────────────────────────────────────────────────

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data, created_at)
values
  ('a5d50001-0000-4000-8000-000000000001'::uuid, 'link-recipe-seller@example.invalid',
   'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, timezone('utc'::text, now())),
  ('a5d50002-0000-4000-8000-000000000002'::uuid, 'link-recipe-buyer@example.invalid',
   'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, timezone('utc'::text, now())),
  ('a5d50003-0000-4000-8000-000000000003'::uuid, 'link-recipe-late@example.invalid',
   'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, timezone('utc'::text, now()));

update public.profiles
set username = 'linkrecipeseller', display_name = 'Link Recipe Seller'
where id = 'a5d50001-0000-4000-8000-000000000001'::uuid;

update public.profiles
set credits = 5000, promotional_credits = 0
where id in (
  'a5d50002-0000-4000-8000-000000000002'::uuid,
  'a5d50003-0000-4000-8000-000000000003'::uuid
);

insert into public.posts (id, user_id, visibility, category, source_kind, post_format, title, body)
values
  -- 1: public, with a recipe that passes the listing rules.
  ('b5d50001-0000-4000-8000-000000000001'::uuid, 'a5d50001-0000-4000-8000-000000000001'::uuid,
   'public', 'text', 'external', 'text', 'Listed recipe fixture post', 'A body long enough to read as real public content.'),
  -- 2: private, with a paid recipe that would pass them. The one shared by link.
  ('b5d50002-0000-4000-8000-000000000002'::uuid, 'a5d50001-0000-4000-8000-000000000001'::uuid,
   'private', 'text', 'external', 'text', 'Quorvessa recipe fixture post', 'A body long enough to read as real public content.'),
  -- 3: private, with a recipe short of the listing rules.
  ('b5d50003-0000-4000-8000-000000000003'::uuid, 'a5d50001-0000-4000-8000-000000000001'::uuid,
   'private', 'text', 'external', 'text', 'Ungraded recipe fixture post', 'A body long enough to read as real public content.'),
  -- 4: private, and stays private.
  ('b5d50004-0000-4000-8000-000000000004'::uuid, 'a5d50001-0000-4000-8000-000000000001'::uuid,
   'private', 'text', 'external', 'text', 'Private recipe fixture post', 'A body long enough to read as real public content.'),
  -- 5: private, hidden by moderation.
  ('b5d50005-0000-4000-8000-000000000005'::uuid, 'a5d50001-0000-4000-8000-000000000001'::uuid,
   'private', 'text', 'external', 'text', 'Hidden recipe fixture post', 'A body long enough to read as real public content.'),
  -- 6: private, with a paid recipe short of the listing rules. Sold from its link, then made public.
  ('b5d50006-0000-4000-8000-000000000006'::uuid, 'a5d50001-0000-4000-8000-000000000001'::uuid,
   'private', 'text', 'external', 'text', 'Sold ungraded recipe fixture post', 'A body long enough to read as real public content.');

update public.posts set review_status = 'hidden'
where id = 'b5d50005-0000-4000-8000-000000000005'::uuid;

insert into public.post_resource_bundles (
  id, post_id, owner_user_id, access_mode, status, title, summary, preview_text,
  prompt_text, price_usd_cents
)
values
  ('c5d50001-0000-4000-8000-000000000001'::uuid, 'b5d50001-0000-4000-8000-000000000001'::uuid,
   'a5d50001-0000-4000-8000-000000000001'::uuid, 'paid', 'published', 'Listed recipe fixture post',
   'The one recipe a list may show.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A listed prompt that is long enough to count as a real resource.', 500),
  ('c5d50002-0000-4000-8000-000000000002'::uuid, 'b5d50002-0000-4000-8000-000000000002'::uuid,
   'a5d50001-0000-4000-8000-000000000001'::uuid, 'paid', 'draft', 'Quorvessa recipe fixture post',
   'Sold from its link alone.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A link-only prompt that is long enough to count as a real resource.', 500),
  -- Its prompt is too short to count as a resource: the listing check refuses it.
  ('c5d50003-0000-4000-8000-000000000003'::uuid, 'b5d50003-0000-4000-8000-000000000003'::uuid,
   'a5d50001-0000-4000-8000-000000000001'::uuid, 'free', 'draft', 'Ungraded recipe fixture post',
   'Never held to the listing rules.', 'A preview long enough to satisfy the marketplace quality gate.',
   'too short', 0),
  ('c5d50004-0000-4000-8000-000000000004'::uuid, 'b5d50004-0000-4000-8000-000000000004'::uuid,
   'a5d50001-0000-4000-8000-000000000001'::uuid, 'paid', 'draft', 'Private recipe fixture post',
   'Stays with its private post.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A private prompt that is long enough to count as a real resource.', 500),
  ('c5d50005-0000-4000-8000-000000000005'::uuid, 'b5d50005-0000-4000-8000-000000000005'::uuid,
   'a5d50001-0000-4000-8000-000000000001'::uuid, 'paid', 'draft', 'Hidden recipe fixture post',
   'Its post is hidden in review.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A hidden prompt that is long enough to count as a real resource.', 500),
  -- Its prompt is too short to count as a resource, as the third's is.
  ('c5d50006-0000-4000-8000-000000000006'::uuid, 'b5d50006-0000-4000-8000-000000000006'::uuid,
   'a5d50001-0000-4000-8000-000000000001'::uuid, 'paid', 'draft', 'Sold ungraded recipe fixture post',
   'Sold by link before it was ever graded.', 'A preview long enough to satisfy the marketplace quality gate.',
   'too short', 500);

create function pg_temp.status(p_bundle_id uuid)
returns text
language sql
as $$
  select status from public.post_resource_bundles where id = p_bundle_id;
$$;

create function pg_temp.listable(p_bundle_id uuid)
returns boolean
language sql
as $$
  select coalesce(
    (select listable from public.marketplace_bundle_listings where bundle_id = p_bundle_id),
    false
  );
$$;

create function pg_temp.in_marketplace(p_bundle_id uuid)
returns boolean
language sql
as $$
  select exists (
    select 1
    from public.list_marketplace_resource_bundles('all', 'all', null, null, 'recent', 0, 100)
    where id = p_bundle_id
  );
$$;

-- ─── On offer from the link ─────────────────────────────────────────────────

select throws_ok(
  $$ update public.post_resource_bundles set status = 'published'
     where id = 'c5d50004-0000-4000-8000-000000000004'::uuid $$,
  'P0001',
  'Only public or link-only posts can publish resource bundles',
  'a recipe on a private post still cannot be published'
);

update public.posts set visibility = 'unlisted'
where id = 'b5d50002-0000-4000-8000-000000000002'::uuid;

select is(
  pg_temp.status('c5d50002-0000-4000-8000-000000000002'::uuid),
  'published',
  'a recipe is on offer once its post is shared by link'
);

update public.posts set visibility = 'unlisted'
where id = 'b5d50003-0000-4000-8000-000000000003'::uuid;

select is(
  pg_temp.status('c5d50003-0000-4000-8000-000000000003'::uuid),
  'published',
  'a link-only recipe is not held to the listing rules'
);

update public.posts set visibility = 'unlisted'
where id = 'b5d50005-0000-4000-8000-000000000005'::uuid;

select is(
  pg_temp.status('c5d50005-0000-4000-8000-000000000005'::uuid),
  'draft',
  'a post hidden in review offers nothing by link'
);

-- ─── In no list ─────────────────────────────────────────────────────────────

select ok(
  pg_temp.listable('c5d50001-0000-4000-8000-000000000001'::uuid)
  and pg_temp.in_marketplace('c5d50001-0000-4000-8000-000000000001'::uuid),
  'the public post''s recipe is listed, so these reads can tell'
);
select ok(
  not pg_temp.listable('c5d50002-0000-4000-8000-000000000002'::uuid),
  'a link-only recipe is not listable'
);
select ok(
  not pg_temp.in_marketplace('c5d50002-0000-4000-8000-000000000002'::uuid),
  'the marketplace list does not return a link-only recipe'
);
select ok(
  not exists (
    select 1
    from public.list_marketplace_resource_bundles('all', 'all', null, 'quorvessa', 'recent', 0, 100)
  ),
  'a marketplace search for its title finds nothing'
);
select is(
  (select count(*)::bigint from public.search_public_posts('quorvessa', null, null, null, 25)),
  0::bigint,
  'post search does not find the link-only post or its recipe'
);
select is(
  (public.get_creator_profile_stats('a5d50001-0000-4000-8000-000000000001'::uuid) ->> 'unlocks')::int,
  1,
  'the creator''s profile counts the public post''s recipe alone'
);

-- ─── A sale through the link is an ordinary sale ────────────────────────────

select is(
  public.unlock_post_resource_bundle_with_credits(
    'a5d50002-0000-4000-8000-000000000002'::uuid,
    'b5d50002-0000-4000-8000-000000000002'::uuid,
    500
  )->>'status',
  'completed',
  'a credits unlock of a link-only recipe settles at the price the buyer confirmed'
);
select is(
  (select credits from public.profiles where id = 'a5d50002-0000-4000-8000-000000000002'::uuid),
  4500,
  'the buyer is charged the price'
);
select is(
  (select array_agg(price_usd_cents) from public.post_resource_bundle_purchases
   where bundle_id = 'c5d50002-0000-4000-8000-000000000002'::uuid
     and buyer_user_id = 'a5d50002-0000-4000-8000-000000000002'::uuid),
  array[500],
  'and holds a purchase at that price'
);
select ok(
  not exists (
    select 1
    from public.list_showcase_top_sales_post_ids('all', null, 0, 100, 'all')
    where post_id = 'b5d50002-0000-4000-8000-000000000002'::uuid
  ),
  'a link-only post with a sale is not among the top sellers'
);
select is(
  (public.get_creator_profile_stats('a5d50001-0000-4000-8000-000000000001'::uuid) ->> 'totalUnlockSales')::int,
  0,
  'and its sale is not counted on the creator''s profile'
);
select ok(
  not pg_temp.listable('c5d50002-0000-4000-8000-000000000002'::uuid)
  and not pg_temp.in_marketplace('c5d50002-0000-4000-8000-000000000002'::uuid),
  'a sale does not list it either'
);

-- ─── Private: new sales stop, the buyer keeps theirs ────────────────────────

update public.posts set visibility = 'private'
where id = 'b5d50002-0000-4000-8000-000000000002'::uuid;

select is(
  pg_temp.status('c5d50002-0000-4000-8000-000000000002'::uuid),
  'draft',
  'the recipe is a draft once its post is private'
);
select is(
  public.unlock_post_resource_bundle_with_credits(
    'a5d50003-0000-4000-8000-000000000003'::uuid,
    'b5d50002-0000-4000-8000-000000000002'::uuid,
    500
  )->>'status',
  'not_found',
  'nobody new can buy it while the post is private'
);
select is(
  (select credits from public.profiles where id = 'a5d50003-0000-4000-8000-000000000003'::uuid),
  5000,
  'the refused unlock spends nothing'
);
select is(
  (select count(*)::int from public.post_resource_bundle_purchases
   where bundle_id = 'c5d50002-0000-4000-8000-000000000002'::uuid
     and buyer_user_id = 'a5d50002-0000-4000-8000-000000000002'::uuid),
  1,
  'the buyer keeps the purchase'
);

update public.posts set visibility = 'unlisted'
where id = 'b5d50002-0000-4000-8000-000000000002'::uuid;

select is(
  pg_temp.status('c5d50002-0000-4000-8000-000000000002'::uuid),
  'published',
  'shared by link again, the sold recipe is on offer again'
);

-- ─── Archived (the link deleted) and restored ───────────────────────────────

update public.posts set archived_at = timezone('utc'::text, now())
where id = 'b5d50002-0000-4000-8000-000000000002'::uuid;

select is(
  pg_temp.status('c5d50002-0000-4000-8000-000000000002'::uuid),
  'draft',
  'archiving a link-only post takes its recipe off offer'
);
select is(
  (select bundle_status from public.apply_post_resource_bundle_mutation(
     'b5d50002-0000-4000-8000-000000000002'::uuid,
     'a5d50001-0000-4000-8000-000000000001'::uuid,
     'Quorvessa recipe fixture post',
     'unlisted',
     '{"accessMode": "paid", "priceUsdCents": 500,
       "summary": "Sold from its link alone.",
       "previewText": "A preview long enough to satisfy the marketplace quality gate.",
       "resources": {"promptText": "A link-only prompt that is long enough to count as a real resource."}}'::jsonb
   )),
  'draft',
  'a save on an archived link-only post leaves its recipe a draft'
);

update public.posts set archived_at = null
where id = 'b5d50002-0000-4000-8000-000000000002'::uuid;

select is(
  pg_temp.status('c5d50002-0000-4000-8000-000000000002'::uuid),
  'published',
  'restoring it puts the recipe on offer again'
);

-- ─── A save on a link-only post ─────────────────────────────────────────────

select is(
  (select bundle_status from public.apply_post_resource_bundle_mutation(
     'b5d50002-0000-4000-8000-000000000002'::uuid,
     'a5d50001-0000-4000-8000-000000000001'::uuid,
     'Quorvessa recipe fixture post',
     'unlisted',
     '{"accessMode": "paid", "priceUsdCents": 500,
       "summary": "Sold from its link alone.",
       "previewText": "A preview long enough to satisfy the marketplace quality gate.",
       "resources": {"promptText": "A corrected link-only prompt, long enough to count as a real resource."}}'::jsonb
   )),
  'published',
  'a recipe saved on a link-only post is answered as on offer'
);
select is(
  pg_temp.status('c5d50002-0000-4000-8000-000000000002'::uuid),
  'published',
  'and is stored so'
);
select is(
  (select bundle_status from public.apply_post_resource_bundle_mutation(
     'b5d50004-0000-4000-8000-000000000004'::uuid,
     'a5d50001-0000-4000-8000-000000000001'::uuid,
     'Private recipe fixture post',
     'private',
     '{"accessMode": "paid", "priceUsdCents": 500,
       "summary": "Stays with its private post.",
       "previewText": "A preview long enough to satisfy the marketplace quality gate.",
       "resources": {"promptText": "A private prompt that is long enough to count as a real resource."}}'::jsonb
   )),
  'draft',
  'a recipe saved on a private post is still a draft'
);

-- ─── Public to link-only and back ───────────────────────────────────────────

insert into public.marketplace_assets (id, seller_user_id, post_id, type, title, price_usd_cents, status)
values
  ('95d50001-0000-4000-8000-000000000001'::uuid, 'a5d50001-0000-4000-8000-000000000001'::uuid,
   'b5d50001-0000-4000-8000-000000000001'::uuid, 'prompt_pack', 'Linked listing', 500, 'active');

update public.posts set visibility = 'unlisted'
where id = 'b5d50001-0000-4000-8000-000000000001'::uuid;

select is(
  pg_temp.status('c5d50001-0000-4000-8000-000000000001'::uuid),
  'published',
  'a public post moved to link-only keeps its recipe on offer'
);
select ok(
  not pg_temp.listable('c5d50001-0000-4000-8000-000000000001'::uuid)
  and not pg_temp.in_marketplace('c5d50001-0000-4000-8000-000000000001'::uuid),
  'and the recipe leaves the marketplace'
);
select is(
  (select status from public.marketplace_assets where id = '95d50001-0000-4000-8000-000000000001'::uuid),
  'unlisted',
  'its linked marketplace asset is unlisted'
);

update public.posts set visibility = 'public'
where id = 'b5d50001-0000-4000-8000-000000000001'::uuid;

select ok(
  pg_temp.status('c5d50001-0000-4000-8000-000000000001'::uuid) = 'published'
  and pg_temp.listable('c5d50001-0000-4000-8000-000000000001'::uuid),
  'back on public, a recipe that passes the listing rules is listed'
);

-- The listing rules are asked on the way to public.
update public.posts set visibility = 'public'
where id = 'b5d50003-0000-4000-8000-000000000003'::uuid;

select is(
  pg_temp.status('c5d50003-0000-4000-8000-000000000003'::uuid),
  'draft',
  'a link-only recipe short of the listing rules is a draft once its post is public'
);
select is(
  (select visibility from public.posts where id = 'b5d50003-0000-4000-8000-000000000003'::uuid),
  'public',
  'the post itself goes public'
);
select ok(
  not pg_temp.listable('c5d50003-0000-4000-8000-000000000003'::uuid),
  'and that recipe is not listed'
);

-- ─── A sold recipe that fails the listing rules, on the way to public ───────
--
-- The backstop under the services (PR 1031's review, findings 1 and 2). Both
-- saves grade a link-only post's recipe on offer before they make the post
-- public and refuse the save, so the post stays link-only and keeps selling
-- (post-update-service.ts, showcase-publish-service.ts). If a write reaches
-- the trigger anyway (another path, or the two graders disagreeing), a recipe
-- that fails the listing rules is still not listed, sold or not: it is a
-- draft until fixed, and whoever bought it keeps it.

update public.posts set visibility = 'unlisted'
where id = 'b5d50006-0000-4000-8000-000000000006'::uuid;

select is(
  pg_temp.status('c5d50006-0000-4000-8000-000000000006'::uuid),
  'published',
  'a paid recipe short of the listing rules is on offer from its link'
);
select is(
  public.unlock_post_resource_bundle_with_credits(
    'a5d50003-0000-4000-8000-000000000003'::uuid,
    'b5d50006-0000-4000-8000-000000000006'::uuid,
    500
  )->>'status',
  'completed',
  'and is bought through it'
);

update public.posts set visibility = 'public'
where id = 'b5d50006-0000-4000-8000-000000000006'::uuid;

select is(
  pg_temp.status('c5d50006-0000-4000-8000-000000000006'::uuid),
  'draft',
  'a sold recipe short of the listing rules is a draft once its post is public'
);
select ok(
  not pg_temp.listable('c5d50006-0000-4000-8000-000000000006'::uuid)
  and not pg_temp.in_marketplace('c5d50006-0000-4000-8000-000000000006'::uuid),
  'so it is not listed: a sale does not carry it past the listing rules'
);
select is(
  (select count(*)::int from public.post_resource_bundle_purchases
   where bundle_id = 'c5d50006-0000-4000-8000-000000000006'::uuid
     and buyer_user_id = 'a5d50003-0000-4000-8000-000000000003'::uuid),
  1,
  'its buyer keeps the purchase'
);
select is(
  public.unlock_post_resource_bundle_with_credits(
    'a5d50002-0000-4000-8000-000000000002'::uuid,
    'b5d50006-0000-4000-8000-000000000006'::uuid,
    500
  )->>'status',
  'not_found',
  'and nobody new can buy it until it passes'
);

-- ─── A retired recipe stays retired ─────────────────────────────────────────

select lives_ok(
  $$ select * from public.apply_post_resource_bundle_mutation(
       'b5d50002-0000-4000-8000-000000000002'::uuid,
       'a5d50001-0000-4000-8000-000000000001'::uuid,
       'Quorvessa recipe fixture post',
       'unlisted',
       '{"accessMode": "none"}'::jsonb
     ) $$,
  'removing a sold recipe from a link-only post is not refused'
);

update public.posts set visibility = 'unlisted'
where id = 'b5d50002-0000-4000-8000-000000000002'::uuid;

select ok(
  (select status = 'draft' and retired_at is not null from public.post_resource_bundles
   where id = 'c5d50002-0000-4000-8000-000000000002'::uuid),
  'a recipe its creator removed is not put back on offer by the link'
);

-- ─── Who may call the save ──────────────────────────────────────────────────

select ok(
  has_function_privilege('service_role', 'public.apply_post_resource_bundle_mutation(uuid, uuid, text, text, jsonb)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.apply_post_resource_bundle_mutation(uuid, uuid, text, text, jsonb)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.apply_post_resource_bundle_mutation(uuid, uuid, text, text, jsonb)', 'EXECUTE'),
  'the recipe save stays callable by the service role only'
);

select * from finish();

rollback;
