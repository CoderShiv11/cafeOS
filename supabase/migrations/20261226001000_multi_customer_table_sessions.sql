-- Migration 0010: Allow multiple customers at the same table to order independently
-- Each customer receives their own isolated ordering_sessions row & HttpOnly cookie.

DROP INDEX IF EXISTS public.idx_ordering_sessions_one_active_per_table;

CREATE OR REPLACE FUNCTION public.claim_table_session_atomic(
  p_token_hash text,
  p_session_token_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_qr public.table_qr_tokens%ROWTYPE;
  v_table public.cafe_tables%ROWTYPE;
  v_settings public.cafe_settings%ROWTYPE;
  v_ttl_minutes integer := 240;
  v_expires_at timestamptz;
  v_session_id uuid;
BEGIN
  SELECT * INTO v_qr
  FROM public.table_qr_tokens
  WHERE token_hash = p_token_hash
    AND is_active = true;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_QR: This table QR code is invalid or has been deactivated.';
  END IF;

  SELECT * INTO v_table
  FROM public.cafe_tables
  WHERE id = v_qr.table_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_table.is_active THEN
    RAISE EXCEPTION 'INACTIVE_TABLE: This table is currently inactive.';
  END IF;

  -- Clean up expired sessions for this table
  UPDATE public.ordering_sessions
  SET is_active = false
  WHERE table_id = v_table.id
    AND is_active = true
    AND expires_at <= now();

  SELECT * INTO v_settings FROM public.cafe_settings WHERE id = true;
  IF FOUND AND v_settings.session_ttl_minutes IS NOT NULL THEN
    v_ttl_minutes := v_settings.session_ttl_minutes;
  END IF;
  v_expires_at := now() + make_interval(mins => v_ttl_minutes);

  INSERT INTO public.ordering_sessions (
    table_id,
    qr_token_id,
    session_token_hash,
    is_active,
    expires_at
  ) VALUES (
    v_table.id,
    v_qr.id,
    p_session_token_hash,
    true,
    v_expires_at
  )
  RETURNING id INTO v_session_id;

  RETURN jsonb_build_object(
    'sessionId', v_session_id,
    'tableId', v_table.id,
    'tableNumber', v_table.table_number,
    'tableDisplayName', v_table.display_name,
    'qrTokenId', v_qr.id,
    'expiresAt', v_expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_table_session_atomic(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_table_session_atomic(text, text) TO service_role;
