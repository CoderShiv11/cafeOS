import { NextResponse } from "next/server";
import { qrVerifySchema } from "@/lib/validation/schemas";
import {
  createOrderingSessionForQr,
  getSessionCookieOptions,
  ORDER_SESSION_COOKIE,
} from "@/lib/security/session";
import { checkRateLimit, getClientIp } from "@/lib/security/rate-limit";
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
  const rl = checkRateLimit(`qr:${ip}`, 30, 60_000);
  if (!rl.allowed) {
    return jsonError("Too many requests. Please wait a moment.", 429, "RATE_LIMITED");
  }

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
    const created = await createOrderingSessionForQr(parsed.data.token);
    if (!created) {
      return jsonError(
        "This table QR code is invalid or has been deactivated. Please ask staff for assistance.",
        401,
        "INVALID_QR"
      );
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

    const requireLocation = Boolean(settings?.require_location_verification ?? true);

    const response = NextResponse.json({
      data: {
        tableNumber: created.session.tableNumber,
        tableDisplayName: created.session.tableDisplayName,
        expiresAt: created.session.expiresAt,
        cafeName: settings?.cafe_name ?? "OTOSolutions Cafe",
        openStatus,
        locationVerification: {
          required: requireLocation,
          verified: !requireLocation,
          expiresAt: null,
        },
      },
      error: null,
    });

    response.cookies.set(
      ORDER_SESSION_COOKIE,
      created.signedCookieValue,
      getSessionCookieOptions(created.expiresAt)
    );

    return response;
  } catch (err) {
    console.error("QR verify error:", err);
    return jsonError("Could not verify QR code", 500, "INTERNAL_ERROR");
  }
}
