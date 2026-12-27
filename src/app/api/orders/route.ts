import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  getVerifiedOrderingSession,
  ORDER_SESSION_COOKIE,
} from "@/lib/security/session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createOrderSchema } from "@/lib/validation/schemas";
import { generateSecureToken, sha256Hex } from "@/lib/security/tokens";
import {
  checkCompoundingRateLimit,
  checkOrderRateLimit,
  getClientIp,
  rateLimitHeaders,
} from "@/lib/security/rate-limit";
import { forwardToInternalBackendIfStorefront } from "@/lib/security/internal-proxy";
import { assertSameOrigin } from "@/lib/security/csrf";
import { evaluateCafeOpenStatus } from "@/lib/business/hours";
import { jsonOk, jsonError, mapRpcError } from "@/lib/http/response";
import type { CafeSettings } from "@/types/database";

const ORDER_WINDOW_SECONDS = 3600;

function getPerSessionOrderLimit(): number {
  const raw = Number(process.env.ORDER_RATE_LIMIT_PER_SESSION ?? "5");
  if (!Number.isFinite(raw) || raw < 1) return 5;
  return Math.floor(raw);
}

function rateLimit429(retryAfterSeconds: number, message: string) {
  return NextResponse.json(
    {
      data: null,
      error: {
        message,
        code: "RATE_LIMITED",
      },
    },
    {
      status: 429,
      headers: {
        "Retry-After": String(Math.max(1, retryAfterSeconds)),
      },
    }
  );
}

