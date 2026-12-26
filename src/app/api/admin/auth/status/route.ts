import { getAdminAuthResult } from "@/lib/security/admin-auth";
import { jsonOk } from "@/lib/http/response";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await getAdminAuthResult();
  if (!auth.admin) {
    return jsonOk({
      authenticated: false,
      hasAuthUser: auth.hasAuthUser,
      requires2fa: false,
      otpRequired: false,
      totpRequired: false,
      otpVerified: false,
      totpVerified: false,
      totpEnabled: false,
    });
  }

  return jsonOk({
    authenticated: true,
    hasAuthUser: true,
    email: auth.admin.email,
    fullName: auth.admin.full_name,
    requires2fa: auth.requires2fa,
    otpRequired: auth.otpRequired,
    totpRequired: auth.totpRequired,
    otpVerified: auth.otpVerified,
    totpVerified: auth.totpVerified,
    totpEnabled: auth.totpEnabled,
  });
}
