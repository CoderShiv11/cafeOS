import { z } from "zod";
import { requireOwnerAdmin } from "@/lib/security/admin-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { assertSameOrigin } from "@/lib/security/csrf";
import { logAdminAction } from "@/lib/security/audit-log";
import { jsonOk, jsonError } from "@/lib/http/response";

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!assertSameOrigin(request)) {
    return jsonError("Invalid request origin", 403, "FORBIDDEN_ORIGIN");
  }

  const { admin, forbidden } = await requireOwnerAdmin();
  if (forbidden) return jsonError("Owner role required to delete orders", 403, "FORBIDDEN");
  if (!admin) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) {
    return jsonError("Invalid order ID", 400, "INVALID_ID");
  }
  const db = createSupabaseAdminClient();

  const { data: order, error: fetchErr } = await db
    .from("orders")
    .select("id, order_number, table_number_snapshot, total_paise")
    .eq("id", id)
    .maybeSingle();

  if (fetchErr || !order) {
    return jsonError("Order not found", 404, "ORDER_NOT_FOUND");
  }

  const { error: delErr } = await db.from("orders").delete().eq("id", id);
  if (delErr) {
    return jsonError("Failed to delete order", 500, "DB_ERROR");
  }

  await logAdminAction({
    adminId: admin.id,
    action: "DELETE_ORDER",
    entityType: "order",
    entityId: id,
    details: {
      order_number: order.order_number,
      table_number: order.table_number_snapshot,
      total_paise: order.total_paise,
    },
    request,
  });

  return jsonOk({ deleted: true });
}
