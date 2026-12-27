-- Migration: Fix mark_order_paid, enforce unique pending permission request per session,
-- and add automatic schedule + manual override availability management to cafe_settings.

-- 1. Ensure admin_activity_logs supports both metadata (SQL RPCs) and details (app audit-log)
ALTER TABLE public.admin_activity_logs
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS details jsonb NOT NULL DEFAULT '{}'::jsonb;

-- 2. Fix mark_order_paid RPC:
--    - Prevent duplicate payment updates (raises ALREADY_PAID)
--    - Prevent marking REJECTED/CANCELLED orders as paid
--    - Upsert payments row so missing payment records never break confirmation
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
    RAISE EXCEPTION 'ALREADY_PAID: Order is already marked as paid';
  END IF;

  UPDATE public.orders
  SET payment_status = 'PAID', version = version + 1
  WHERE id = p_order_id
  RETURNING * INTO v_updated;

  INSERT INTO public.payments (
    order_id, amount_paise, method, status, confirmed_by, paid_at
  ) VALUES (
    p_order_id, v_order.total_paise, 'COUNTER', 'PAID', p_admin_id, now()
  )
  ON CONFLICT (order_id) DO UPDATE
  SET
    status = 'PAID',
    confirmed_by = p_admin_id,
    paid_at = now(),
    updated_at = now();

  INSERT INTO public.admin_activity_logs (
    admin_id, action, entity_type, entity_id, metadata, details
  ) VALUES (
    p_admin_id,
    'ORDER_MARKED_PAID',
    'order',
    p_order_id,
    jsonb_build_object('amount_paise', v_order.total_paise),
    jsonb_build_object('amount_paise', v_order.total_paise)
  );

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_order_paid(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_order_paid(uuid, uuid) TO service_role;

-- 3. Prevent duplicate concurrent pending permission requests from the same active session
WITH ranked_pending AS (
  SELECT
    id,
    ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY created_at DESC) AS rn
  FROM public.table_permission_requests
  WHERE status = 'pending'
)
UPDATE public.table_permission_requests tpr
SET status = 'expired'
FROM ranked_pending rp
WHERE tpr.id = rp.id AND rp.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_table_permission_requests_one_pending_per_session
  ON public.table_permission_requests (session_id)
  WHERE status = 'pending';

-- 4. Add manual_override to cafe_settings for clear priority between manual control & automatic schedule
ALTER TABLE public.cafe_settings
  ADD COLUMN IF NOT EXISTS manual_override text NOT NULL DEFAULT 'AUTO'
  CHECK (manual_override IN ('AUTO', 'FORCE_OPEN', 'FORCE_CLOSED'));

