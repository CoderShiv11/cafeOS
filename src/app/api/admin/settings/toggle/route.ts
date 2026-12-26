import { z } from "zod";
import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { evaluateCafeOpenStatus } from "@/lib/business/hours";
import { assertSameOrigin } from "@/lib/security/csrf";
import { logAdminAction } from "@/lib/security/audit-log";
import { jsonError, jsonOk } from "@/lib/http/response";
import type { CafeSettings } from "@/types/database";

const toggleSchema = z.object({
  is_accepting_orders: z.boolean(),
});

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
      "is_accepting_orders must be a boolean",
      400,
      "VALIDATION_ERROR"
    );
  }

  try {
    const db = createSupabaseAdminClient();
    const { data: updated, error } = await db
      .from("cafe_settings")
      .update({
        is_accepting_orders: parsed.data.is_accepting_orders,
        ...(parsed.data.is_accepting_orders ? { is_temporarily_closed: false } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", true)
      .select("*")
      .single();

    if (error || !updated) {
      return jsonError("Failed to update cafe ordering status", 500, "DB_ERROR");
    }

    await logAdminAction({
      adminId: admin.id,
      action: parsed.data.is_accepting_orders
        ? "CAFE_ORDERS_ENABLED"
        : "CAFE_ORDERS_DISABLED",
      entityType: "cafe_settings",
      details: {
        is_accepting_orders: updated.is_accepting_orders,
        is_temporarily_closed: updated.is_temporarily_closed,
      },
      request,
    });

    return jsonOk({
      is_accepting_orders: updated.is_accepting_orders,
      openStatus: evaluateCafeOpenStatus(updated as CafeSettings),
    });
  } catch (err) {
    console.error("Toggle cafe status error:", err);
    return jsonError("Failed to update cafe ordering status", 500, "INTERNAL_ERROR");
  }
}
