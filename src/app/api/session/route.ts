import { getVerifiedOrderingSession } from "@/lib/security/session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { evaluateCafeOpenStatus } from "@/lib/business/hours";
import { jsonOk, jsonError } from "@/lib/http/response";
import type { CafeSettings } from "@/types/database";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await getVerifiedOrderingSession();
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
    const locationVerified = session
      ? !requireLocation || session.locationVerified
      : false;

    return jsonOk({
      session: session
        ? {
            tableNumber: session.tableNumber,
            tableDisplayName: session.tableDisplayName,
            expiresAt: session.expiresAt,
          }
        : null,
      locationVerification: {
        required: requireLocation,
        verified: locationVerified,
        expiresAt: session?.locationVerifiedUntil ?? null,
      },
      cafe: settings
        ? {
            cafeName: settings.cafe_name,
            logoUrl: settings.logo_url,
            address: settings.address,
            contactNumber: settings.contact_number,
          }
        : null,
      openStatus,
    });
  } catch (err) {
    console.error("Session check error:", err);
    return jsonError("Unable to load session", 500, "INTERNAL_ERROR");
  }
}
