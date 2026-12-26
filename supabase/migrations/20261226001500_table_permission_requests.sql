-- Staff-approved Table Session Permission Requests (replaces browser GPS requirement)

ALTER TABLE public.ordering_sessions
  ADD COLUMN IF NOT EXISTS approved_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS approved_session boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.table_permission_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_id uuid NOT NULL REFERENCES public.cafe_tables(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES public.ordering_sessions(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '2 minutes'),
  decided_at timestamptz NULL,
  decided_by uuid NULL REFERENCES public.admins(id) ON DELETE SET NULL,
  client_ip_hash text NULL
);

CREATE INDEX IF NOT EXISTS idx_table_permission_requests_session_created
  ON public.table_permission_requests (session_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_table_permission_requests_status_created
  ON public.table_permission_requests (status, created_at DESC);

ALTER TABLE public.table_permission_requests ENABLE ROW LEVEL SECURITY;

-- Zero anon policies; only active authenticated admins (or service_role) can read/update
DROP POLICY IF EXISTS "Admins can read table_permission_requests" ON public.table_permission_requests;
CREATE POLICY "Admins can read table_permission_requests"
  ON public.table_permission_requests FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

DROP POLICY IF EXISTS "Admins can update table_permission_requests" ON public.table_permission_requests;
CREATE POLICY "Admins can update table_permission_requests"
  ON public.table_permission_requests FOR UPDATE
  TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

-- Atomic decision RPC to prevent double-accept or expired-accept races
CREATE OR REPLACE FUNCTION public.decide_permission_request(
  p_request_id uuid,
  p_decision text,
  p_admin_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.table_permission_requests%ROWTYPE;
BEGIN
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'INVALID_DECISION: Decision must be approved or rejected';
  END IF;

  UPDATE public.table_permission_requests
  SET
    status = p_decision,
    decided_at = now(),
    decided_by = p_admin_id
  WHERE id = p_request_id
    AND status = 'pending'
    AND expires_at > now()
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    -- Mark expired if it timed out while still pending
    UPDATE public.table_permission_requests
    SET status = 'expired'
    WHERE id = p_request_id
      AND status = 'pending'
      AND expires_at <= now();

    IF FOUND THEN
      RAISE EXCEPTION 'REQUEST_EXPIRED: Permission request has expired';
    END IF;

    RAISE EXCEPTION 'REQUEST_ALREADY_DECIDED: Permission request was already decided or does not exist';
  END IF;

  IF p_decision = 'approved' THEN
    UPDATE public.ordering_sessions
    SET
      approved_session = true,
      approved_at = now()
    WHERE id = v_row.session_id
      AND is_active = true
      AND expires_at > now();

    IF NOT FOUND THEN
      RAISE EXCEPTION 'INVALID_SESSION: Ordering session is no longer active';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'tableId', v_row.table_id,
    'sessionId', v_row.session_id,
    'status', v_row.status,
    'decidedAt', v_row.decided_at,
    'decidedBy', v_row.decided_by
  );
END;
$$;

REVOKE ALL ON FUNCTION public.decide_permission_request(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.decide_permission_request(uuid, text, uuid) TO service_role;

-- Update create_order_atomic to require staff approval on ordering_sessions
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

  -- Require staff approval on the session
  IF NOT COALESCE(v_session.approved_session, false) OR v_session.approved_at IS NULL THEN
    RAISE EXCEPTION 'SESSION_NOT_APPROVED: Staff approval is required before placing an order.';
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

  -- Enforce Manual Cafe ON/OFF state inside atomic transaction
  SELECT * INTO v_settings FROM public.cafe_settings WHERE id = true;
  IF NOT FOUND OR NOT v_settings.is_accepting_orders OR v_settings.is_temporarily_closed THEN
    RAISE EXCEPTION 'ORDERS_PAUSED: Cafe is currently not accepting orders.';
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

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.table_permission_requests;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
