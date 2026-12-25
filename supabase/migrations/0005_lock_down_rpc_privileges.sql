-- P0 Security Fix: Restrict SECURITY DEFINER business RPCs exclusively to service_role.
-- Prevents direct execution via Supabase PostgREST /rest/v1/rpc/* using the public anon key.

REVOKE ALL ON FUNCTION public.create_order_atomic(uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_order_atomic(uuid, text, text, text, jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.transition_order_status(uuid, text, integer, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_order_status(uuid, text, integer, uuid, text) TO service_role;

REVOKE ALL ON FUNCTION public.mark_order_paid(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_order_paid(uuid, uuid) TO service_role;

REVOKE ALL ON FUNCTION public.review_cancellation_request(uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.review_cancellation_request(uuid, text, uuid, text) TO service_role;
