-- One-tap templates: presets on the single-generation path
-- (docs/plans/one-tap-templates-plan-2026-11-30.md, agreed by the owner on
-- 2026-12-01).
--
-- A preset is one generation chosen in advance except the person's files: a
-- model, its settings, a prompt the person never sees and the boxes they fill.
-- Its run is an ordinary generation started through `start_generation`, which
-- now records the preset version it ran (`generations.preset_version_id`), so
-- every read that serves a creation can tell a preset's result and keep the
-- prompt back.
--
-- Both tables are the server's alone: clients read presets through the API,
-- which never sends a version's model, settings, prompt or slot mapping.

-- One transaction, which the CLI does not open for a file by itself. Settlement
-- updates generations and then reads its linked tables; take generations first
-- so a settlement during the release cannot deadlock with this migration. The
-- lock waits at most five seconds: behind a long transaction on generations the
-- release fails and runs again, rather than every read and write of generations
-- queueing behind this file. Once held, nothing below reads the table's rows.
BEGIN;
SET LOCAL lock_timeout = '5s';

LOCK TABLE public.generations IN ACCESS EXCLUSIVE MODE;

CREATE TABLE public.generation_presets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE
    CHECK (
      char_length(slug) BETWEEN 3 AND 64
      AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
      -- Never an id's shape: /templates/<id> opens a canvas template.
      AND slug !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'live', 'disabled')),
  live_version_id uuid,
  available_web boolean NOT NULL DEFAULT true,
  available_mobile boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  -- Accounts that may open and run a staged version before it is live.
  tester_user_ids uuid[] NOT NULL DEFAULT '{}'::uuid[]
    CHECK (cardinality(tester_user_ids) <= 20),
  disabled_reason text
    CHECK (disabled_reason IS NULL OR char_length(disabled_reason) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT generation_presets_live_has_version
    CHECK (status <> 'live' OR live_version_id IS NOT NULL)
);

COMMENT ON TABLE public.generation_presets IS
  'One-tap templates: one row per template, its address, status, availability and live version. Server only.';

-- Immutable: a change is a new version, and publishing or rolling back moves
-- generation_presets.live_version_id.
CREATE TABLE public.generation_preset_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  preset_id uuid NOT NULL REFERENCES public.generation_presets (id) ON DELETE RESTRICT,
  version integer NOT NULL CHECK (version BETWEEN 1 AND 100000),
  -- What people see.
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  tagline text CHECK (tagline IS NULL OR char_length(tagline) <= 160),
  description text CHECK (description IS NULL OR char_length(description) <= 2000),
  output_kind text NOT NULL CHECK (output_kind IN ('image', 'video')),
  boxes jsonb NOT NULL
    CHECK (jsonb_typeof(boxes) = 'array' AND jsonb_array_length(boxes) BETWEEN 1 AND 8),
  demo jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(demo) = 'object'),
  -- What runs. Never sent to a client.
  model_kind text NOT NULL CHECK (model_kind IN ('image', 'video', 'motion')),
  model_id text NOT NULL CHECK (model_id ~ '^[a-z0-9][a-z0-9._-]{0,63}$'),
  settings jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(settings) = 'object'),
  prompt text NOT NULL CHECK (char_length(btrim(prompt)) BETWEEN 1 AND 5000),
  rules jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(rules) = 'object'),
  -- The record of what was staged.
  manifest_hash text NOT NULL CHECK (manifest_hash ~ '^[a-f0-9]{64}$'),
  verified_catalog_revision text NOT NULL
    CHECK (char_length(btrim(verified_catalog_revision)) BETWEEN 1 AND 128),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT generation_preset_versions_number_unique UNIQUE (preset_id, version),
  CONSTRAINT generation_preset_versions_preset_id_id_unique UNIQUE (preset_id, id)
);

COMMENT ON TABLE public.generation_preset_versions IS
  'One-tap templates: immutable staged versions. The prompt, model, settings and slot mapping never leave the server.';

-- The live version is one of the preset's own.
ALTER TABLE public.generation_presets
  ADD CONSTRAINT generation_presets_live_version_fk
  FOREIGN KEY (id, live_version_id)
  REFERENCES public.generation_preset_versions (preset_id, id);

CREATE TRIGGER generation_presets_touch_updated_at
BEFORE UPDATE ON public.generation_presets
FOR EACH ROW
EXECUTE FUNCTION public.touch_updated_at_column();

ALTER TABLE public.generation_presets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.generation_preset_versions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.generation_presets FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.generation_preset_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.generation_presets TO service_role;
GRANT SELECT, INSERT ON TABLE public.generation_preset_versions TO service_role;
-- New tables are born with the service role's full grant set; a version is
-- never changed or removed, and a preset is disabled rather than deleted.
REVOKE DELETE, TRUNCATE ON TABLE public.generation_presets FROM service_role;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.generation_preset_versions FROM service_role;

