import { z } from "zod";
import { requireActiveAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { assertSameOrigin } from "@/lib/security/csrf";
import { logAdminAction } from "@/lib/security/audit-log";
import { jsonOk, jsonError, mapRpcError } from "@/lib/http/response";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!assertSameOrigin(request)) {
    return jsonError("Invalid request origin", 403, "FORBIDDEN_ORIGIN");
  }

  const admin = await requireActiveAdmin();
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return jsonError("Invalid order ID", 400, "INVALID_ID");
  }

  try {
    const db = createSupabaseAdminClient();
    const { data, error } = await db.rpc("mark_order_paid", {
      p_order_id: id,
      p_admin_id: admin.id,
    });

    if (error) {
      const mapped = mapRpcError(error);
      return jsonError(mapped.message, mapped.status, mapped.code);
    }

    await logAdminAction({
      adminId: admin.id,
      action: "ORDER_MARKED_PAID",
      entityType: "orders",
      entityId: id,
      request,
    });

    return jsonOk({ order: data });
  } catch (err) {
    console.error("Mark order paid error:", err);
    return jsonError("Failed to mark order as paid", 500, "INTERNAL_ERROR");
  }
}
