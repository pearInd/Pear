-- =============================================================================
-- PEAR · Supabase Setup V17 - brands (keys, allowed domains, limits) + brand_usage
-- =============================================================================
--
-- WHY THIS MIGRATION EXISTS
-- ─────────────────────────
-- The routes that cost money (live try-on session, photo try-on, photo estimate, the
-- photo classifiers) accepted anyone, and nothing said which store a call came from.
-- This adds one row per brand - its public key, the domains it may be embedded on, an
-- on/off switch and a monthly limit - and one counter per brand, day and kind of call.
--
--   Written by  pear-admin's Brands screen (brands) and Pear's server (brand_usage).
--   Read by     Pear lib/brands.js and pear-admin lib/brands.js.
--
-- monthly_limit counts TRY-ONS (kinds live_session + photo_tryon) per calendar month,
-- UTC. NULL = no limit. The classifier kinds are counted but do not use the limit up.
--
-- SAFE: additive - two new tables and one function, nothing existing is touched.
-- Running it twice changes nothing. Until it runs, the code logs "the brand tables are
-- missing" and blocks nobody, whatever BRAND_ENFORCE says.
--
-- HOW TO RUN: Supabase -> the APP project (the one holding `sessions`) -> SQL Editor ->
-- paste this file -> Run.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.brands (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name            TEXT        NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  public_key      TEXT        NOT NULL UNIQUE CHECK (public_key ~ '^pk_[A-Za-z0-9_-]{16,64}$'),
  allowed_domains TEXT[]      NOT NULL DEFAULT '{}',
  active          BOOLEAN     NOT NULL DEFAULT true,
  monthly_limit   INTEGER     CHECK (monthly_limit IS NULL OR monthly_limit >= 0),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.brand_usage (
  brand_id UUID    NOT NULL REFERENCES public.brands (id) ON DELETE CASCADE,
  day      DATE    NOT NULL,
  kind     TEXT    NOT NULL CHECK (length(kind) BETWEEN 1 AND 40),
  count    INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (brand_id, day, kind)
);

-- One atomic +1: two calls landing together are both counted.
CREATE OR REPLACE FUNCTION public.brand_usage_increment(p_brand_id UUID, p_day DATE, p_kind TEXT)
RETURNS VOID
LANGUAGE sql
SET search_path = ''
AS $$
  INSERT INTO public.brand_usage AS u (brand_id, day, kind, count)
  VALUES (p_brand_id, p_day, p_kind, 1)
  ON CONFLICT (brand_id, day, kind) DO UPDATE SET count = u.count + 1;
$$;

-- Same security model as `sessions`: RLS on, only the service role reads or writes.
ALTER TABLE public.brands      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.brand_usage ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "brands service role" ON public.brands;
CREATE POLICY "brands service role" ON public.brands
  FOR ALL TO service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "brand_usage service role" ON public.brand_usage;
CREATE POLICY "brand_usage service role" ON public.brand_usage
  FOR ALL TO service_role USING (true) WITH CHECK (true);

-- Postgres lets everyone call a new function, and Supabase exposes it to the browser key.
REVOKE ALL ON FUNCTION public.brand_usage_increment(UUID, DATE, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.brand_usage_increment(UUID, DATE, TEXT) TO service_role;
GRANT ALL ON public.brands, public.brand_usage TO service_role;

-- PostgREST picks the new tables up without waiting for its schema cache to expire.
NOTIFY pgrst, 'reload schema';