export async function POST(request: Request) {
  if (!assertSameOrigin(request)) {
    return jsonError("Invalid request origin", 403, "FORBIDDEN_ORIGIN");
  }

  const ip = getClientIp(request);
  const ipHash = sha256Hex(ip);

  const rl = await checkCompoundingRateLimit(`order:${ipHash}`, {
    limit: 30,
    windowSeconds: 60,
    basePenaltySeconds: 30,
    maxPenaltySeconds: 3600,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      {
        data: null,
        error: {
          message: `Too many order attempts. Please wait ${rl.retryAfterSeconds}s.`,
          code: "RATE_LIMITED",
        },
      },
      { status: 429, headers: rateLimitHeaders(rl) }
    );
  }

  const proxied = await forwardToInternalBackendIfStorefront(
    request,
    "/api/orders"
  );
  if (proxied) return proxied;

  const session = await getVerifiedOrderingSession();
  if (!session) {
    return jsonError(
      "Your table session has expired or is invalid. Please re-scan the table QR code.",
      401,
      "INVALID_SESSION"
    );
  }

  const idempotencyKey = request.headers.get("idempotency-key")?.trim();
  if (
    !idempotencyKey ||
    idempotencyKey.length < 8 ||
    idempotencyKey.length > 128
  ) {
    return jsonError(
      "Missing or invalid Idempotency-Key header",
      400,
      "MISSING_IDEMPOTENCY_KEY"
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON body", 400, "INVALID_JSON");
  }

  const parsed = createOrderSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid order payload",
      400,
      "VALIDATION_ERROR"
    );
  }

  try {
    const db = createSupabaseAdminClient();
    const requestHash = sha256Hex(JSON.stringify(parsed.data));
    let sessionLimit = getPerSessionOrderLimit();

    if (typeof db.from === "function") {
      const [{ data: sessionRow }, { data: settings }] = await Promise.all([
        db
          .from("ordering_sessions")
          .select("approved_session, approved_at, is_active, expires_at")
          .eq("id", session.sessionId)
          .maybeSingle(),
        db
          .from("cafe_settings")
          .select("*")
          .eq("id", true)
          .maybeSingle(),
      ]);

      if (
        !sessionRow ||
        !sessionRow.is_active ||
        new Date(sessionRow.expires_at).getTime() <= Date.now()
      ) {
        return jsonError(
          "Your table session has expired or is invalid. Please re-scan the table QR code.",
          401,
          "INVALID_SESSION"
        );
      }

      if (!sessionRow.approved_session || !sessionRow.approved_at) {
        return jsonError(
          "Staff approval is required before placing an order.",
          403,
          "SESSION_NOT_APPROVED"
        );
      }

      // Check idempotency BEFORE availability check & rate-limit consumption on retries
      const { data: existingIdem } = await db
        .from("idempotency_records")
        .select("request_hash, response_payload")
        .eq("session_id", session.sessionId)
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();

      if (existingIdem) {
        if (existingIdem.request_hash !== requestHash) {
          return jsonError(
            "Idempotency key reused with different payload",
            409,
            "IDEMPOTENCY_CONFLICT"
          );
        }
        if (existingIdem.response_payload) {
          return jsonOk(existingIdem.response_payload, 200);
        }
      }

      if (!settings) {
        return jsonError(
          "Cafe is currently not accepting orders.",
          403,
          "ORDERS_PAUSED"
        );
      }

      const openStatus = evaluateCafeOpenStatus(settings as CafeSettings);
      if (!openStatus.canOrder) {
        return jsonError(openStatus.message, 403, openStatus.reason);
      }

      if (
        typeof settings.order_rate_limit_per_session === "number" &&
        settings.order_rate_limit_per_session >= 1
      ) {
        sessionLimit = Math.floor(settings.order_rate_limit_per_session);
      }
    }

    // Atomic per-session, per-device, and per-IP rate limits (60 min window)
    const sessionRl = await checkOrderRateLimit(
      `session:${session.sessionId}`,
      sessionLimit,
      ORDER_WINDOW_SECONDS
    );
    if (!sessionRl.allowed) {
      return rateLimit429(
        sessionRl.retryAfterSeconds,
        "Order limit reached for this table session. Please wait or ask cafe staff."
      );
    }

    let sessionCookieRaw = session.sessionId;
    try {
      const cookieStore = await cookies();
      sessionCookieRaw =
        cookieStore.get(ORDER_SESSION_COOKIE)?.value ?? session.sessionId;
    } catch {
      // cookies() unavailable in isolated unit test call
    }
    const userAgent = request.headers.get("user-agent") ?? "unknown";
    const deviceHash = sha256Hex(`${sessionCookieRaw}:${userAgent}`);

    const deviceRl = await checkOrderRateLimit(
      `device:${deviceHash}`,
      10,
      ORDER_WINDOW_SECONDS
    );
    if (!deviceRl.allowed) {
      return rateLimit429(
        deviceRl.retryAfterSeconds,
        "Too many orders from this device. Please wait before placing another order."
      );
    }

    const ipRl = await checkOrderRateLimit(
      `ip:${ipHash}`,
      30,
      ORDER_WINDOW_SECONDS
    );
    if (!ipRl.allowed) {
      return rateLimit429(
        ipRl.retryAfterSeconds,
        "Too many orders from this network. Please wait before placing another order."
      );
    }

    const rawTrackingToken = generateSecureToken(24);
    const trackingTokenHash = sha256Hex(rawTrackingToken);

    const { data, error } = await db.rpc("create_order_atomic", {
      p_session_id: session.sessionId,
      p_idempotency_key: idempotencyKey,
      p_request_hash: requestHash,
      p_tracking_token_hash: trackingTokenHash,
      p_items: parsed.data.items,
    });

    if (error) {
      const mapped = mapRpcError(error);
      return jsonError(mapped.message, mapped.status, mapped.code);
    }

    const orderId = (data as { orderId?: string } | null)?.orderId;
    if (orderId && typeof db.from === "function") {
      await db
        .from("orders")
        .update({
          client_ip_hash: ipHash,
        })
        .eq("id", orderId);
    }

    return jsonOk(
      {
        ...data,
        trackingToken: rawTrackingToken,
      },
      201
    );
  } catch (err) {
    console.error("Create order error:", err);
    return jsonError(
      "Failed to place order. Please try again.",
      500,
      "INTERNAL_ERROR"
    );
  }
}
