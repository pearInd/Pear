-- =============================================================================
-- PEAR · Supabase Setup V24 - user_passkeys (sign in with face or fingerprint)
-- =============================================================================
-- One row per passkey a shopper added after entering the e-mailed code
-- (lib/passkeys.js). Only the PUBLIC key is stored: a face or a fingerprint never
-- leaves the shopper's device and never reaches us.
--
-- SAFE: one new table, nothing existing is touched. Running it twice changes nothing.
-- Until it runs, the fitting room shows no passkey button and works with the code only.
--
-- HOW TO RUN: Supabase -> the APP project (the one holding `users`) -> SQL Editor ->
-- paste this file -> Run.
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.user_passkeys (
  credential_id     TEXT        PRIMARY KEY,
  user_id           UUID        NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  rp_id             TEXT        NOT NULL,
  public_key        TEXT        NOT NULL,
  counter           BIGINT      NOT NULL DEFAULT 0,
  transports        TEXT[]      NOT NULL DEFAULT '{}',
  last_challenge_ms BIGINT      NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_user_passkeys_user ON public.user_passkeys (user_id);

-- Same security model as `users`: RLS on, only the service role reads or writes.
ALTER TABLE public.user_passkeys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_passkeys FROM anon, authenticated;
GRANT ALL ON public.user_passkeys TO service_role;
DROP POLICY IF EXISTS "user_passkeys service role" ON public.user_passkeys;
CREATE POLICY "user_passkeys service role" ON public.user_passkeys
  FOR ALL TO service_role USING (true) WITH CHECK (true);
NOTIFY pgrst, 'reload schema';
