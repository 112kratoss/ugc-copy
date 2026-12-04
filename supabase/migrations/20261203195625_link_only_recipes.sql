-- A recipe on a link-only post (decision D5 of link-only sharing; accepted by the
-- owner 2026-12-02, built on their word of 2026-12-04).
--
-- "Anyone with the link" (posts.visibility = 'unlisted') is a post on show to
-- whoever holds its link and in no list. Until now its recipe was a draft: only
-- a public post could hold a published one, so a link-only post with a paid
-- recipe had nothing to unlock and no Remix. From here a recipe is on offer
-- (status 'published') while its post is public or link-only and not archived.
--
-- What does not change, and why a link-only recipe is in no list:
--   * no function that takes money or records a sale is touched. They ask for
--     'published' and nothing else (unlock_post_resource_bundle_with_credits,
--     unlock_free_post_resource_bundle, get_post_resource_bundle_cash_quote,
--     record_post_resource_bundle_cash_order, create_mobile_purchase_intent,
--     complete_mobile_post_resource_purchase, complete_mobile_purchase), so a
--     sale through a link is an ordinary sale.
--   * every list asks for a public post itself: marketplace_bundle_listings
--     .listable (refresh_marketplace_bundle_listings), which
--     list_marketplace_resource_bundles, search_recipes_corrected_query and the
--     search terms read; post_search_documents (public posts only), which
--     search_public_posts and search_blended_posts read;
--     list_showcase_top_sales_post_ids; get_creator_profile_stats.
--   * post_resource_bundles grants nothing to anon or authenticated, so the
--     Data API reads none. What a link holder reads of a recipe they have not
--     bought is app code (hydrateBundleRows in post-resource-bundles-server.ts).
--   * the linked marketplace asset stays unlisted off a public post.
--   * a buyer keeps what they bought whatever the post becomes: reads of a
--     bought recipe go by the purchase row.
--
-- Listing rules (marketplace_resource_bundle_quality_issue: title, preview,
-- creator name) are asked when a post goes public, not while it is link-only.
-- A recipe that reaches public from a link-only post already published is
-- graded there: one that fails goes back to a draft, as a draft from a private
-- post stays one, and it has no exception for a recipe people bought. That
-- demotion is the backstop, not the path: both saves (post-update-service.ts,
-- showcase-publish-service.ts) grade a link-only post's recipe on offer before
-- they make the post public, sold or not, and refuse the save with the
-- listing's message, so the post stays link-only and its recipe keeps
-- selling. The trigger is reached only by a write that got past them (another
-- path, or the TypeScript and SQL graders disagreeing), and then the rule it
-- keeps is the listing's: a recipe that fails the listing rules is not listed
-- publicly, whoever bought it. Its buyers keep what they bought (reads of a
-- bought recipe go by the purchase row), and nobody new buys it until its
-- creator fixes it. Skipping the demotion for a sold recipe would instead put
-- an ungraded recipe in the marketplace on the strength of one sale by link.
--
-- No stored row is written. A recipe saved on a link-only post before this
-- file (production wrote its first unlisted post on 2026-12-03) stays a draft
-- until its post's next save or visibility change, which is when the trigger
-- and the save below run. Rewriting recipe rows from a migration is refused by
-- composer-prompt-boilerplate.test.ts, for the triggers such a write fires.
--
-- Deployment: applies before the code that reads a link-only recipe. Between
-- the two (the minutes of one release), a recipe a save puts on offer on a
-- link-only post is still answered as none by the code then live, which reads
-- a recipe's post as public only, and its buy paths refuse through that same
-- read: nothing is sold early.
--
-- Locks: none on a table. Three functions are replaced (a catalog write each).

BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. The write rule: published on a post on show. The body is 20260901175000's
--    with that one test widened.
CREATE OR REPLACE FUNCTION public.validate_post_resource_bundle_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_post public.posts%ROWTYPE;
BEGIN
  SELECT *
  INTO v_post
  FROM public.posts
  WHERE id = NEW.post_id;

  IF NOT FOUND THEN
    IF TG_OP = 'UPDATE' THEN
      -- Mid-erasure referential maintenance (e.g. marketplace_assets
      -- ON DELETE SET NULL) can reach a bundle whose post the same cascade
      -- already removed. The bundle row itself is about to cascade away.
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Attached post not found';
  END IF;

  IF NEW.owner_user_id <> v_post.user_id THEN
    RAISE EXCEPTION 'Bundle owner must match post owner';
  END IF;

  -- On offer from a post on show: a public one, or one shared by link
  -- ("Anyone with the link", stored unlisted). Listing is a separate question,
  -- asked of the post by every list.
  IF NEW.status = 'published' AND coalesce(v_post.visibility, '') NOT IN ('public', 'unlisted') THEN
    RAISE EXCEPTION 'Only public or link-only posts can publish resource bundles';
  END IF;

  IF NEW.access_mode = 'free' AND NEW.price_usd_cents <> 0 THEN
    RAISE EXCEPTION 'Free bundles must have a zero price';
  END IF;

  IF NEW.access_mode = 'paid'
    AND (NEW.price_usd_cents < 10 OR NEW.price_usd_cents % 10 <> 0) THEN
    RAISE EXCEPTION 'Paid bundles must cost at least 10 tokens and use 10-token increments';
  END IF;

  IF jsonb_typeof(coalesce(NEW.resource_sections, '[]'::jsonb)) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Resource sections must be an array';
  END IF;

  IF jsonb_typeof(coalesce(NEW.resource_items, '[]'::jsonb)) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Resource items must be an array';
  END IF;

  -- This also adds missing stable IDs and global scopes. Media-scope membership is
  -- checked by the API because new-post bundles are persisted before post_media.
  NEW.resource_items := public.normalize_post_resource_items(NEW.resource_items);

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(coalesce(NEW.resource_sections, '[]'::jsonb)) AS section
    WHERE nullif(btrim(coalesce(section->>'id', '')), '') IS NULL
  ) THEN
    RAISE EXCEPTION 'Resource sections must include a stable id';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(coalesce(NEW.resource_sections, '[]'::jsonb)) AS section
    WHERE coalesce(nullif(btrim(section->>'kind'), ''), 'other') NOT IN (
      'global',
      'scene',
      'shot',
      'frame',
      'variation',
      'workflow_step',
      'asset_group',
      'chapter',
      'other'
    )
  ) THEN
    RAISE EXCEPTION 'Choose a valid resource section kind';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (
      SELECT btrim(section->>'id') AS section_id
      FROM jsonb_array_elements(coalesce(NEW.resource_sections, '[]'::jsonb)) AS section
      GROUP BY btrim(section->>'id')
      HAVING count(*) > 1
    ) duplicates
  ) THEN
    RAISE EXCEPTION 'Resource sections must have unique ids';
  END IF;

  IF EXISTS (
    WITH section_ids AS (
      SELECT btrim(section->>'id') AS section_id
      FROM jsonb_array_elements(coalesce(NEW.resource_sections, '[]'::jsonb)) AS section
      WHERE nullif(btrim(coalesce(section->>'id', '')), '') IS NOT NULL
    )
    SELECT 1
    FROM jsonb_array_elements(coalesce(NEW.resource_items, '[]'::jsonb)) AS item
    WHERE nullif(btrim(coalesce(item->>'sectionId', '')), '') IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM section_ids
        WHERE section_ids.section_id = btrim(item->>'sectionId')
      )
  ) THEN
    RAISE EXCEPTION 'Resource item sectionId must reference an existing resource section';
  END IF;

  IF nullif(btrim(coalesce(NEW.workflow_share_url, '')), '') IS NOT NULL
    AND NEW.workflow_share_url !~* '^https?://' THEN
    RAISE EXCEPTION 'Workflow links must start with http:// or https://';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(coalesce(NEW.attachments, '[]'::jsonb)) AS attachment
    WHERE coalesce(attachment->>'kind', 'link') = 'link'
      AND nullif(btrim(coalesce(attachment->>'url', '')), '') IS NOT NULL
      AND attachment->>'url' !~* '^https?://'
  ) THEN
    RAISE EXCEPTION 'Unlock links must start with http:// or https://';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(coalesce(NEW.resource_items, '[]'::jsonb)) AS item
    WHERE nullif(btrim(coalesce(item->>'externalUrl', '')), '') IS NOT NULL
      AND item->>'externalUrl' !~* '^https?://'
  ) THEN
    RAISE EXCEPTION 'Resource links must start with http:// or https://';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(coalesce(NEW.attachments, '[]'::jsonb)) AS attachment
    WHERE coalesce(attachment->>'kind', 'link') = 'file'
      AND (
        nullif(btrim(coalesce(attachment->>'storagePath', '')), '') IS NULL
        OR btrim(attachment->>'storagePath') !~ ('^' || NEW.owner_user_id::text || '/')
        OR btrim(attachment->>'storagePath') LIKE '%..%'
        OR btrim(attachment->>'storagePath') ~ '[\\]'
      )
  ) THEN
    RAISE EXCEPTION 'Uploaded unlock files must belong to the creator publishing this post';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(coalesce(NEW.resource_items, '[]'::jsonb)) AS item
    WHERE nullif(btrim(coalesce(item->>'storagePath', '')), '') IS NOT NULL
      AND (
        btrim(item->>'storagePath') !~ ('^' || NEW.owner_user_id::text || '/')
        OR btrim(item->>'storagePath') LIKE '%..%'
        OR btrim(item->>'storagePath') ~ '[\\]'
      )
  ) THEN
    RAISE EXCEPTION 'Uploaded resource files must belong to the creator publishing this post';
  END IF;

  IF nullif(btrim(coalesce(NEW.prompt_text, '')), '') IS NULL
    AND nullif(btrim(coalesce(NEW.notes_markdown, '')), '') IS NULL
    AND nullif(btrim(coalesce(NEW.workflow_share_url, '')), '') IS NULL
    AND NEW.workflow_snapshot IS NULL
    AND jsonb_array_length(coalesce(NEW.attachments, '[]'::jsonb)) = 0
    AND NEW.allow_remix IS NOT TRUE
    AND jsonb_array_length(coalesce(NEW.resource_items, '[]'::jsonb)) = 0 THEN
    RAISE EXCEPTION 'Add content for at least one unlock item before publishing';
  END IF;

  RETURN NEW;
