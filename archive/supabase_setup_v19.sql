-- PEAR · Supabase Setup V19 - a colour per brand.
-- Run in the APP project's SQL editor (the one holding `sessions` and `brands`). Additive; safe to re-run.
-- Read by Pear's /api/brand-session (themes the store's button and the fitting room) and the admin.
ALTER TABLE public.brands ADD COLUMN IF NOT EXISTS color TEXT CHECK (color IS NULL OR color ~ '^#[0-9a-f]{6}$');
UPDATE public.brands SET color = '#e21836' WHERE lower(name) = 'fox' AND color IS NULL;   -- FOX red
NOTIFY pgrst, 'reload schema';
