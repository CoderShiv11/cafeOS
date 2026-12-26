-- Customer Location Verification (Proximity check within configured radius)
-- Precise customer coordinates are NOT stored in the database.

ALTER TABLE public.cafe_settings
  ADD COLUMN IF NOT EXISTS cafe_latitude double precision,
  ADD COLUMN IF NOT EXISTS cafe_longitude double precision,
  ADD COLUMN IF NOT EXISTS allowed_radius_meters integer NOT NULL DEFAULT 100
    CHECK (allowed_radius_meters >= 20 AND allowed_radius_meters <= 5000),
  ADD COLUMN IF NOT EXISTS max_location_accuracy_meters integer NOT NULL DEFAULT 50
    CHECK (max_location_accuracy_meters >= 10 AND max_location_accuracy_meters <= 500),
  ADD COLUMN IF NOT EXISTS require_location_verification boolean NOT NULL DEFAULT true;

ALTER TABLE public.ordering_sessions
  ADD COLUMN IF NOT EXISTS location_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS location_verified_until timestamptz;

-- Update create_order_atomic to enforce server-side location verification when enabled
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

  -- Check idempotency first (lock row if exists)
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

  -- Validate ordering session
  SELECT * INTO v_session
  FROM public.ordering_sessions
  WHERE id = p_session_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_session.is_active OR v_session.expires_at <= now() THEN
    RAISE EXCEPTION 'INVALID_SESSION: Ordering session is expired or invalid';
  END IF;

  -- Validate table
  SELECT * INTO v_table
  FROM public.cafe_tables
  WHERE id = v_session.table_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_table.is_active THEN
    RAISE EXCEPTION 'INACTIVE_TABLE: This table is currently inactive';
  END IF;

  -- Validate cafe operating hours, manual pause, and location verification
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

  IF v_settings.require_location_verification THEN
    IF v_settings.cafe_latitude IS NULL OR v_settings.cafe_longitude IS NULL THEN
      RAISE EXCEPTION 'LOCATION_NOT_CONFIGURED: Cafe location is not configured yet. Please contact staff.';
    END IF;
    IF v_session.location_verified_until IS NULL OR v_session.location_verified_until <= now() THEN
      RAISE EXCEPTION 'LOCATION_NOT_VERIFIED: Please verify your current location at the cafe before placing an order.';
    END IF;
  END IF;

  -- Generate order number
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

-- Re-assert P0 RPC lockdown on create_order_atomic
REVOKE ALL ON FUNCTION public.create_order_atomic(uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_atomic(uuid, text, text, text, jsonb) TO service_role;
