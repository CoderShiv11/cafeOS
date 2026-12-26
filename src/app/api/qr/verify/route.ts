import { NextResponse } from "next/server";
import { qrVerifySchema } from "@/lib/validation/schemas";
import {
  createOrderingSessionForQr,
  getSessionCookieOptions,
  ORDER_SESSION_COOKIE,
} from "@/lib/security/session";
import {
  checkCompoundingRateLimit,
  getClientIp,
  rateLimitHeaders,
} from "@/lib/security/rate-limit";
import { forwardToInternalBackendIfStorefront } from "@/lib/security/internal-proxy";
import { assertSameOrigin } from "@/lib/security/csrf";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { evaluateCafeOpenStatus } from "@/lib/business/hours";
import { jsonError } from "@/lib/http/response";
import type { CafeSettings } from "@/types/database";

export async function POST(request: Request) {
  if (!assertSameOrigin(request)) {
    return jsonError("Invalid request origin", 403, "FORBIDDEN_ORIGIN");
  }

  const ip = getClientIp(request);
  const rl = await checkCompoundingRateLimit(`qr:${ip}`, {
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
          message: `Too many requests. Please wait ${rl.retryAfterSeconds}s.`,
          code: "RATE_LIMITED",
        },
      },
      { status: 429, headers: rateLimitHeaders(rl) }
    );
  }

  const proxied = await forwardToInternalBackendIfStorefront(
    request,
    "/api/qr/verify"
  );
  if (proxied) return proxied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON body", 400, "INVALID_JSON");
  }

  const parsed = qrVerifySchema.safeParse(body);
  if (!parsed.success) {
    return jsonError("Invalid QR token format", 400, "INVALID_QR");
  }

  try {
    const result = await createOrderingSessionForQr(parsed.data.token);

    if (result.status === "TABLE_ALREADY_IN_USE") {
      return jsonError(result.message, 409, "TABLE_ALREADY_IN_USE");
    }
    if (result.status === "INACTIVE_TABLE") {
      return jsonError(result.message, 403, "INACTIVE_TABLE");
    }
    if (result.status === "INVALID_QR") {
      return jsonError(result.message, 401, "INVALID_QR");
    }

    if (result.status !== "CLAIMED" && result.status !== "EXISTING_OWNER") {
      return jsonError("Could not verify QR code", 500, "INTERNAL_ERROR");
    }

    const db = createSupabaseAdminClient();
    const { data: settings } = await db
      .from("cafe_settings")
      .select("*")
      .eq("id", true)
      .single();

    const openStatus = settings
      ? evaluateCafeOpenStatus(settings as CafeSettings)
      : null;

    const response = NextResponse.json({
      data: {
        tableNumber: result.session.tableNumber,
        tableDisplayName: result.session.tableDisplayName,
        expiresAt: result.session.expiresAt,
        cafeName: settings?.cafe_name ?? "OTOSolutions Cafe",
        openStatus,
      },
      error: null,
    });

    if (result.signedCookieValue) {
      response.cookies.set(
        ORDER_SESSION_COOKIE,
        result.signedCookieValue,
        getSessionCookieOptions(result.expiresAt)
      );
    }

    return response;
  } catch (err) {
    console.error("QR verify error:", err);
    return jsonError("Could not verify QR code", 500, "INTERNAL_ERROR");
  }
}
