-- Auto-reset table ordering sessions & pending permission requests when an order is marked PAID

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

  -- Auto-reset active ordering sessions and pending permission requests for this table
  UPDATE public.ordering_sessions
  SET is_active = false, approved_session = false, approved_at = NULL
  WHERE table_id = v_updated.table_id
    AND is_active = true;

  UPDATE public.table_permission_requests
  SET status = 'expired'
  WHERE table_id = v_updated.table_id
    AND status = 'pending';

  INSERT INTO public.admin_activity_logs (
    admin_id, action, entity_type, entity_id, details
  ) VALUES (
    p_admin_id, 'ORDER_MARKED_PAID', 'order', p_order_id,
    jsonb_build_object(
      'amount_paise', v_order.total_paise,
      'table_id', v_updated.table_id,
      'session_auto_reset', true
    )
  );

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_order_paid(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_order_paid(uuid, uuid) TO service_role;
