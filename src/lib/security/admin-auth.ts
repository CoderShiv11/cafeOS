import crypto from "node:crypto";
import { cookies } from "next/headers";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { AdminUser } from "@/types/database";

export const ADMIN_2FA_COOKIE = "cafeos_admin_2fa";

export interface Admin2faState {
  adminId: string;
  otpVerified: boolean;
  totpVerified: boolean;
  exp: number;
}

export interface AdminAuthResult {
  admin: AdminUser | null;
  hasAuthUser: boolean;
  requires2fa: boolean;
  otpRequired: boolean;
  totpRequired: boolean;
  otpVerified: boolean;
  totpVerified: boolean;
  totpEnabled: boolean;
}

function get2faSigningSecret(): string {
  const secret = process.env.SESSION_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET must be at least 32 characters");
  }
  return secret;
}

export function signAdmin2faState(state: Admin2faState): string {
  const payload = Buffer.from(JSON.stringify(state), "utf8").toString(
    "base64url"
  );
  const sig = crypto
    .createHmac("sha256", get2faSigningSecret())
    .update(`admin-2fa:${payload}`)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyAdmin2faState(
  cookieVal: string | undefined,
  expectedAdminId: string
): Admin2faState | null {
  if (!cookieVal) return null;
  const parts = cookieVal.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  try {
    const expectedSig = crypto
      .createHmac("sha256", get2faSigningSecret())
      .update(`admin-2fa:${payload}`)
      .digest("base64url");
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expectedSig, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8")
    ) as Admin2faState;
    if (
      parsed.adminId !== expectedAdminId ||
      typeof parsed.exp !== "number" ||
      parsed.exp < Date.now()
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function getAdmin2faCookieOptions(maxAgeSeconds = 60 * 60 * 12) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

export async function getAdminAuthResult(): Promise<AdminAuthResult> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return {
      admin: null,
      hasAuthUser: false,
      requires2fa: false,
      otpRequired: false,
      totpRequired: false,
      otpVerified: false,
      totpVerified: false,
      totpEnabled: false,
    };
  }

  const adminDb = createSupabaseAdminClient();
  const { data: admin, error: adminErr } = await adminDb
    .from("admins")
    .select("id, email, full_name, role, is_active")
    .eq("id", user.id)
    .eq("is_active", true)
    .maybeSingle();

  if (adminErr || !admin) {
    return {
      admin: null,
      hasAuthUser: true,
      requires2fa: false,
      otpRequired: false,
      totpRequired: false,
      otpVerified: false,
      totpVerified: false,
      totpEnabled: false,
    };
  }

  let totpEnabled = false;
  try {
    const { data: totpRow } = await adminDb
      .from("admin_totp_secrets")
      .select("is_enabled")
      .eq("admin_id", admin.id)
      .maybeSingle();
    totpEnabled = Boolean(totpRow?.is_enabled);
  } catch {
    totpEnabled = false;
  }

  const otpRequired =
    process.env.REQUIRE_LOGIN_OTP === "true" ||
    process.env.REQUIRE_LOGIN_OTP === "1";
  const totpRequired =
    totpEnabled ||
    process.env.REQUIRE_ADMIN_TOTP === "true" ||
    process.env.REQUIRE_ADMIN_TOTP === "1";

  let otpVerified = !otpRequired;
  let totpVerified = !totpRequired;

  if (otpRequired || totpRequired) {
    try {
      const cookieStore = await cookies();
      const rawCookie = cookieStore.get(ADMIN_2FA_COOKIE)?.value;
      const state = verifyAdmin2faState(rawCookie, admin.id);
      if (state) {
        if (otpRequired) otpVerified = state.otpVerified;
        if (totpRequired) totpVerified = state.totpVerified;
      }
    } catch {
      // If cookies() is unavailable outside request scope
    }
  }

  const requires2fa =
    (otpRequired && !otpVerified) || (totpRequired && !totpVerified);

  return {
    admin: admin as AdminUser,
    hasAuthUser: true,
    requires2fa,
    otpRequired,
    totpRequired,
    otpVerified,
    totpVerified,
    totpEnabled,
  };
}

/**
 * Returns the active admin ONLY if password + required 2FA (OTP/TOTP) are satisfied.
 */
export async function requireActiveAdmin(): Promise<AdminUser | null> {
  const res = await getAdminAuthResult();
  if (!res.admin || res.requires2fa) {
    return null;
  }
  return res.admin;
}

/**
 * Returns the active admin ONLY if they hold the 'owner' role.
 * Used to enforce RBAC between 'owner' and 'staff' on sensitive admin endpoints.
 */
export async function requireOwnerAdmin(): Promise<
  { admin: AdminUser; forbidden: false } | { admin: null; forbidden: boolean }
> {
  const admin = await requireActiveAdmin();
  if (!admin) {
    return { admin: null, forbidden: false };
  }
  if (String(admin.role).toLowerCase() !== "owner") {
    return { admin: null, forbidden: true };
  }
  return { admin, forbidden: false };
}

/**
 * Returns the password-authenticated active admin even before 2FA (OTP/TOTP) completes.
 * Use ONLY inside /api/admin/auth/* endpoints.
 */
export async function requirePasswordAuthenticatedAdmin(): Promise<AdminAuthResult> {
  return getAdminAuthResult();
}
