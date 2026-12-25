import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { cafeSettingsSchema } from "@/lib/validation/schemas";
import { evaluateCafeOpenStatus } from "@/lib/business/hours";
import { assertSameOrigin } from "@/lib/security/csrf";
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
      cafe_latitude: parsed.data.cafe_latitude ?? null,
      cafe_longitude: parsed.data.cafe_longitude ?? null,
      allowed_radius_meters: parsed.data.allowed_radius_meters,
      max_location_accuracy_meters: parsed.data.max_location_accuracy_meters,
      require_location_verification: parsed.data.require_location_verification,
    })
    .eq("id", true)
    .select("*")
    .single();

  if (error || !updated) {
    return jsonError("Failed to update cafe settings", 500, "DB_ERROR");
  }

  await db.from("admin_activity_logs").insert({
    admin_id: admin.id,
    action: "UPDATE_CAFE_SETTINGS",
    entity_type: "cafe_settings",
    metadata: {
      is_temporarily_closed: updated.is_temporarily_closed,
      is_accepting_orders: updated.is_accepting_orders,
    },
  });

  return jsonOk({
    settings: updated,
    openStatus: evaluateCafeOpenStatus(updated as CafeSettings),
  });
}