END;
$$;

-- 2. A recipe follows its post's exposure. The body is 20261027172920's with a
--    middle state: on show by link.
CREATE OR REPLACE FUNCTION public.sync_post_resource_bundle_exposure()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_listed boolean := NEW.visibility = 'public' AND NEW.archived_at IS NULL;
  v_by_link boolean := NEW.visibility = 'unlisted' AND NEW.archived_at IS NULL;
BEGIN
  IF v_listed THEN
    -- A recipe on offer from a link-only post was never graded: the listing
    -- rules are asked here, where it would be listed. One that fails is a
    -- draft again. Only on the way in from link-only, so a public post's
    -- published recipe is never regraded by a save that restates public.
    IF OLD.visibility = 'unlisted' THEN
      UPDATE public.post_resource_bundles AS bundles
      SET status = 'draft',
          updated_at = timezone('utc'::text, now())
      WHERE bundles.post_id = NEW.id
        AND bundles.owner_user_id = NEW.user_id
        AND bundles.status = 'published'
        AND public.post_resource_bundle_quality_issue_for(bundles.id) IS NOT NULL;
    END IF;

    -- A retired recipe was removed by its creator; only saving a recipe on the
    -- post again brings it back. Any other draft, sold or not, is listed only
    -- if it passes the gate a publishing write applies: a sold recipe's
    -- content can change now, including while its post was private, where a
    -- save is not graded.
    UPDATE public.post_resource_bundles AS bundles
    SET status = 'published',
        updated_at = timezone('utc'::text, now())
    WHERE bundles.post_id = NEW.id
      AND bundles.owner_user_id = NEW.user_id
      AND bundles.status IS DISTINCT FROM 'published'
      AND bundles.retired_at IS NULL
      AND public.post_resource_bundle_quality_issue_for(bundles.id) IS NULL;
  ELSIF v_by_link THEN
    -- On offer from the link, ungraded: the listing rules wait for public. A
    -- retired recipe stays retired, and a post moderation hid offers nothing
    -- (the listing check says the same of a public one).
    UPDATE public.post_resource_bundles AS bundles
    SET status = 'published',
        updated_at = timezone('utc'::text, now())
    WHERE bundles.post_id = NEW.id
      AND bundles.owner_user_id = NEW.user_id
      AND bundles.status IS DISTINCT FROM 'published'
      AND bundles.retired_at IS NULL
      AND coalesce(NEW.review_status, 'visible') <> 'hidden';

    -- Never in the marketplace: the linked asset is unlisted off a public post.
    UPDATE public.marketplace_assets AS assets
    SET status = 'unlisted',
        updated_at = timezone('utc'::text, now())
    WHERE assets.post_id = NEW.id
      AND assets.seller_user_id = NEW.user_id
      AND assets.status = 'active';
  ELSE
    UPDATE public.post_resource_bundles AS bundles
    SET status = 'draft',
        updated_at = timezone('utc'::text, now())
    WHERE bundles.post_id = NEW.id
      AND bundles.owner_user_id = NEW.user_id
      AND bundles.status IS DISTINCT FROM 'draft';

    UPDATE public.marketplace_assets AS assets
    SET status = 'unlisted',
        updated_at = timezone('utc'::text, now())
    WHERE assets.post_id = NEW.id
      AND assets.seller_user_id = NEW.user_id
      AND assets.status = 'active';
  END IF;

  -- Unchanged: a linked marketplace asset that was unlisted by the post
  -- leaving public comes back only for a sold recipe on a post moderation
  -- still shows.
  IF v_listed AND coalesce(NEW.review_status, 'visible') = 'visible' THEN
    UPDATE public.marketplace_assets AS assets
    SET status = 'active',
        updated_at = timezone('utc'::text, now())
    WHERE assets.post_id = NEW.id
      AND assets.seller_user_id = NEW.user_id
      AND assets.status = 'unlisted'
      AND EXISTS (
        SELECT 1
        FROM public.post_resource_bundles AS bundles
        JOIN public.post_resource_bundle_purchases AS purchases
          ON purchases.bundle_id = bundles.id
        WHERE bundles.post_id = NEW.id
          AND bundles.owner_user_id = NEW.user_id
          AND purchases.price_usd_cents > 0
      );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_post_resource_bundle_exposure()
  FROM PUBLIC, anon, authenticated;

