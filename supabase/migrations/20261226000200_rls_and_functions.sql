-- CafeOS Row Level Security, Atomic RPCs, Realtime, and Storage Policies

-- Helper: Check if current authenticated user is an active admin
CREATE OR REPLACE FUNCTION public.is_active_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admins
    WHERE id = auth.uid()
      AND is_active = true
  );
$$;

-- Helper: Server-side operating hours check in configured timezone (Asia/Kolkata)
CREATE OR REPLACE FUNCTION public.is_cafe_open_now()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settings public.cafe_settings%ROWTYPE;
  v_local_now timestamp;
  v_today_str text;
  v_yesterday_str text;
  v_today_dow text;
  v_yesterday_dow text;
  v_now_time time;
  v_today_cfg jsonb;
  v_yest_cfg jsonb;
  v_open time;
  v_close time;
  v_holiday jsonb;
BEGIN
  SELECT * INTO v_settings FROM public.cafe_settings WHERE id = true;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_settings.is_temporarily_closed OR NOT v_settings.is_accepting_orders THEN
    RETURN false;
  END IF;

  v_local_now := now() AT TIME ZONE v_settings.timezone;
  v_today_str := to_char(v_local_now, 'YYYY-MM-DD');
  v_yesterday_str := to_char(v_local_now - interval '1 day', 'YYYY-MM-DD');
  v_today_dow := extract(dow FROM v_local_now)::int::text;
  v_yesterday_dow := extract(dow FROM (v_local_now - interval '1 day'))::int::text;
  v_now_time := v_local_now::time;

  -- Check if today is a configured holiday
  FOR v_holiday IN SELECT * FROM jsonb_array_elements(v_settings.holidays)
  LOOP
    IF v_holiday->>'date' = v_today_str THEN
      RETURN false;
    END IF;
  END LOOP;

  -- Check today's schedule
  v_today_cfg := v_settings.weekly_hours->v_today_dow;
  IF v_today_cfg IS NOT NULL AND COALESCE((v_today_cfg->>'is_closed')::boolean, false) = false THEN
    v_open := (v_today_cfg->>'open_time')::time;
    v_close := (v_today_cfg->>'close_time')::time;
    IF v_open < v_close THEN
      IF v_now_time >= v_open AND v_now_time < v_close THEN
        RETURN true;
      END IF;
    ELSIF v_open > v_close THEN
      -- Overnight window starting today
      IF v_now_time >= v_open THEN
        RETURN true;
      END IF;
    END IF;
  END IF;

  -- Check yesterday's overnight spillover (only if yesterday wasn't a holiday)
  FOR v_holiday IN SELECT * FROM jsonb_array_elements(v_settings.holidays)
  LOOP
    IF v_holiday->>'date' = v_yesterday_str THEN
      RETURN false;
    END IF;
  END LOOP;

  v_yest_cfg := v_settings.weekly_hours->v_yesterday_dow;
  IF v_yest_cfg IS NOT NULL AND COALESCE((v_yest_cfg->>'is_closed')::boolean, false) = false THEN
    v_open := (v_yest_cfg->>'open_time')::time;
    v_close := (v_yest_cfg->>'close_time')::time;
    IF v_open > v_close AND v_now_time < v_close THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$$;

-- Enable RLS on ALL 14 tables
ALTER TABLE public.admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cafe_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cafe_tables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.table_qr_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ordering_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cancellation_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.idempotency_records ENABLE ROW LEVEL SECURITY;

-- Public read-only policies (non-sensitive catalog & cafe hours only)
CREATE POLICY "Public can read cafe_settings"
  ON public.cafe_settings FOR SELECT
  TO anon, authenticated
  USING (true);

CREATE POLICY "Public can read active categories"
  ON public.categories FOR SELECT
  TO anon, authenticated
  USING (is_active = true);

CREATE POLICY "Public can read non-archived menu_items"
  ON public.menu_items FOR SELECT
  TO anon, authenticated
  USING (is_archived = false);

-- Admin policies (least privilege: only active admins)
CREATE POLICY "Admins can read own record"
  ON public.admins FOR SELECT
  TO authenticated
  USING (id = auth.uid() AND is_active = true);

