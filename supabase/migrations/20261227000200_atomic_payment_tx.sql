-- Transactional payment fallback RPC (no dependency on admin_activity_logs schema)
CREATE OR REPLACE FUNCTION public.mark_order_paid_tx(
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
  WHERE id = p_order_id AND payment_status = 'UNPAID'
  RETURNING * INTO v_updated;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ALREADY_PAID: Order payment status was already updated';
  END IF;

  INSERT INTO public.payments (
    order_id, amount_paise, method, status, confirmed_by, paid_at
  ) VALUES (
    p_order_id, v_order.total_paise, 'COUNTER', 'PAID', p_admin_id, now()
  )
  ON CONFLICT (order_id) DO UPDATE
  SET
    status = 'PAID',
    confirmed_by = p_admin_id,
    paid_at = now();

  RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_order_paid_tx(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_order_paid_tx(uuid, uuid) TO service_role;
