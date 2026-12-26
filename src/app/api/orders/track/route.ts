import { NextResponse } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { sha256Hex } from "@/lib/security/tokens";
import {
  checkCompoundingRateLimit,
  getClientIp,
  rateLimitHeaders,
} from "@/lib/security/rate-limit";
import { forwardToInternalBackendIfStorefront } from "@/lib/security/internal-proxy";
import { jsonOk, jsonError } from "@/lib/http/response";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const ip = getClientIp(request);
  const rl = await checkCompoundingRateLimit(`track:${ip}`, {
    limit: 60,
    windowSeconds: 60,
    basePenaltySeconds: 30,
    maxPenaltySeconds: 1800,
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

  const url = new URL(request.url);
  const proxied = await forwardToInternalBackendIfStorefront(
    request,
    `/api/orders/track${url.search}`
  );
  if (proxied) return proxied;

  const { searchParams } = url;
  const token = searchParams.get("token")?.trim();
  if (!token || token.length < 16 || token.length > 128) {
    return jsonError("Invalid order tracking token", 400, "INVALID_TOKEN");
  }

  const tokenHash = sha256Hex(token);

  try {
    const db = createSupabaseAdminClient();
    const { data: order, error } = await db
      .from("orders")
      .select(
        `
        id,
        order_number,
        table_number_snapshot,
        status,
        payment_status,
        total_paise,
        rejection_reason,
        cancellation_reason,
        created_at,
        updated_at,
        order_items (
          id,
          item_name_snapshot,
          unit_price_paise_snapshot,
          quantity,
          line_total_paise,
          special_instructions
        ),
        cancellation_requests (
          id,
          reason,
          status,
          review_note,
          created_at,
          reviewed_at
        )
      `
      )
      .eq("tracking_token_hash", tokenHash)
      .maybeSingle();

    if (error || !order) {
      return jsonError("Order not found or invalid tracking link", 404, "ORDER_NOT_FOUND");
    }

    const res = jsonOk({ order });
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (err) {
    console.error("Track order error:", err);
    return jsonError("Unable to load order status", 500, "INTERNAL_ERROR");
  }
}