CREATE POLICY "Admins full access cafe_settings"
  ON public.cafe_settings FOR ALL
  TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY "Admins full access cafe_tables"
  ON public.cafe_tables FOR ALL
  TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY "Admins full access table_qr_tokens"
  ON public.table_qr_tokens FOR ALL
  TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY "Admins full access categories"
  ON public.categories FOR ALL
  TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY "Admins full access menu_items"
  ON public.menu_items FOR ALL
  TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY "Admins can read orders"
  ON public.orders FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

CREATE POLICY "Admins can read order_items"
  ON public.order_items FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

CREATE POLICY "Admins can read order_status_history"
  ON public.order_status_history FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

CREATE POLICY "Admins can read cancellation_requests"
  ON public.cancellation_requests FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

CREATE POLICY "Admins can read payments"
  ON public.payments FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

CREATE POLICY "Admins can read admin_activity_logs"
  ON public.admin_activity_logs FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

-- Note: ordering_sessions and idempotency_records have NO anon/authenticated policies;
-- they are accessed exclusively by Next.js server routes via service_role.

-- ============================================================================
-- ATOMIC ORDER CREATION RPC
-- ============================================================================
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

  -- Validate cafe operating hours & manual pause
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

  -- Generate order number
  v_seq := nextval('public.order_number_seq');
  v_date_prefix := to_char(now() AT TIME ZONE v_settings.timezone, 'YYYYMMDD');
  v_order_number := 'ORD-' || v_date_prefix || '-' || lpad(v_seq::text, 4, '0');

  -- Insert placeholder order (total updated after item snapshots)
  INSERT INTO public.orders (
    order_number, table_id, table_number_snapshot, session_id,
    tracking_token_hash, status, payment_status, total_paise
  ) VALUES (
    v_order_number, v_table.id, v_table.table_number, v_session.id,
    p_tracking_token_hash, 'NEW', 'UNPAID', 0
  )
  RETURNING id INTO v_order_id;

  -- Validate each item and compute server-side total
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

