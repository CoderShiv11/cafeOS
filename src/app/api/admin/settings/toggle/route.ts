import { z } from "zod";
import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { evaluateCafeOpenStatus } from "@/lib/business/hours";
import { assertSameOrigin } from "@/lib/security/csrf";
import { logAdminAction } from "@/lib/security/audit-log";
import { jsonError, jsonOk } from "@/lib/http/response";
import type { CafeSettings, ManualOverrideMode } from "@/types/database";

const toggleSchema = z
  .object({
    is_accepting_orders: z.boolean().optional(),
    mode: z.enum(["AUTO", "FORCE_OPEN", "FORCE_CLOSED"]).optional(),
  })
  .refine(
    (v) => v.mode !== undefined || v.is_accepting_orders !== undefined,
    { message: "Either mode or is_accepting_orders must be provided" }
  );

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

  const parsed = toggleSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      parsed.error.issues[0]?.message ?? "Invalid availability toggle payload",
      400,
      "VALIDATION_ERROR"
    );
  }

  const targetMode: ManualOverrideMode =
    parsed.data.mode ??
    (parsed.data.is_accepting_orders ? "FORCE_OPEN" : "FORCE_CLOSED");

  const nextAcceptingOrders =
    targetMode === "FORCE_OPEN"
      ? true
      : targetMode === "FORCE_CLOSED"
        ? false
        : true;

  try {
    const db = createSupabaseAdminClient();
    const { data: updated, error } = await db
      .from("cafe_settings")
      .update({
        manual_override: targetMode,
        is_accepting_orders: nextAcceptingOrders,
        ...(targetMode !== "FORCE_CLOSED" ? { is_temporarily_closed: false } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", true)
      .select("*")
      .single();

    if (error || !updated) {
      return jsonError("Failed to update cafe ordering status", 500, "DB_ERROR");
    }

    const openStatus = evaluateCafeOpenStatus(updated as CafeSettings);

    await logAdminAction({
      adminId: admin.id,
      action:
        targetMode === "AUTO"
          ? "CAFE_AVAILABILITY_AUTO"
          : targetMode === "FORCE_OPEN"
            ? "CAFE_ORDERS_ENABLED"
            : "CAFE_ORDERS_DISABLED",
      entityType: "cafe_settings",
      details: {
        manual_override: targetMode,
        is_accepting_orders: updated.is_accepting_orders,
        is_temporarily_closed: updated.is_temporarily_closed,
      },
      request,
    });

    return jsonOk({
      is_accepting_orders: updated.is_accepting_orders,
      manual_override: (updated as CafeSettings).manual_override ?? targetMode,
      openStatus,
    });
  } catch (err) {
    console.error("Toggle cafe status error:", err);
    return jsonError("Failed to update cafe ordering status", 500, "INTERNAL_ERROR");
  }
}
