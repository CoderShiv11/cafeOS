-- Allow admin to mark ACCEPTED or PREPARING orders directly as SERVED (Done)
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

  -- Enforce valid transitions (supports both 2-step Accept -> Done and multi-step)
  IF NOT (
    (v_order.status = 'NEW' AND p_new_status IN ('ACCEPTED', 'REJECTED', 'CANCELLED')) OR
    (v_order.status = 'ACCEPTED' AND p_new_status IN ('PREPARING', 'SERVED', 'CANCELLED')) OR
    (v_order.status = 'PREPARING' AND p_new_status IN ('READY', 'SERVED', 'CANCELLED')) OR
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