-- Helper to parse HH:MM into minutes since midnight
CREATE OR REPLACE FUNCTION public._hhmm_to_minutes(p_hhmm text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT (split_part(p_hhmm, ':', 1)::integer * 60) + split_part(p_hhmm, ':', 2)::integer;
$$;

-- 5. Server-side cafe availability evaluator (manual override + timezone + midnight-crossing schedule + holidays)
CREATE OR REPLACE FUNCTION public.is_cafe_open_now()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settings public.cafe_settings%ROWTYPE;
  v_tz text;
  v_local_ts timestamp;
  v_today_str text;
  v_yesterday_str text;
  v_today_dow text;
  v_yesterday_dow text;
  v_now_mins integer;
  v_today_holiday boolean := false;
  v_yesterday_holiday boolean := false;
  v_cfg jsonb;
  v_open_mins integer;
  v_close_mins integer;
BEGIN
  SELECT * INTO v_settings FROM public.cafe_settings WHERE id = true;
  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_settings.is_temporarily_closed THEN
    RETURN false;
  END IF;

  IF v_settings.manual_override = 'FORCE_CLOSED' THEN
    RETURN false;
  END IF;

  IF v_settings.manual_override = 'FORCE_OPEN' THEN
    RETURN true;
  END IF;

  -- AUTO mode: evaluate weekly_hours & holidays in configured cafe timezone
  v_tz := COALESCE(NULLIF(trim(v_settings.timezone), ''), 'Asia/Kolkata');
  BEGIN
    v_local_ts := now() AT TIME ZONE v_tz;
  EXCEPTION WHEN OTHERS THEN
    v_local_ts := now() AT TIME ZONE 'Asia/Kolkata';
  END;

  v_today_str := to_char(v_local_ts, 'YYYY-MM-DD');
  v_yesterday_str := to_char(v_local_ts - interval '1 day', 'YYYY-MM-DD');
  v_today_dow := EXTRACT(DOW FROM v_local_ts)::integer::text;
  v_yesterday_dow := EXTRACT(DOW FROM (v_local_ts - interval '1 day'))::integer::text;
  v_now_mins := (EXTRACT(HOUR FROM v_local_ts)::integer * 60) + EXTRACT(MINUTE FROM v_local_ts)::integer;

  SELECT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(COALESCE(v_settings.holidays, '[]'::jsonb)) h
    WHERE h->>'date' = v_today_str
  ) INTO v_today_holiday;

  SELECT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(COALESCE(v_settings.holidays, '[]'::jsonb)) h
    WHERE h->>'date' = v_yesterday_str
  ) INTO v_yesterday_holiday;

  -- Check today's schedule
  IF NOT v_today_holiday THEN
    v_cfg := v_settings.weekly_hours -> v_today_dow;
    IF v_cfg IS NOT NULL AND NOT COALESCE((v_cfg->>'is_closed')::boolean, true) THEN
      v_open_mins := public._hhmm_to_minutes(v_cfg->>'open_time');
      v_close_mins := public._hhmm_to_minutes(v_cfg->>'close_time');
      IF v_open_mins = v_close_mins THEN
        RETURN true;
      ELSIF v_open_mins < v_close_mins THEN
        IF v_now_mins >= v_open_mins AND v_now_mins < v_close_mins THEN
          RETURN true;
        END IF;
      ELSE
        -- Overnight shift starting today (e.g. 18:00 -> 02:00)
        IF v_now_mins >= v_open_mins THEN
          RETURN true;
        END IF;
      END IF;
    END IF;
  END IF;

  -- Check yesterday's overnight carry-over (only if neither today nor yesterday is a holiday)
  IF NOT v_today_holiday AND NOT v_yesterday_holiday THEN
    v_cfg := v_settings.weekly_hours -> v_yesterday_dow;
    IF v_cfg IS NOT NULL AND NOT COALESCE((v_cfg->>'is_closed')::boolean, true) THEN
      v_open_mins := public._hhmm_to_minutes(v_cfg->>'open_time');
      v_close_mins := public._hhmm_to_minutes(v_cfg->>'close_time');
      IF v_open_mins > v_close_mins AND v_now_mins < v_close_mins THEN
        RETURN true;
      END IF;
    END IF;
  END IF;

  RETURN false;
END;
$$;

-- 6. Update create_order_atomic to enforce is_cafe_open_now() atomically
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
  v_tz text;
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

  -- Validate individual customer ordering session
  SELECT * INTO v_session
  FROM public.ordering_sessions
  WHERE id = p_session_id
  FOR SHARE;

  IF NOT FOUND OR NOT v_session.is_active OR v_session.expires_at <= now() THEN
    RAISE EXCEPTION 'INVALID_SESSION: Ordering session is expired or invalid';
  END IF;

  -- Require staff approval on this specific customer session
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

  -- Enforce Cafe Availability (manual override + automatic schedule + timezone)
  SELECT * INTO v_settings FROM public.cafe_settings WHERE id = true;
  IF NOT FOUND OR NOT public.is_cafe_open_now() THEN
    RAISE EXCEPTION 'CAFE_CLOSED: Cafe is currently closed and not accepting orders.';
  END IF;

  v_tz := COALESCE(NULLIF(trim(v_settings.timezone), ''), 'Asia/Kolkata');
  v_seq := nextval('public.order_number_seq');
  v_date_prefix := to_char(now() AT TIME ZONE v_tz, 'YYYYMMDD');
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
