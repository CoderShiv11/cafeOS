-- Atomic per-session / per-device / per-IP order rate limits & non-PII location logging

CREATE TABLE IF NOT EXISTS public.order_rate_limits (
  key text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  count integer NOT NULL DEFAULT 1
);

ALTER TABLE public.order_rate_limits ENABLE ROW LEVEL SECURITY;
-- Zero anon/authenticated policies; accessed exclusively via service_role RPC

CREATE OR REPLACE FUNCTION public.check_order_rate_limit(
  p_key text,
  p_limit integer,
  p_window_seconds integer DEFAULT 3600
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_window interval := make_interval(secs => p_window_seconds);
  v_row public.order_rate_limits%ROWTYPE;
BEGIN
  INSERT INTO public.order_rate_limits (key, window_start, count)
  VALUES (p_key, v_now, 1)
  ON CONFLICT (key) DO UPDATE
  SET
    count = CASE
      WHEN public.order_rate_limits.window_start + v_window <= v_now THEN 1
      ELSE public.order_rate_limits.count + 1
    END,
    window_start = CASE
      WHEN public.order_rate_limits.window_start + v_window <= v_now THEN v_now
      ELSE public.order_rate_limits.window_start
    END
  RETURNING * INTO v_row;

  IF v_row.count > p_limit THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'remaining', 0,
      'retryAfterSeconds', GREATEST(1, ceil(extract(epoch FROM ((v_row.window_start + v_window) - v_now)))::integer)
    );
  END IF;

  RETURN jsonb_build_object(
    'allowed', true,
    'remaining', GREATEST(0, p_limit - v_row.count),
    'retryAfterSeconds', 0
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_order_rate_limit(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_order_rate_limit(text, integer, integer) TO service_role;

-- Non-PII order security metadata (no raw coordinates or raw IP stored)
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS location_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS client_ip_hash text,
  ADD COLUMN IF NOT EXISTS distance_bucket text;
