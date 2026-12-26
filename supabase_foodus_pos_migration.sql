-- ==============================================================================
-- CHIMER SMART PAGER — FOODUS POS & KDS INTEGRATION MIGRATION
-- Run this script in the Supabase SQL Editor after supabase_schema_v3.sql
-- ==============================================================================

-- 1. Extend restaurants table with branding & Foodus POS configuration
ALTER TABLE public.restaurants
  ADD COLUMN IF NOT EXISTS chime_theme TEXT NOT NULL DEFAULT 'hospitality',
  ADD COLUMN IF NOT EXISTS voice_announce_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_paused BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS notes TEXT,
  ADD COLUMN IF NOT EXISTS pos_integration JSONB;

-- 2. Extend orders_queue table with Foodus POS mapping & archived status
ALTER TABLE public.orders_queue
  ADD COLUMN IF NOT EXISTS external_order_id TEXT,
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual';

-- Update status CHECK constraint to include 'archived'
ALTER TABLE public.orders_queue DROP CONSTRAINT IF EXISTS orders_queue_status_check;
ALTER TABLE public.orders_queue
  ADD CONSTRAINT orders_queue_status_check
  CHECK (status IN ('preparing', 'ready', 'completed', 'cancelled', 'archived'));

-- 3. Indexes for fast Foodus webhook lookups
CREATE INDEX IF NOT EXISTS idx_orders_queue_external_id
  ON public.orders_queue(restaurant_slug, external_order_id)
  WHERE external_order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_queue_source
  ON public.orders_queue(restaurant_slug, source);

-- 4. Refresh secure public view so staff_pin and pos_integration secrets stay private
CREATE OR REPLACE VIEW public.public_restaurant_view AS
SELECT
  id,
  slug,
  name,
  logo_url,
  theme_color,
  whatsapp_fallback_enabled,
  chime_theme,
  voice_announce_enabled,
  is_paused,
  COALESCE((pos_integration->>'enabled')::boolean, false) AS pos_enabled,
  created_at
FROM public.restaurants;

GRANT SELECT ON public.public_restaurant_view TO anon, authenticated;
