import { NextResponse } from "next/server";
import { getVerifiedOrderingSession } from "@/lib/security/session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { cancelRequestSchema } from "@/lib/validation/schemas";
import { sha256Hex } from "@/lib/security/tokens";
import {
  checkCompoundingRateLimit,
  getClientIp,
  rateLimitHeaders,
} from "@/lib/security/rate-limit";
import { forwardToInternalBackendIfStorefront } from "@/lib/security/internal-proxy";
import { assertSameOrigin } from "@/lib/security/csrf";
import { jsonOk, jsonError } from "@/lib/http/response";

export async function POST(request: Request) {
  if (!assertSameOrigin(request)) {
    return jsonError("Invalid request origin", 403, "FORBIDDEN_ORIGIN");
  }

  const ip = getClientIp(request);
  const rl = await checkCompoundingRateLimit(`cancel:${ip}`, {
    limit: 10,
    windowSeconds: 60,
    basePenaltySeconds: 60,
    maxPenaltySeconds: 3600,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      {
        data: null,
        error: {
          message: `Too many requests. Please wait ${rl.retryAfterSeconds}s.`,
          code: "RATE_LIMITED",
        },
      },
      { status: 429, headers: rateLimitHeaders(rl) }
    );
  }

  const proxied = await forwardToInternalBackendIfStorefront(
    request,
    "/api/orders/cancel-request"
  );
  if (proxied) return proxied;

  const session = await getVerifiedOrderingSession();
  if (!session) {
    return jsonError("Valid table session required", 401, "INVALID_SESSION");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON body", 400, "INVALID_JSON");
  }

  const parsed = cancelRequestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid cancellation request",
      400,
      "VALIDATION_ERROR"
    );
  }

  const tokenHash = sha256Hex(parsed.data.trackingToken);

  try {
    const db = createSupabaseAdminClient();
    const { data: order, error: orderErr } = await db
      .from("orders")
      .select("id, session_id, status")
      .eq("tracking_token_hash", tokenHash)
      .maybeSingle();

    if (orderErr || !order || order.session_id !== session.sessionId) {
      return jsonError("Order not found for your table session", 404, "ORDER_NOT_FOUND");
    }

    if (order.status !== "NEW") {
      return jsonError(
        "Order has already been accepted and can no longer be cancelled by customer. Please speak with cafe staff.",
        422,
        "CANNOT_CANCEL"
      );
    }

    const { data: reqRow, error: insertErr } = await db
      .from("cancellation_requests")
      .insert({
        order_id: order.id,
        session_id: session.sessionId,
        reason: parsed.data.reason,
        status: "PENDING",
      })
      .select("id, status, reason, created_at")
      .single();

    if (insertErr) {
      if (insertErr.code === "23505") {
        return jsonError("A cancellation request is already pending for this order", 409, "DUPLICATE_REQUEST");
      }
      return jsonError("Failed to submit cancellation request", 500, "INTERNAL_ERROR");
    }

    return jsonOk({ cancellationRequest: reqRow }, 201);
  } catch (err) {
    console.error("Cancel request error:", err);
    return jsonError("Failed to submit cancellation request", 500, "INTERNAL_ERROR");
  }
}
