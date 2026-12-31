-- Migrasi idempotent: pastikan kolom opsional is_active, last_sync_at, dan config_hash tersedia di public.router_configs
ALTER TABLE public.router_configs
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

ALTER TABLE public.router_configs
  ADD COLUMN IF NOT EXISTS last_sync_at timestamptz;

ALTER TABLE public.router_configs
  ADD COLUMN IF NOT EXISTS config_hash text;

-- Segarkan cache skema PostgREST (Supabase) agar kolom baru langsung dikenali
NOTIFY pgrst, 'reload schema';