-- The preset version a generation ran, when it was a preset's run. A key
-- declared with the column it adds, which has no default, is valid at once:
-- every existing row holds null, so Postgres checks no row and scans nothing.
--
-- No index on it, on purpose. The key's own check from this side runs only when
-- a version is deleted or its id changes, and the service role does neither
-- (no UPDATE or DELETE on versions); nothing reads generations by version yet.
-- Building one here would scan all of generations under the lock above; the
-- first query that needs it brings it, built at a quiet hour.
ALTER TABLE public.generations
  ADD COLUMN preset_version_id uuid
    CONSTRAINT generations_preset_version_fk
    REFERENCES public.generation_preset_versions (id)
    ON DELETE RESTRICT;

-- A preset's demo media, meant for everyone: a public bucket that only the
-- service role writes, one folder per version (`<slug>/<version id>/`).
INSERT INTO storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
VALUES (
  'preset_media',
  'preset_media',
  true,
  52428800,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'video/mp4']::text[]
)
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- start_generation records the preset version a run belongs to. The new
-- argument comes last with a default, so a call that does not name it (the
-- code deployed while this migration is applied, every other start) behaves
-- exactly as before. The old signature is dropped rather than overloaded: two
-- candidates for a call without the argument would refuse it.
DROP FUNCTION public.start_generation(uuid, integer, text, text, text, integer, text, uuid, jsonb, text);

CREATE FUNCTION public.start_generation(
  p_user_id uuid,
  p_cost integer,
  p_model text,
  p_prompt text,
  p_category text,
  p_duration integer,
  p_creation_mode text,
  p_source_generation_id uuid,
  p_workflow_settings jsonb,
  p_client_request_key_hash text,
  p_preset_version_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_credits integer;
  v_existing public.generations%ROWTYPE;
  v_generation_id uuid;
BEGIN
  IF p_cost IS NULL OR p_cost < 0 THEN
    RETURN jsonb_build_object('status', 'invalid_cost');
  END IF;

  IF p_user_id IS NULL
     OR nullif(btrim(p_model), '') IS NULL
     OR nullif(btrim(p_category), '') IS NULL
     OR btrim(p_category) NOT IN ('image', 'video', 'audio')
     OR (p_duration IS NOT NULL AND p_duration < 0)
     OR (p_creation_mode IS NOT NULL AND p_creation_mode <> 'motion') THEN
    RETURN jsonb_build_object('status', 'invalid_request');
  END IF;

  IF p_client_request_key_hash IS NOT NULL
     AND p_client_request_key_hash !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('status', 'invalid_idempotency_key');
  END IF;

  SELECT credits
  INTO v_credits
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'profile_not_found');
  END IF;

  IF p_client_request_key_hash IS NOT NULL THEN
    SELECT *
    INTO v_existing
    FROM public.generations
    WHERE user_id = p_user_id
      AND client_request_key_hash = p_client_request_key_hash
    FOR UPDATE;

    IF FOUND THEN
      IF v_existing.prediction_id IS NOT NULL THEN
        RETURN jsonb_build_object(
          'status', 'already_started',
          'generation_id', v_existing.id,
          'prediction_id', v_existing.prediction_id,
          'remaining_credits', v_credits,
          'cost', v_existing.cost
        );
      END IF;

      IF v_existing.status IN ('pending', 'waiting', 'processing') THEN
        RETURN jsonb_build_object(
          'status', 'in_progress',
          'generation_id', v_existing.id,
          'remaining_credits', v_credits,
          'cost', v_existing.cost
        );
      END IF;

      RETURN jsonb_build_object(
        'status', 'key_already_used',
        'generation_id', v_existing.id,
        'remaining_credits', v_credits,
        'cost', v_existing.cost
      );
    END IF;
  END IF;

  IF v_credits < p_cost THEN
    RETURN jsonb_build_object(
      'status', 'insufficient_credits',
      'remaining_credits', v_credits,
      'required_credits', p_cost
    );
  END IF;

  UPDATE public.profiles
  SET credits = credits - p_cost
  WHERE id = p_user_id
  RETURNING credits INTO v_credits;

  INSERT INTO public.generations (
    user_id,
    model,
    cost,
    duration,
    client_request_key_hash,
    prompt,
    category,
    creation_mode,
    source_generation_id,
    workflow_settings,
    preset_version_id,
    prediction_id,
    status
  )
  VALUES (
    p_user_id,
    btrim(p_model),
    p_cost,
    p_duration,
    p_client_request_key_hash,
    nullif(left(coalesce(p_prompt, ''), 5000), ''),
    btrim(p_category),
    p_creation_mode,
    p_source_generation_id,
    coalesce(p_workflow_settings, '{}'::jsonb),
    p_preset_version_id,
    null,
    'pending'
  )
  RETURNING id INTO v_generation_id;

  RETURN jsonb_build_object(
    'status', 'started',
    'generation_id', v_generation_id,
    'remaining_credits', v_credits,
    'cost', p_cost
  );
END;
$$;

REVOKE ALL ON FUNCTION public.start_generation(uuid, integer, text, text, text, integer, text, uuid, jsonb, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.start_generation(uuid, integer, text, text, text, integer, text, uuid, jsonb, text, uuid) FROM anon;
REVOKE ALL ON FUNCTION public.start_generation(uuid, integer, text, text, text, integer, text, uuid, jsonb, text, uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.start_generation(uuid, integer, text, text, text, integer, text, uuid, jsonb, text, uuid) TO service_role;

COMMIT;
