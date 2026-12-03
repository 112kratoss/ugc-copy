-- Link-only posts (owner, 2026-12-02): "Anyone with the link" is a visibility
-- again. A creator shares a creation without putting it in Explore or the feed,
-- and whoever holds the link can open the post and, signed in, remix it.
--
-- The stored value is the `unlisted` the CHECK on posts.visibility has always
-- allowed. Product decision 12 (2026-10-17) stopped writing it: the trigger of
-- 20261017144307 stored a requested unlisted as private. This migration takes
-- that trigger away, so unlisted is stored as asked, and lets a remix of a
-- link-only post be credited and counted as one of a public post is.
--
-- What does not change:
--   * generations.is_public stays false for a link-only post
--     (sync_generation_exposure_with_post asks for 'public'), so nothing that
--     lists public creations, and no Data API read, shows it. The remix gate
--     reads the post itself (src/lib/remix-access.ts).
--   * every list of posts keeps asking for 'public': a link-only post is in no
--     feed, search, profile or sitemap.
--   * no stored row is rewritten. Production holds no unlisted post.
--
-- Deployment: applies before the code that writes unlisted; the app live during
-- the release sends no unlisted, so nothing changes for it.
--
-- Locks: ACCESS EXCLUSIVE on posts for the DROP TRIGGER, held to this file's
-- commit: no row is read or rewritten and what follows only defines functions,
-- so a few milliseconds. It waits behind any read of posts already running and
-- holds later reads while it waits, for 5 s at most (lock_timeout), after which
-- the migration fails with nothing applied and the release stops before any
-- code is deployed. Replacing the function with a pass-through would take no
-- table lock, and would leave a trigger named for a rule that is gone firing on
-- every write of a post; the drop was chosen, as 20261123070741 replaced a
-- trigger on posts under the same lock.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. A requested unlisted is stored as unlisted.
DROP TRIGGER IF EXISTS a_posts_store_unlisted_as_private ON public.posts;
DROP FUNCTION IF EXISTS public.store_unlisted_post_as_private();

-- 2. The credit a remix names. A link-only post is credited as a public one is:
--    the remix records the post and its creator. What a reader is shown of it is
--    the server's call (src/lib/post-remix-credit.ts): a post that is not public
--    gives no link and no title, and "Original by @creator" stays.
--    The body is 20261105175340's with the visibility test widened.
CREATE OR REPLACE FUNCTION public.remix_credit_from_source_post(p_source_generation_id uuid)
RETURNS TABLE (parent_post_id uuid, parent_user_id uuid, origin_user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.id, p.user_id, coalesce(p.remix_origin_user_id, source.remix_origin_user_id, p.user_id)
  FROM public.generations AS source
  JOIN public.posts AS p ON p.generation_id = source.id
  WHERE source.id = p_source_generation_id
    AND p.visibility IN ('public', 'unlisted')
    AND (
      p.user_id = source.user_id
      OR EXISTS (
        SELECT 1
        FROM public.profiles AS owner
        WHERE owner.id = source.user_id
          AND owner.merged_into_user_id = p.user_id
      )
    )
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.remix_credit_from_source_post(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remix_credit_from_source_post(uuid) TO service_role;

-- 3. The remix ledger. A finished remix of a link-only post is counted on it and
--    its creator is told, as for a public post: they shared the link and want to
--    know what came of it. The body is 20261105123244's with the visibility test
--    widened.
CREATE OR REPLACE FUNCTION public.record_completed_post_remix()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_post_id uuid;
  v_inserted_id uuid;
BEGIN
  IF NEW.status <> 'succeeded' OR NEW.source_generation_id IS NULL
    OR nullif(trim(NEW.output_url), '') IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT p.id INTO v_post_id
  FROM public.posts p JOIN public.generations source ON source.id = p.generation_id
  WHERE p.generation_id = NEW.source_generation_id
    AND (
      p.user_id = source.user_id
      OR EXISTS (
        SELECT 1
        FROM public.profiles AS owner
        WHERE owner.id = source.user_id
          AND owner.merged_into_user_id = p.user_id
      )
    )
    AND p.visibility IN ('public', 'unlisted')
    AND NEW.user_id NOT IN (SELECT public.linked_account_ids(p.user_id));
  IF v_post_id IS NULL THEN RETURN NEW; END IF;

  INSERT INTO public.completed_post_remixes(generation_id, post_id, actor_user_id, completed_at)
  VALUES (NEW.id, v_post_id, NEW.user_id, coalesce(NEW.completed_at, now()))
  ON CONFLICT (generation_id) DO NOTHING
  RETURNING generation_id INTO v_inserted_id;
  IF v_inserted_id IS NOT NULL THEN
    UPDATE public.posts SET remix_count = remix_count + 1 WHERE id = v_post_id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.record_completed_post_remix() FROM PUBLIC, anon, authenticated;

COMMIT;
