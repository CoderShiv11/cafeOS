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
import { verifyOtpCodeHash } from "@/lib/security/otp";
import { logAdminAction } from "@/lib/security/audit-log";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { jsonError } from "@/lib/http/response";

const otpSchema = z.object({
  code: z.string().regex(/^\d{6}$/, "OTP must be a 6-digit code"),
});

export async function POST(request: Request) {
  if (!assertSameOrigin(request)) {
    return jsonError("Invalid request origin", 403, "FORBIDDEN_ORIGIN");
  }

  const ip = getClientIp(request);
  const rl = await checkCompoundingRateLimit(`admin-otp-verify:${ip}`, {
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
          message: `Too many failed attempts. Locked for ${rl.retryAfterSeconds}s.`,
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

  const parsed = otpSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError("OTP must be a 6-digit code", 400, "VALIDATION_ERROR");
  }

  try {
    const db = createSupabaseAdminClient();
    const { data: otpRow, error } = await db
      .from("admin_login_otps")
      .select("*")
      .eq("admin_id", auth.admin.id)
      .is("consumed_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error || !otpRow) {
      return jsonError("No active OTP found. Request a new code.", 400, "OTP_NOT_FOUND");
    }

    if (new Date(otpRow.expires_at).getTime() <= Date.now()) {
      return jsonError("OTP has expired. Request a new code.", 400, "OTP_EXPIRED");
    }

    if (otpRow.attempts >= otpRow.max_attempts) {
      return jsonError("Maximum OTP attempts exceeded. Request a new code.", 429, "OTP_MAX_ATTEMPTS");
    }

    const valid = verifyOtpCodeHash(auth.admin.id, parsed.data.code, otpRow.code_hash);
    if (!valid) {
      await db
        .from("admin_login_otps")
        .update({ attempts: otpRow.attempts + 1 })
        .eq("id", otpRow.id);

      await logAdminAction({
        adminId: auth.admin.id,
        action: "ADMIN_OTP_FAILED",
        entityType: "admin_auth",
        entityId: auth.admin.id,
        request,
      });

      return jsonError("Invalid OTP code", 401, "INVALID_OTP");
    }

    await db
      .from("admin_login_otps")
      .update({ consumed_at: new Date().toISOString() })
      .eq("id", otpRow.id);

    const cookieStore = await cookies();
    const existing = verifyAdmin2faState(
      cookieStore.get(ADMIN_2FA_COOKIE)?.value,
      auth.admin.id
    );

    const signed = signAdmin2faState({
      adminId: auth.admin.id,
      otpVerified: true,
      totpVerified: existing?.totpVerified ?? !auth.totpRequired,
      exp: Date.now() + 12 * 60 * 60 * 1000,
    });

    await logAdminAction({
      adminId: auth.admin.id,
      action: "ADMIN_OTP_VERIFIED",
      entityType: "admin_auth",
      entityId: auth.admin.id,
      request,
    });

    const response = NextResponse.json({
      data: {
        otpVerified: true,
        totpRequired: auth.totpRequired,
        totpVerified: existing?.totpVerified ?? !auth.totpRequired,
      },
      error: null,
    });
    response.cookies.set(ADMIN_2FA_COOKIE, signed, getAdmin2faCookieOptions());
    return response;
  } catch (err) {
    console.error("Verify OTP error:", err);
    return jsonError("Failed to verify OTP", 500, "INTERNAL_ERROR");
  }
}
