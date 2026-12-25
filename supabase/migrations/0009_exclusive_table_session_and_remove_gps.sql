-- Migration 0009: Exclusive First-Scan Table Ownership + Complete GPS Removal
-- Forward-only migration; preserves all existing permanent table QR tokens and historical orders.

-- 1. Clean up any expired or duplicate open sessions before enforcing uniqueness
UPDATE public.ordering_sessions
SET is_active = false
WHERE is_active = true AND expires_at <= now();

WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (PARTITION BY table_id ORDER BY created_at DESC) AS rn
  FROM public.ordering_sessions
  WHERE is_active = true
)
UPDATE public.ordering_sessions s
SET is_active = false
FROM ranked r
WHERE s.id = r.id AND r.rn > 1;

-- 2. Enforce at most ONE active ordering session per table at the PostgreSQL level
CREATE UNIQUE INDEX IF NOT EXISTS idx_ordering_sessions_one_active_per_table
  ON public.ordering_sessions (table_id)
  WHERE is_active = true;

-- 3. Add configurable session TTL to cafe_settings (default 240 mins = 4 hours)
ALTER TABLE public.cafe_settings
  ADD COLUMN IF NOT EXISTS session_ttl_minutes integer NOT NULL DEFAULT 240
  CHECK (session_ttl_minutes >= 30 AND session_ttl_minutes <= 720);

-- 4. Remove GPS columns & constraints safely
ALTER TABLE public.cafe_settings
  DROP CONSTRAINT IF EXISTS cafe_latitude_range,
  DROP CONSTRAINT IF EXISTS cafe_longitude_range;

ALTER TABLE public.cafe_settings
  DROP COLUMN IF EXISTS cafe_latitude,
  DROP COLUMN IF EXISTS cafe_longitude,
  DROP COLUMN IF EXISTS allowed_radius_meters,
  DROP COLUMN IF EXISTS max_location_accuracy_meters,
  DROP COLUMN IF EXISTS require_location_verification;

ALTER TABLE public.ordering_sessions
  DROP COLUMN IF EXISTS location_verified_at,
  DROP COLUMN IF EXISTS location_verified_until;

-- 5. Atomic First-Scan Table Ownership RPC
-- Serializes concurrent scans of the same table using FOR UPDATE on cafe_tables
-- and enforces idx_ordering_sessions_one_active_per_table.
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
  v_existing public.ordering_sessions%ROWTYPE;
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

  -- Lock the table row to serialize concurrent QR scans for this table
  SELECT * INTO v_table
  FROM public.cafe_tables
  WHERE id = v_qr.table_id
  FOR UPDATE;

  IF NOT FOUND OR NOT v_table.is_active THEN
    RAISE EXCEPTION 'INACTIVE_TABLE: This table is currently inactive.';
  END IF;

  -- Expire any stale session on this table so expired sessions never lock the table
  UPDATE public.ordering_sessions
  SET is_active = false
  WHERE table_id = v_table.id
    AND is_active = true
    AND expires_at <= now();

  -- Check if another customer already holds an active, unexpired session
  SELECT * INTO v_existing
  FROM public.ordering_sessions
  WHERE table_id = v_table.id
    AND is_active = true
    AND expires_at > now()
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'TABLE_ALREADY_IN_USE: This table is already being used for ordering. Please contact the cafe staff if you need assistance.';
  END IF;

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