-- ============================================================================
-- ATOMIC ORDER STATUS TRANSITION RPC (Admin)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.transition_order_status(
  p_order_id uuid,
  p_new_status text,
  p_expected_version integer,
  p_admin_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_updated public.orders%ROWTYPE;
  v_clean_reason text;
BEGIN
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND: Order does not exist';
  END IF;

  IF v_order.version <> p_expected_version THEN
    RAISE EXCEPTION 'VERSION_CONFLICT: Order was updated by another admin. Please refresh.';
  END IF;

  -- Enforce valid transitions
  IF NOT (
    (v_order.status = 'NEW' AND p_new_status IN ('ACCEPTED', 'REJECTED', 'CANCELLED')) OR
    (v_order.status = 'ACCEPTED' AND p_new_status IN ('PREPARING', 'CANCELLED')) OR
    (v_order.status = 'PREPARING' AND p_new_status IN ('READY', 'CANCELLED')) OR
    (v_order.status = 'READY' AND p_new_status = 'SERVED')
  ) THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: Cannot transition from % to %', v_order.status, p_new_status;
  END IF;

  v_clean_reason := NULLIF(trim(COALESCE(p_reason, '')), '');
  IF p_new_status IN ('REJECTED', 'CANCELLED') AND v_clean_reason IS NULL THEN
    RAISE EXCEPTION 'REASON_REQUIRED: A reason is required when rejecting or cancelling an order';
  END IF;

  UPDATE public.orders
  SET
    status = p_new_status,
    rejection_reason = CASE WHEN p_new_status = 'REJECTED' THEN v_clean_reason ELSE rejection_reason END,
    cancellation_reason = CASE WHEN p_new_status = 'CANCELLED' THEN v_clean_reason ELSE cancellation_reason END,
    version = version + 1
  WHERE id = p_order_id
  RETURNING * INTO v_updated;

  INSERT INTO public.order_status_history (
    order_id, from_status, to_status, changed_by_type, changed_by_admin_id, note
  ) VALUES (
    p_order_id, v_order.status, p_new_status, 'ADMIN', p_admin_id, COALESCE(v_clean_reason, '')
  );

  INSERT INTO public.admin_activity_logs (
    admin_id, action, entity_type, entity_id, metadata
  ) VALUES (
    p_admin_id,
    'ORDER_STATUS_' || p_new_status,
    'order',
    p_order_id,
    jsonb_build_object('from', v_order.status, 'to', p_new_status, 'reason', v_clean_reason)
  );

  RETURN v_updated;
END;
$$;

-- ============================================================================
-- ATOMIC MARK ORDER PAID RPC (Admin)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.mark_order_paid(
  p_order_id uuid,
  p_admin_id uuid
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_updated public.orders%ROWTYPE;
BEGIN
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND: Order does not exist';
  END IF;

  IF v_order.status IN ('REJECTED', 'CANCELLED') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_STATE: Cannot mark a rejected or cancelled order as paid';
  END IF;

  IF v_order.payment_status = 'PAID' THEN
    RETURN v_order;
  END IF;

  UPDATE public.orders
  SET payment_status = 'PAID', version = version + 1
  WHERE id = p_order_id
  RETURNING * INTO v_updated;

  UPDATE public.payments
  SET status = 'PAID', confirmed_by = p_admin_id, paid_at = now()
  WHERE order_id = p_order_id;

  INSERT INTO public.admin_activity_logs (
    admin_id, action, entity_type, entity_id, metadata
  ) VALUES (
    p_admin_id, 'ORDER_MARKED_PAID', 'order', p_order_id,
    jsonb_build_object('amount_paise', v_order.total_paise)
  );

  RETURN v_updated;
END;
$$;

-- ============================================================================
-- ATOMIC REVIEW CANCELLATION REQUEST RPC (Admin)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.review_cancellation_request(
  p_request_id uuid,
  p_decision text,
  p_admin_id uuid,
  p_note text DEFAULT NULL
)
RETURNS public.cancellation_requests
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req public.cancellation_requests%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_updated public.cancellation_requests%ROWTYPE;
BEGIN
  IF p_decision NOT IN ('APPROVED', 'REJECTED') THEN
    RAISE EXCEPTION 'INVALID_DECISION: Decision must be APPROVED or REJECTED';
  END IF;

  SELECT * INTO v_req
  FROM public.cancellation_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'REQUEST_NOT_FOUND: Cancellation request not found';
  END IF;

  IF v_req.status <> 'PENDING' THEN
    RAISE EXCEPTION 'ALREADY_REVIEWED: Cancellation request was already reviewed';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = v_req.order_id
  FOR UPDATE;

  IF p_decision = 'APPROVED' THEN
    IF v_order.status <> 'NEW' THEN
      RAISE EXCEPTION 'CANNOT_APPROVE: Order is no longer NEW';
    END IF;

    UPDATE public.orders
    SET
      status = 'CANCELLED',
      cancellation_reason = v_req.reason,
      version = version + 1
    WHERE id = v_order.id;

    INSERT INTO public.order_status_history (
      order_id, from_status, to_status, changed_by_type, changed_by_admin_id, note
    ) VALUES (
      v_order.id, 'NEW', 'CANCELLED', 'ADMIN', p_admin_id, 'Customer cancellation approved: ' || v_req.reason
    );
  END IF;

  UPDATE public.cancellation_requests
  SET
    status = p_decision,
    reviewed_by = p_admin_id,
    review_note = COALESCE(trim(p_note), ''),
    reviewed_at = now()
  WHERE id = p_request_id
  RETURNING * INTO v_updated;

  INSERT INTO public.admin_activity_logs (
    admin_id, action, entity_type, entity_id, metadata
  ) VALUES (
    p_admin_id,
    'CANCELLATION_' || p_decision,
    'cancellation_request',
    p_request_id,
    jsonb_build_object('order_id', v_order.id, 'note', p_note)
  );

  RETURN v_updated;
END;
$$;

-- Enable Supabase Realtime for orders and cancellation_requests
ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
ALTER PUBLICATION supabase_realtime ADD TABLE public.cancellation_requests;

-- Supabase Storage bucket for menu images (2MB max, JPEG/PNG/WebP)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'menu-images',
  'menu-images',
  true,
  2097152,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Public can view menu images"
  ON storage.objects FOR SELECT
  TO public
  USING (bucket_id = 'menu-images');

CREATE POLICY "Active admins can upload menu images"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'menu-images' AND public.is_active_admin());

CREATE POLICY "Active admins can delete menu images"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'menu-images' AND public.is_active_admin());
