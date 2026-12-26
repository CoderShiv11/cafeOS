import { NextResponse } from "next/server";
import {
  ADMIN_2FA_COOKIE,
  requirePasswordAuthenticatedAdmin,
} from "@/lib/security/admin-auth";
import { assertSameOrigin } from "@/lib/security/csrf";
import { logAdminAction } from "@/lib/security/audit-log";
import { jsonError } from "@/lib/http/response";

export async function POST(request: Request) {
  if (!assertSameOrigin(request)) {
    return jsonError("Invalid request origin", 403, "FORBIDDEN_ORIGIN");
  }

  const auth = await requirePasswordAuthenticatedAdmin();
  if (auth.admin) {
    await logAdminAction({
      adminId: auth.admin.id,
      action: "ADMIN_LOGOUT",
      entityType: "admin_auth",
      entityId: auth.admin.id,
      request,
    });
  }

  const response = NextResponse.json({ data: { loggedOut: true }, error: null });
  response.cookies.set(ADMIN_2FA_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return response;
}
