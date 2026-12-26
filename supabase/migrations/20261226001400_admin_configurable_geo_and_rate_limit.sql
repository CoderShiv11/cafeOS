-- Add admin-configurable per-session order rate limit to cafe_settings
-- (cafe_latitude, cafe_longitude, allowed_radius_meters already exist from 20261226000600)

ALTER TABLE public.cafe_settings
  ADD COLUMN IF NOT EXISTS order_rate_limit_per_session integer NOT NULL DEFAULT 5
    CHECK (order_rate_limit_per_session >= 1 AND order_rate_limit_per_session <= 100);
