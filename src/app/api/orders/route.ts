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
import { getCafeLocationConfig, isWithinCafeRadius, type CafeLocationConfig } from "@/lib/geo";
import { jsonOk, jsonError, mapRpcError } from "@/lib/http/response";

const MAX_LOCATION_ACCURACY_METERS = 150;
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

  const rawBody =
    body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  if (
    !rawBody ||
    rawBody.lat === undefined ||
    rawBody.lng === undefined ||
    rawBody.accuracy === undefined
  ) {
    return jsonError(
      "Location verification is required to place an order at the cafe.",
      400,
      "LOCATION_REQUIRED"
    );
  }

  const parsed = createOrderSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid order payload",
      400,
      "VALIDATION_ERROR"
    );
  }

  if (parsed.data.accuracy > MAX_LOCATION_ACCURACY_METERS) {
    return jsonError(
      "Your GPS accuracy is too low (>150m). Please enable precise location or ask cafe staff to place your order.",
      400,
      "LOCATION_ACCURACY_TOO_LOW"
    );
  }

  try {
    const db = createSupabaseAdminClient();

    let geoConfigOverride: CafeLocationConfig | null | undefined;
    let sessionLimit = getPerSessionOrderLimit();

    if (typeof db.from === "function") {
      const { data: settings } = await db
        .from("cafe_settings")
        .select(
          "is_accepting_orders, is_temporarily_closed, cafe_latitude, cafe_longitude, allowed_radius_meters, order_rate_limit_per_session"
        )
        .eq("id", true)
        .maybeSingle();

      if (
        !settings ||
        !settings.is_accepting_orders ||
        settings.is_temporarily_closed
      ) {
        return jsonError(
          "Cafe is currently not accepting orders.",
          403,
          "ORDERS_PAUSED"
        );
      }

      if (
        typeof settings.cafe_latitude === "number" &&
        typeof settings.cafe_longitude === "number" &&
        Number.isFinite(settings.cafe_latitude) &&
        Number.isFinite(settings.cafe_longitude)
      ) {
        geoConfigOverride = {
          latitude: settings.cafe_latitude,
          longitude: settings.cafe_longitude,
          radiusMeters:
            typeof settings.allowed_radius_meters === "number" &&
            settings.allowed_radius_meters >= 20
              ? settings.allowed_radius_meters
              : 100,
        };
      }

      if (
        typeof settings.order_rate_limit_per_session === "number" &&
        settings.order_rate_limit_per_session >= 1
      ) {
        sessionLimit = Math.floor(settings.order_rate_limit_per_session);
      }
    }

    if (!geoConfigOverride) {
      geoConfigOverride = getCafeLocationConfig();
    }

    const geo = isWithinCafeRadius(
      parsed.data.lat,
      parsed.data.lng,
      geoConfigOverride
    );
    if (!geo.ok) {
      if (geo.reason === "LOCATION_NOT_CONFIGURED") {
        return jsonError(
          "Cafe location verification is not configured. Please ask cafe staff for assistance.",
          503,
          "LOCATION_NOT_CONFIGURED"
        );
      }
      return jsonError(
        "Invalid location coordinates provided.",
        400,
        "LOCATION_REQUIRED"
      );
    }

    if (!geo.withinRadius) {
      return jsonError(
        "You appear to be outside the cafe range. Please order from inside the cafe or ask staff for assistance.",
        403,
        "OUTSIDE_CAFE_RANGE"
      );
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

    // Hash only items (not ephemeral GPS coordinates) for idempotency payload consistency
    const requestHash = sha256Hex(JSON.stringify({ items: parsed.data.items }));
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
          location_verified: true,
          client_ip_hash: ipHash,
          distance_bucket: geo.distanceBucket,
        })
        .eq("id", orderId);
    }

    console.info("[CafeOS Order]", {
      orderId: orderId ?? "unknown",
      location_verified: true,
      client_ip_hash: ipHash,
      distance_bucket: geo.distanceBucket,
    });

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
