import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import {
  ADMIN_2FA_COOKIE,
  getAdmin2faCookieOptions,
  requirePasswordAuthenticatedAdmin,
  signAdmin2faState,
  verifyAdmin2faState,
} from "@/lib/security/admin-auth";
import { assertSameOrigin } from "@/lib/security/csrf";
import {
  checkCompoundingRateLimit,
  getClientIp,
  rateLimitHeaders,
} from "@/lib/security/rate-limit";
import { decryptTotpSecret, verifyTotpCode } from "@/lib/security/totp";
import { logAdminAction } from "@/lib/security/audit-log";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { jsonError } from "@/lib/http/response";

const totpSchema = z.object({
  code: z.string().regex(/^\d{6}$/, "TOTP must be a 6-digit code"),
});

export async function POST(request: Request) {
  if (!assertSameOrigin(request)) {
    return jsonError("Invalid request origin", 403, "FORBIDDEN_ORIGIN");
  }

  const ip = getClientIp(request);
  const rl = await checkCompoundingRateLimit(`admin-totp-verify:${ip}`, {
    limit: 5,
    windowSeconds: 300,
    basePenaltySeconds: 120,
    maxPenaltySeconds: 7200,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      {
        data: null,
        error: {
          message: `Too many failed TOTP attempts. Locked for ${rl.retryAfterSeconds}s.`,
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON body", 400, "INVALID_JSON");
  }

  const parsed = totpSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError("TOTP must be a 6-digit code", 400, "VALIDATION_ERROR");
  }

  try {
    const db = createSupabaseAdminClient();
    const { data: totpRow, error } = await db
      .from("admin_totp_secrets")
      .select("*")
      .eq("admin_id", auth.admin.id)
      .maybeSingle();

    if (error || !totpRow) {
      return jsonError("TOTP authenticator is not configured yet", 400, "TOTP_NOT_CONFIGURED");
    }

    const secret = decryptTotpSecret(totpRow.encrypted_secret);
    if (!secret) {
      return jsonError("Could not decrypt TOTP configuration", 500, "TOTP_DECRYPT_ERROR");
    }

    const result = verifyTotpCode(
      secret,
      parsed.data.code,
      totpRow.last_verified_step ?? null
    );
    if (!result.valid || result.step === null) {
      await logAdminAction({
        adminId: auth.admin.id,
        action: "ADMIN_TOTP_FAILED",
        entityType: "admin_auth",
        entityId: auth.admin.id,
        request,
      });
      return jsonError("Invalid or already-used TOTP code", 401, "INVALID_TOTP");
    }

    const wasEnabled = Boolean(totpRow.is_enabled);
    await db
      .from("admin_totp_secrets")
      .update({
        is_enabled: true,
        last_verified_step: result.step,
        enrolled_at: totpRow.enrolled_at ?? new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("admin_id", auth.admin.id);

    const cookieStore = await cookies();
    const existing = verifyAdmin2faState(
      cookieStore.get(ADMIN_2FA_COOKIE)?.value,
      auth.admin.id
    );

    const signed = signAdmin2faState({
      adminId: auth.admin.id,
      otpVerified: existing?.otpVerified ?? !auth.otpRequired,
      totpVerified: true,
      exp: Date.now() + 12 * 60 * 60 * 1000,
    });

    await logAdminAction({
      adminId: auth.admin.id,
      action: wasEnabled ? "ADMIN_TOTP_VERIFIED" : "ADMIN_TOTP_ENROLLED",
      entityType: "admin_auth",
      entityId: auth.admin.id,
      request,
    });

    const response = NextResponse.json({
      data: {
        totpVerified: true,
        enrolled: true,
      },
      error: null,
    });
    response.cookies.set(ADMIN_2FA_COOKIE, signed, getAdmin2faCookieOptions());
    return response;
  } catch (err) {
    console.error("Verify TOTP error:", err);
    return jsonError("Failed to verify TOTP", 500, "INTERNAL_ERROR");
  }
}
