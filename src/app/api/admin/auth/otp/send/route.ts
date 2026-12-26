import { NextResponse } from "next/server";
import { requirePasswordAuthenticatedAdmin } from "@/lib/security/admin-auth";
import { assertSameOrigin } from "@/lib/security/csrf";
import {
  checkCompoundingRateLimit,
  getClientIp,
  rateLimitHeaders,
} from "@/lib/security/rate-limit";
import {
  deliverAdminLoginOtp,
  generateNumericOtp,
  hashOtpCode,
} from "@/lib/security/otp";
import { logAdminAction } from "@/lib/security/audit-log";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { jsonError, jsonOk } from "@/lib/http/response";

export async function POST(request: Request) {
  if (!assertSameOrigin(request)) {
    return jsonError("Invalid request origin", 403, "FORBIDDEN_ORIGIN");
  }

  const ip = getClientIp(request);
  const rl = await checkCompoundingRateLimit(`admin-otp-send:${ip}`, {
    limit: 3,
    windowSeconds: 300,
    basePenaltySeconds: 120,
    maxPenaltySeconds: 3600,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      {
        data: null,
        error: {
          message: `Too many OTP requests. Please wait ${rl.retryAfterSeconds}s.`,
          code: "RATE_LIMITED",
        },
      },
      { status: 429, headers: rateLimitHeaders(rl) }
    );
  }

  const auth = await requirePasswordAuthenticatedAdmin();
  if (!auth.admin) {
    return jsonError("Unauthorized", 401, "UNAUTHORIZED");
  }

  try {
    const code = generateNumericOtp(6);
    const codeHash = hashOtpCode(auth.admin.id, code);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

    const db = createSupabaseAdminClient();
    const { error } = await db.from("admin_login_otps").insert({
      admin_id: auth.admin.id,
      code_hash: codeHash,
      expires_at: expiresAt,
    });

    if (error) {
      return jsonError("Failed to generate OTP", 500, "OTP_ERROR");
    }

    const delivery = await deliverAdminLoginOtp(auth.admin.email, code);

    await logAdminAction({
      adminId: auth.admin.id,
      action: "ADMIN_OTP_SENT",
      entityType: "admin_auth",
      entityId: auth.admin.id,
      details: { channel: delivery.channel },
      request,
    });

    return jsonOk({
      sent: true,
      channel: delivery.channel,
      expiresInSeconds: 300,
    });
  } catch (err) {
    console.error("Send OTP error:", err);
    return jsonError("Failed to send login OTP", 500, "INTERNAL_ERROR");
  }
}
