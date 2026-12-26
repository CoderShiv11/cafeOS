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

    const paidOrder = data as { table_id?: string } | null;
    if (paidOrder?.table_id && typeof db.from === "function") {
      const sessTable = db.from("ordering_sessions");
      if (sessTable && typeof sessTable.update === "function") {
        await sessTable
          .update({
            is_active: false,
            approved_session: false,
            approved_at: null,
          })
          .eq("table_id", paidOrder.table_id)
          .eq("is_active", true);
      }

      const permTable = db.from("table_permission_requests");
      if (permTable && typeof permTable.update === "function") {
        await permTable
          .update({ status: "expired" })
          .eq("table_id", paidOrder.table_id)
          .eq("status", "pending");
      }
    }

    await logAdminAction({
      adminId: admin.id,
      action: "ORDER_MARKED_PAID",
      entityType: "orders",
      entityId: id,
      details: {
        tableId: paidOrder?.table_id ?? null,
        sessionAutoReset: Boolean(paidOrder?.table_id),
      },
      request,
    });

    return jsonOk({ order: data });
  } catch (err) {
    console.error("Mark order paid error:", err);
    return jsonError("Failed to mark order as paid", 500, "INTERNAL_ERROR");
  }
}
