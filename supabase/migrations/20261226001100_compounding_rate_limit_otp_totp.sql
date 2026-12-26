-- Strict Compounding Rate Limiting, Admin Login OTPs, and Admin TOTP Secrets

ALTER TABLE public.rate_limit_buckets
  ADD COLUMN IF NOT EXISTS strikes integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS blocked_until timestamptz NULL,
  ADD COLUMN IF NOT EXISTS last_violation_at timestamptz NULL;

CREATE OR REPLACE FUNCTION public.check_compounding_rate_limit(
  p_key text,
  p_limit integer,
  p_window_seconds integer,
  p_base_penalty_seconds integer DEFAULT 30,
  p_max_penalty_seconds integer DEFAULT 3600,
  p_strike_decay_seconds integer DEFAULT 3600
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_new_reset timestamptz := v_now + make_interval(secs => p_window_seconds);
  v_row public.rate_limit_buckets%ROWTYPE;
  v_strikes integer;
  v_penalty integer;
BEGIN
  INSERT INTO public.rate_limit_buckets (bucket_key, request_count, reset_at, strikes)
  VALUES (p_key, 0, v_new_reset, 0)
  ON CONFLICT (bucket_key) DO NOTHING;

  SELECT * INTO v_row
  FROM public.rate_limit_buckets
  WHERE bucket_key = p_key
  FOR UPDATE;

  -- If currently under a compounding block, escalate strikes and extend block
  IF v_row.blocked_until IS NOT NULL AND v_row.blocked_until > v_now THEN
    v_strikes := LEAST(12, COALESCE(v_row.strikes, 0) + 1);
    v_penalty := LEAST(
      p_max_penalty_seconds,
      p_base_penalty_seconds * power(2, GREATEST(0, LEAST(v_strikes - 1, 10)))::integer
    );
    UPDATE public.rate_limit_buckets
    SET
      strikes = v_strikes,
      last_violation_at = v_now,
      blocked_until = GREATEST(v_row.blocked_until, v_now + make_interval(secs => v_penalty))
    WHERE bucket_key = p_key
    RETURNING * INTO v_row;

    RETURN jsonb_build_object(
      'allowed', false,
      'remaining', 0,
      'strikes', v_row.strikes,
      'retryAfterSeconds', GREATEST(1, ceil(extract(epoch FROM (v_row.blocked_until - v_now)))::integer)
    );
  END IF;

  -- Decay strikes after clean cooldown period
  v_strikes := COALESCE(v_row.strikes, 0);
  IF v_row.last_violation_at IS NOT NULL
     AND v_row.last_violation_at + make_interval(secs => p_strike_decay_seconds) <= v_now THEN
    v_strikes := 0;
  END IF;

  IF v_row.reset_at <= v_now THEN
    UPDATE public.rate_limit_buckets
    SET
      request_count = 1,
      reset_at = v_new_reset,
      strikes = v_strikes,
      blocked_until = NULL
    WHERE bucket_key = p_key
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.rate_limit_buckets
    SET
      request_count = v_row.request_count + 1,
      strikes = v_strikes
    WHERE bucket_key = p_key
    RETURNING * INTO v_row;
  END IF;

  IF v_row.request_count > p_limit THEN
    v_strikes := LEAST(12, v_strikes + 1);
    v_penalty := LEAST(
      p_max_penalty_seconds,
      p_base_penalty_seconds * power(2, GREATEST(0, LEAST(v_strikes - 1, 10)))::integer
    );
    UPDATE public.rate_limit_buckets
    SET
      strikes = v_strikes,
      last_violation_at = v_now,
      blocked_until = v_now + make_interval(secs => v_penalty)
    WHERE bucket_key = p_key
    RETURNING * INTO v_row;

    RETURN jsonb_build_object(
      'allowed', false,
      'remaining', 0,
      'strikes', v_row.strikes,
      'retryAfterSeconds', v_penalty
    );
  END IF;

  RETURN jsonb_build_object(
    'allowed', true,
    'remaining', GREATEST(0, p_limit - v_row.request_count),
    'strikes', v_row.strikes,
    'retryAfterSeconds', 0
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_compounding_rate_limit(text, integer, integer, integer, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_compounding_rate_limit(text, integer, integer, integer, integer, integer) TO service_role;

-- Admin Login OTPs (service_role only)
CREATE TABLE IF NOT EXISTS public.admin_login_otps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL REFERENCES public.admins(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 5,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_login_otps_admin_created
  ON public.admin_login_otps (admin_id, created_at DESC);

ALTER TABLE public.admin_login_otps ENABLE ROW LEVEL SECURITY;

-- Admin TOTP Secrets (service_role only)
CREATE TABLE IF NOT EXISTS public.admin_totp_secrets (
  admin_id uuid PRIMARY KEY REFERENCES public.admins(id) ON DELETE CASCADE,
  encrypted_secret text NOT NULL,
  is_enabled boolean NOT NULL DEFAULT false,
  last_verified_step bigint NULL,
  enrolled_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_totp_secrets ENABLE ROW LEVEL SECURITY;