-- 3. A recipe saved on a link-only post is on offer. The save itself
--    (apply_post_resource_bundle_mutation_unlocked_20260806, untouched) writes
--    'published' for a public post, after the listing check, and a draft for
--    any other; this wrapper, which already holds the recipe's row lock, puts
--    the draft on offer when the post is on show by link. The body is
--    20261027172920's with that step added.
CREATE OR REPLACE FUNCTION public.apply_post_resource_bundle_mutation(
  p_post_id uuid,
  p_owner_user_id uuid,
  p_post_title text,
  p_post_visibility text,
  p_bundle jsonb
)
RETURNS TABLE(bundle_id uuid, bundle_status text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_existing_bundle_id uuid;
  v_bundle_id uuid;
  v_bundle_status text;
BEGIN
  -- Purchase completion takes this same row lock before inserting the canonical
  -- purchase. A save and a sale therefore serialize: whichever commits first
  -- decides which revision the buyer pins, and neither is refused.
  SELECT bundles.id
  INTO v_existing_bundle_id
  FROM public.post_resource_bundles AS bundles
  WHERE bundles.post_id = p_post_id
    AND bundles.owner_user_id = p_owner_user_id
  FOR UPDATE;

  -- accessMode 'none' deletes the row in here; for a recipe that anyone has,
  -- post_resource_bundles_retire_instead_of_delete turns that into a retirement.
  SELECT mutation.bundle_id, mutation.bundle_status
  INTO v_bundle_id, v_bundle_status
  FROM public.apply_post_resource_bundle_mutation_unlocked_20260806(
    p_post_id,
    p_owner_user_id,
    p_post_title,
    p_post_visibility,
    p_bundle
  ) AS mutation;

  -- A recipe saved again after it was retired is the post's recipe again. A
  -- save on a public post clears the marker by itself
  -- (post_resource_bundles_clear_retirement); one on a private post keeps the
  -- recipe a draft, and the marker would keep the exposure sync from ever
  -- listing it.
  IF v_bundle_id IS NOT NULL THEN
    UPDATE public.post_resource_bundles AS bundles
    SET retired_at = NULL
    WHERE bundles.id = v_bundle_id
      AND bundles.retired_at IS NOT NULL;
  END IF;

  -- On show by link: on offer. Asked of the stored post, not the argument
  -- alone, so an archived post's recipe stays a draft and one moderation hid
  -- offers nothing, as the exposure sync holds.
  IF v_bundle_id IS NOT NULL AND p_post_visibility = 'unlisted' THEN
    UPDATE public.post_resource_bundles AS bundles
    SET status = 'published',
        updated_at = timezone('utc'::text, now())
    FROM public.posts AS posts
    WHERE bundles.id = v_bundle_id
      AND posts.id = bundles.post_id
      AND posts.visibility = 'unlisted'
      AND posts.archived_at IS NULL
      AND coalesce(posts.review_status, 'visible') <> 'hidden'
      AND bundles.status IS DISTINCT FROM 'published';

    -- The answer is what is stored, whether or not that step wrote.
    SELECT bundles.status INTO v_bundle_status
    FROM public.post_resource_bundles AS bundles
    WHERE bundles.id = v_bundle_id;
  END IF;

  RETURN QUERY SELECT v_bundle_id, v_bundle_status;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_post_resource_bundle_mutation(uuid, uuid, text, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_post_resource_bundle_mutation(uuid, uuid, text, text, jsonb)
  TO service_role;

COMMIT;
