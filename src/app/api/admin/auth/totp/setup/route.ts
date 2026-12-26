import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { requirePasswordAuthenticatedAdmin } from "@/lib/security/admin-auth";
import { assertSameOrigin } from "@/lib/security/csrf";
import {
  checkCompoundingRateLimit,
  getClientIp,
  rateLimitHeaders,
} from "@/lib/security/rate-limit";
import {
  buildOtpAuthUri,
  encryptTotpSecret,
  generateTotpSecret,
} from "@/lib/security/totp";
import { logAdminAction } from "@/lib/security/audit-log";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { jsonError, jsonOk } from "@/lib/http/response";

export async function POST(request: Request) {
  if (!assertSameOrigin(request)) {
    return jsonError("Invalid request origin", 403, "FORBIDDEN_ORIGIN");
  }

  const ip = getClientIp(request);
  const rl = await checkCompoundingRateLimit(`admin-totp-setup:${ip}`, {
    limit: 5,
    windowSeconds: 300,
    basePenaltySeconds: 120,
    maxPenaltySeconds: 3600,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      {
        data: null,
        error: {
          message: `Too many TOTP setup attempts. Please wait ${rl.retryAfterSeconds}s.`,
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

  // If TOTP is already enabled, require full 2FA verification before rotating secret
  if (auth.totpEnabled && auth.requires2fa) {
    return jsonError(
      "Verify your current TOTP code before reconfiguring authenticator",
      403,
      "TOTP_REQUIRED"
    );
  }

  try {
    const secret = generateTotpSecret();
    const encryptedSecret = encryptTotpSecret(secret);
    const otpauthUri = buildOtpAuthUri(auth.admin.email, secret);
    const qrDataUrl = await QRCode.toDataURL(otpauthUri, {
      width: 240,
      margin: 2,
    });

    const db = createSupabaseAdminClient();
    const { error } = await db.from("admin_totp_secrets").upsert(
      {
        admin_id: auth.admin.id,
        encrypted_secret: encryptedSecret,
        is_enabled: false,
        last_verified_step: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "admin_id" }
    );

    if (error) {
      return jsonError("Failed to initialize TOTP setup", 500, "TOTP_SETUP_ERROR");
    }

    await logAdminAction({
      adminId: auth.admin.id,
      action: "ADMIN_TOTP_SETUP_STARTED",
      entityType: "admin_auth",
      entityId: auth.admin.id,
      request,
    });

    return jsonOk({
      secret,
      otpauthUri,
      qrDataUrl,
    });
  } catch (err) {
    console.error("TOTP setup error:", err);
    return jsonError("Failed to initialize TOTP setup", 500, "INTERNAL_ERROR");
  }
}
