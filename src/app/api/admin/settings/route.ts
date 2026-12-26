import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { cafeSettingsSchema } from "@/lib/validation/schemas";
import { evaluateCafeOpenStatus } from "@/lib/business/hours";
import { assertSameOrigin } from "@/lib/security/csrf";
import { logAdminAction } from "@/lib/security/audit-log";
import { jsonOk, jsonError } from "@/lib/http/response";
import type { CafeSettings } from "@/types/database";

export const dynamic = "force-dynamic";

export async function GET() {
  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const db = createSupabaseAdminClient();
  const { data: settings, error } = await db
    .from("cafe_settings")
    .select("*")
    .eq("id", true)
    .single();

  if (error || !settings) {
    return jsonError("Failed to load cafe settings", 500, "DB_ERROR");
  }

  return jsonOk({
    settings,
    openStatus: evaluateCafeOpenStatus(settings as CafeSettings),
  });
}

export async function PATCH(request: Request) {
  if (!assertSameOrigin(request)) {
    return jsonError("Invalid request origin", 403, "FORBIDDEN_ORIGIN");
  }

  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON body", 400, "INVALID_JSON");
  }

  const parsed = cafeSettingsSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid settings payload",
      400,
      "VALIDATION_ERROR"
    );
  }

  const hasLat =
    parsed.data.cafe_latitude !== null &&
    parsed.data.cafe_latitude !== undefined;
  const hasLng =
    parsed.data.cafe_longitude !== null &&
    parsed.data.cafe_longitude !== undefined;
  if (hasLat !== hasLng) {
    return jsonError(
      "Both Cafe Latitude and Cafe Longitude must be provided together.",
      400,
      "VALIDATION_ERROR"
    );
  }

  const db = createSupabaseAdminClient();
  const { data: updated, error } = await db
    .from("cafe_settings")
    .update({
      cafe_name: parsed.data.cafe_name,
      logo_url: parsed.data.logo_url ?? null,
      address: parsed.data.address,
      contact_number: parsed.data.contact_number,
      is_temporarily_closed: parsed.data.is_temporarily_closed,
      closure_reason: parsed.data.closure_reason ?? null,
      is_accepting_orders: parsed.data.is_accepting_orders,
      weekly_hours: parsed.data.weekly_hours,
      holidays: parsed.data.holidays,
      session_ttl_minutes: parsed.data.session_ttl_minutes,
      cafe_latitude: parsed.data.cafe_latitude ?? null,
      cafe_longitude: parsed.data.cafe_longitude ?? null,
      allowed_radius_meters: parsed.data.allowed_radius_meters,
      order_rate_limit_per_session: parsed.data.order_rate_limit_per_session,
    })
    .eq("id", true)
    .select("*")
    .single();

  if (error || !updated) {
    return jsonError("Failed to update cafe settings", 500, "DB_ERROR");
  }

  await logAdminAction({
    adminId: admin.id,
    action: "UPDATE_CAFE_SETTINGS",
    entityType: "cafe_settings",
    details: {
      is_temporarily_closed: updated.is_temporarily_closed,
      is_accepting_orders: updated.is_accepting_orders,
      cafe_latitude: updated.cafe_latitude,
      cafe_longitude: updated.cafe_longitude,
      allowed_radius_meters: updated.allowed_radius_meters,
      order_rate_limit_per_session: updated.order_rate_limit_per_session,
    },
    request,
  });

  return jsonOk({
    settings: updated,
    openStatus: evaluateCafeOpenStatus(updated as CafeSettings),
  });
}
