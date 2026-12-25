import { getVerifiedOrderingSession } from "@/lib/security/session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { locationVerifySchema } from "@/lib/validation/schemas";
import { evaluateLocationEligibility } from "@/lib/business/location";
import { checkPersistentRateLimit, getClientIp } from "@/lib/security/rate-limit";
import { assertSameOrigin } from "@/lib/security/csrf";
import { jsonOk, jsonError } from "@/lib/http/response";
import type { CafeSettings } from "@/types/database";

const LOCATION_TTL_MS = 5 * 60 * 1000; // 5 minutes

export async function POST(request: Request) {
  if (!assertSameOrigin(request)) {
    return jsonError("Invalid request origin", 403, "FORBIDDEN_ORIGIN");
  }

  const ip = getClientIp(request);
  const rl = await checkPersistentRateLimit(`loc:${ip}`, 15, 60);
  if (!rl.allowed) {
    return jsonError(
      "Too many location verification attempts. Please wait a moment.",
      429,
      "RATE_LIMITED"
    );
  }

  const session = await getVerifiedOrderingSession();
  if (!session) {
    return jsonError(
      "Your table session has expired or is invalid. Please scan the table QR code again.",
      401,
      "SESSION_EXPIRED"
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON body", 400, "INVALID_JSON");
  }

  const parsed = locationVerifySchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      "Invalid location coordinates. Please try again.",
      400,
      "INVALID_COORDINATES"
    );
  }

  try {
    const db = createSupabaseAdminClient();
    const { data: settings, error: settingsErr } = await db
      .from("cafe_settings")
      .select(
        "cafe_latitude, cafe_longitude, allowed_radius_meters, max_location_accuracy_meters, require_location_verification"
      )
      .eq("id", true)
      .single();

    if (settingsErr || !settings) {
      return jsonError("Unable to load cafe location settings", 500, "DB_ERROR");
    }

    const cfg = settings as Pick<
      CafeSettings,
      | "cafe_latitude"
      | "cafe_longitude"
      | "allowed_radius_meters"
      | "max_location_accuracy_meters"
      | "require_location_verification"
    >;

    if (cfg.require_location_verification) {
      const check = evaluateLocationEligibility({
        customerLat: parsed.data.latitude,
        customerLon: parsed.data.longitude,
        accuracyMeters: parsed.data.accuracy,
        cafeLat: cfg.cafe_latitude,
        cafeLon: cfg.cafe_longitude,
        allowedRadiusMeters: cfg.allowed_radius_meters,
        maxAccuracyMeters: cfg.max_location_accuracy_meters,
      });

      if (!check.ok) {
        return jsonError(check.message, check.status, check.code);
      }
    }

    const now = new Date();
    const expiresAt = new Date(now.getTime() + LOCATION_TTL_MS);

    const { error: updateErr } = await db
      .from("ordering_sessions")
      .update({
        location_verified_at: now.toISOString(),
        location_verified_until: expiresAt.toISOString(),
      })
      .eq("id", session.sessionId)
      .eq("is_active", true);

    if (updateErr) {
      return jsonError("Could not save location verification", 500, "DB_ERROR");
    }

    const res = jsonOk({
      verified: true,
      expiresAt: expiresAt.toISOString(),
    });
    res.headers.set("Cache-Control", "no-store");
    return res;
  } catch (err) {
    console.error("Location verify error:", err);
    return jsonError("Failed to verify location", 500, "INTERNAL_ERROR");
  }
}