-- 6. Update create_order_atomic (removes GPS checks, enforces active QR + active session + table)
CREATE OR REPLACE FUNCTION public.create_order_atomic(
  p_session_id uuid,
  p_idempotency_key text,
  p_request_hash text,
  p_tracking_token_hash text,
  p_items jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing_idem public.idempotency_records%ROWTYPE;
  v_session public.ordering_sessions%ROWTYPE;
  v_table public.cafe_tables%ROWTYPE;
  v_qr public.table_qr_tokens%ROWTYPE;
  v_settings public.cafe_settings%ROWTYPE;
  v_order_id uuid;
  v_order_number text;
  v_total_paise integer := 0;
  v_item jsonb;
  v_menu_item public.menu_items%ROWTYPE;
  v_qty integer;
  v_instructions text;
  v_line_total integer;
  v_seq bigint;
  v_date_prefix text;
  v_response jsonb;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'EMPTY_CART: Cart must contain at least one item';
  END IF;

  IF jsonb_array_length(p_items) > 30 THEN
    RAISE EXCEPTION 'TOO_MANY_ITEMS: Maximum 30 distinct items per order';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_session_id::text || ':' || p_idempotency_key));

  SELECT * INTO v_existing_idem
  FROM public.idempotency_records
  WHERE session_id = p_session_id AND idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing_idem.request_hash <> p_request_hash THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT: Idempotency key reused with different payload';
    END IF;
    IF v_existing_idem.response_payload IS NOT NULL THEN
      RETURN v_existing_idem.response_payload;
    END IF;
  END IF;

  -- Validate exclusive ordering session
  SELECT * INTO v_session
  FROM public.ordering_sessions
  WHERE id = p_session_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_session.is_active OR v_session.expires_at <= now() THEN
    RAISE EXCEPTION 'INVALID_SESSION: Ordering session is expired or invalid';
  END IF;

  -- Validate table and QR token are still active
  SELECT * INTO v_table
  FROM public.cafe_tables
  WHERE id = v_session.table_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_table.is_active THEN
    RAISE EXCEPTION 'INACTIVE_TABLE: This table is currently inactive';
  END IF;

  SELECT * INTO v_qr
  FROM public.table_qr_tokens
  WHERE id = v_session.qr_token_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_qr.is_active THEN
    RAISE EXCEPTION 'INVALID_SESSION: Table QR code has been deactivated';
  END IF;

  -- Validate cafe operating hours & manual pause (no GPS required)
  SELECT * INTO v_settings FROM public.cafe_settings WHERE id = true;
  IF v_settings.is_temporarily_closed THEN
    RAISE EXCEPTION 'CAFE_CLOSED: Cafe is temporarily closed';
  END IF;
  IF NOT v_settings.is_accepting_orders THEN
    RAISE EXCEPTION 'ORDERS_PAUSED: Cafe has temporarily paused new orders';
  END IF;
  IF NOT public.is_cafe_open_now() THEN
    RAISE EXCEPTION 'CAFE_CLOSED: Cafe is currently outside operating hours';
  END IF;

  v_seq := nextval('public.order_number_seq');
  v_date_prefix := to_char(now() AT TIME ZONE v_settings.timezone, 'YYYYMMDD');
  v_order_number := 'ORD-' || v_date_prefix || '-' || lpad(v_seq::text, 4, '0');

  INSERT INTO public.orders (
    order_number, table_id, table_number_snapshot, session_id,
    tracking_token_hash, status, payment_status, total_paise
  ) VALUES (
    v_order_number, v_table.id, v_table.table_number, v_session.id,
    p_tracking_token_hash, 'NEW', 'UNPAID', 0
  )
  RETURNING id INTO v_order_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item->>'quantity')::integer;
    v_instructions := COALESCE(left(trim(v_item->>'specialInstructions'), 300), '');

    IF v_qty IS NULL OR v_qty < 1 OR v_qty > 50 THEN
      RAISE EXCEPTION 'INVALID_QUANTITY: Item quantity must be between 1 and 50';
    END IF;

    SELECT * INTO v_menu_item
    FROM public.menu_items
    WHERE id = (v_item->>'menuItemId')::uuid
    FOR SHARE;

    IF NOT FOUND OR v_menu_item.is_archived THEN
      RAISE EXCEPTION 'ITEM_NOT_FOUND: Selected menu item no longer exists';
    END IF;

    IF NOT v_menu_item.is_available THEN
      RAISE EXCEPTION 'ITEM_UNAVAILABLE: % is currently unavailable', v_menu_item.name;
    END IF;

    v_line_total := v_menu_item.price_paise * v_qty;
    v_total_paise := v_total_paise + v_line_total;

    INSERT INTO public.order_items (
      order_id, menu_item_id, item_name_snapshot,
      unit_price_paise_snapshot, quantity, line_total_paise, special_instructions
    ) VALUES (
      v_order_id, v_menu_item.id, v_menu_item.name,
      v_menu_item.price_paise, v_qty, v_line_total, v_instructions
    );
  END LOOP;

  UPDATE public.orders
  SET total_paise = v_total_paise
  WHERE id = v_order_id;

  INSERT INTO public.order_status_history (
    order_id, from_status, to_status, changed_by_type, note
  ) VALUES (
    v_order_id, NULL, 'NEW', 'CUSTOMER', 'Order placed at table ' || v_table.table_number
  );

  INSERT INTO public.payments (
    order_id, amount_paise, method, status
  ) VALUES (
    v_order_id, v_total_paise, 'COUNTER', 'UNPAID'
  );

  v_response := jsonb_build_object(
    'orderId', v_order_id,
    'orderNumber', v_order_number,
    'tableNumber', v_table.table_number,
    'status', 'NEW',
    'paymentStatus', 'UNPAID',
    'totalPaise', v_total_paise
  );

  INSERT INTO public.idempotency_records (
    session_id, idempotency_key, request_hash, order_id, response_payload, expires_at
  ) VALUES (
    p_session_id, p_idempotency_key, p_request_hash, v_order_id, v_response, now() + interval '24 hours'
  );

  RETURN v_response;
END;
$$;

REVOKE ALL ON FUNCTION public.create_order_atomic(uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_atomic(uuid, text, text, text, jsonb) TO service_role;
